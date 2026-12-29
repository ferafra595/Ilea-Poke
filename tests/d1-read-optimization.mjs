import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../public/_worker.js';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const schemaFiles=['schema.sql','update-v2.sql','update-v4.sql','update-v7.sql','update-v10.sql','update-v11.sql','update-v14-codice-cliente.sql'];
const migration=read('update-d1-read-optimization.sql');
const date='2026-12-29';
function fixture(){
 const sqlite=new DatabaseSync(':memory:');
 for(const name of schemaFiles)sqlite.exec(read(name));
 sqlite.exec('CREATE TABLE order_communications(order_id TEXT PRIMARY KEY,last_confirmed_at TEXT NOT NULL)');
 const insert=sqlite.prepare('INSERT INTO orders(public_id,public_token,customer_name,phone,pickup_date,pickup_time,status,items_json,total_cents,created_at,payment_status) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
 const event=sqlite.prepare('INSERT INTO order_events(order_id,event_type,created_at) VALUES(?,?,?)');
 const comm=sqlite.prepare('INSERT INTO order_communications VALUES(?,?)');
 for(let i=1;i<=2000;i++){
  const id='TEST-'+String(i).padStart(4,'0'),status=i<=65?'pending':i<=80?'accepted':i<=85?'ready':i<=90?'no_show':'completed';
  const day=i%2?date:'2026-12-28',time=i%3?'19:00':'12:00';
  const created=`2026-12-27T10:${String(i%60).padStart(2,'0')}:${String(Math.floor(i/60)%60).padStart(2,'0')}.000Z`;
  insert.run(id,'fixture-token-'+i,'Cliente '+i,'+39000000000',day,time,status,'[]',1200,created,i%7?'paid':'unpaid');
  event.run(id,'created','2026-12-27T10:00:00.000Z');
  if(i%2===0)event.run(id,'order_edited','2026-12-28T11:00:00.000Z');
  if(i%5===0)event.run(id,'rescheduled','2026-12-28T12:00:00.000Z');
  if(i%3===0)comm.run(id,'2026-12-28T11:30:00.000Z');
 }
 const normalize=x=>JSON.parse(JSON.stringify(x));
 // The D1-compatible adapter executes the real worker SQL against local SQLite only.
 const calls=[];
 const db={prepare(sql){const stmt=sqlite.prepare(sql);const wrap=(args=[])=>({bind(...v){return wrap(v);},async all(){calls.push(sql);return {results:normalize(stmt.all(...args))};},async first(){calls.push(sql);return normalize(stmt.get(...args)??null);},async run(){calls.push(sql);const r=stmt.run(...args);return {meta:{changes:Number(r.changes)}};}});return wrap();}};
 const env={DB:db,ADMIN_PASSWORD:'fake-fixture-only',SESSION_SECRET:'fixture-secret-is-not-a-production-credential'};
 const req=(path,opts={})=>worker.fetch(new Request('https://fixture.invalid'+path,opts),env);
 return {sqlite,calls,req};
}
async function login(req){const r=await req('/api/admin/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:'fake-fixture-only'})});assert.equal(r.status,200);return {cookie:r.headers.get('set-cookie').split(';')[0]};}
const oldAlert="SELECT DISTINCT o.public_id,o.customer_name FROM order_events e JOIN orders o ON o.public_id=e.order_id LEFT JOIN order_communications cm ON cm.order_id=o.public_id WHERE e.event_type IN ('order_edited','rescheduled','delivery_route_set') AND o.status IN ('pending','accepted','preparing','ready') AND (cm.last_confirmed_at IS NULL OR e.created_at>cm.last_confirmed_at) ORDER BY o.public_id LIMIT 100";
const oldSort="CASE WHEN status='pending' THEN 0 WHEN status IN ('accepted','preparing','ready') THEN 1 ELSE 2 END,pickup_date DESC,pickup_time ASC,created_at ASC,id ASC";
const oldPage=where=>`SELECT orders.*, (SELECT cm.last_confirmed_at FROM order_communications cm WHERE cm.order_id=orders.public_id) AS customer_notified_at, EXISTS(SELECT 1 FROM order_events e WHERE e.order_id=orders.public_id AND e.event_type IN ('order_edited','rescheduled','delivery_route_set') AND ((SELECT cm.last_confirmed_at FROM order_communications cm WHERE cm.order_id=orders.public_id) IS NULL OR e.created_at > (SELECT cm.last_confirmed_at FROM order_communications cm WHERE cm.order_id=orders.public_id))) AS needs_customer_notice FROM orders WHERE ${where} ORDER BY ${oldSort} LIMIT 50 OFFSET ?`;

test('pending endpoint richiede login e restituisce tutti i soli ID pendenti, anche oltre 50',async()=>{
 const {sqlite,req,calls}=fixture();const noAccess=await req('/api/admin/pending-orders');assert.equal(noAccess.status,401);assert.equal(calls.length,0);
 const headers=await login(req);sqlite.exec(migration);sqlite.exec(migration); // idempotent
 calls.length=0;let r=await req('/api/admin/pending-orders',{headers});assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');let data=await r.json();assert.equal(data.total,65);assert.equal(data.orders.length,65);assert.deepEqual(data.orders[0],{id:'TEST-0001'});
 assert.equal(calls.length,1);assert.match(calls[0],/SELECT public_id AS id/);assert.doesNotMatch(calls[0],/order_events|order_communications|customer_name/);
 const plan=sqlite.prepare('EXPLAIN QUERY PLAN '+calls[0]).all().map(r=>r.detail).join(';');assert.match(plan,/SEARCH.*COVERING INDEX.*status/);
 sqlite.exec("UPDATE orders SET status='completed' WHERE public_id='TEST-0001'");r=await req('/api/admin/pending-orders',{headers});data=await r.json();assert.equal(data.total,64);assert.ok(!data.orders.some(o=>o.id==='TEST-0001'));
 sqlite.close();
});
test('archivio e avvisi mantengono risultati, paginazione, filtri e conferme prima e dopo gli indici',async()=>{
 const {sqlite,req,calls}=fixture();const headers=await login(req);
 const cases=[['date=all&filter=all&page=2','1=1',[],50],['date=all&filter=pending','status=?',['pending'],0],['date=all&filter=unpaid_delivered',"status='completed' AND payment_status='unpaid'",[],0],['date='+date+'&filter=all&meal=lunch',"pickup_date=? AND pickup_time<'16:00'",[date],0],['date=all&filter=all&q=TEST-0003',"(customer_name LIKE ? OR phone LIKE ? OR public_id LIKE ? OR delivery_address_json LIKE ?)",Array(4).fill('%TEST-0003%'),0]];
 for(const indexed of [false,true]){
  if(indexed)sqlite.exec(migration);
  for(const [query,where,bind,offset] of cases){
   const expected=sqlite.prepare(oldPage(where)).all(...bind,offset);const count=sqlite.prepare('SELECT COUNT(*) AS n FROM orders WHERE '+where).get(...bind).n;
   const r=await req('/api/admin/orders?'+query,{headers});assert.equal(r.status,200);const data=await r.json();assert.equal(data.total,count);assert.equal(data.pages,Math.max(1,Math.ceil(count/50)));
   assert.deepEqual(data.orders.map(o=>[o.id,o.status,o.payment_status,o.customer_notified_at,o.needs_customer_notice]),expected.map(o=>[o.public_id,o.status,o.payment_status,o.customer_notified_at,Boolean(o.needs_customer_notice)]));
  }
  const expected=sqlite.prepare(oldAlert).all();const r=await req('/api/admin/alerts',{headers});assert.equal(r.status,200);const data=await r.json();assert.equal(data.uncommunicated_changes,expected.length);assert.deepEqual(data.uncommunicated_ids,expected.slice(0,10).map(o=>o.public_id));
 }
 const alertSql=calls.find(s=>s.includes('SELECT o.public_id,o.customer_name FROM orders o LEFT JOIN'));const explain=sqlite.prepare('EXPLAIN QUERY PLAN '+alertSql).all().map(x=>x.detail).join(';');assert.match(explain,/ix_orders_status_(public_id|payment)/);assert.match(explain,/ix_order_events_order_type_created/);
 sqlite.close();
});

test('polling mantiene allarmi 12s, non ricarica storico invariato e aggiorna subito su nuovi ordini',async()=>{
 const source=read('public/admin.js');const fn=source.slice(source.indexOf('async function fetchOrders('),source.indexOf('function ensurePrintNav('));
 let now=1000000,hidden=false,pending=['A'],section='orders',dateFilter='all',calls=[],alerts=0,ops=0;
 const doc={get hidden(){return hidden},title:''};const fakeDate=class extends Date{static now(){return now;}};
 const api=async path=>{calls.push(path);return path.endsWith('pending-orders')?{orders:pending.map(id=>({id})),total:pending.length}:{orders:[],total:0,pages:1};};
 const fixtureFn=new Function('api','document','Date','playAlert','loadOperationalDashboard','getSection','getDate',`let refreshing=false,refreshAgain=false,lastPendingSignature=null,lastArchiveFetch=0,pendingOrderCount=0,initialized=false,lastIds=new Set(),date='all',filter='all',orderPage=1,serverOrderSearch='',mealFilter='all',orders=[],orderTotal=0,orderPages=1,lastRenderSignature='',opsLastFetch=0,section='orders';const ARCHIVE_POLL_MS=60000;const window={scrollY:0};const operatorBusy=()=>false,orderConnection=()=>{},flash=()=>{},ordersSignature=()=>JSON.stringify(orders),renderOrders=()=>{};${fn};return async (...args)=>{section=getSection();date=getDate();return fetchOrders(...args)};`)(api,doc,fakeDate,()=>alerts++,()=>ops++,()=>section,()=>dateFilter);
 await fixtureFn(true,false);assert.equal(calls.length,2);assert.equal(alerts,0);
 for(let i=0;i<2;i++){now+=12000;await fixtureFn(false,false,true);}assert.equal(calls.filter(p=>p.startsWith('/api/admin/orders?')).length,1);assert.equal(calls.filter(p=>p.endsWith('pending-orders')).length,3);
 pending=['A','B'];now+=12000;await fixtureFn(false,false,true);assert.equal(alerts,1);assert.equal(calls.filter(p=>p.startsWith('/api/admin/orders?')).length,2);
 hidden=true;pending=['A','B','C'];now+=12000;await fixtureFn(false,false,true);assert.equal(alerts,2);assert.equal(calls.filter(p=>p.startsWith('/api/admin/orders?')).length,2);
 hidden=false;await fixtureFn(false,true);assert.equal(calls.filter(p=>p.startsWith('/api/admin/orders?')).length,3);assert.equal(alerts,2);
 section='settings';now+=12000;await fixtureFn(false,false,true);assert.equal(calls.filter(p=>p.startsWith('/api/admin/orders?')).length,3);assert.ok(ops>0);
 assert.match(source,/fetchOrders\(false,false,true\);\},12000\)/);
});
