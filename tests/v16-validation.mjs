import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';

const worker=readFileSync(new URL('../public/_worker.js',import.meta.url),'utf8');
const admin=readFileSync(new URL('../public/admin.js',import.meta.url),'utf8');
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const lib=new Function('crypto',worker.replace('export default {','const workerDefault = {')+';return {computeItems,slotAcceptable,orderEditChanges,recoveryCode};')(webcrypto);
const categories=[
 {id:'base',name:'Base',selection_mode:'single',included_count:1,extra_cents:0,ingredients:[{id:'riso',name:'Riso sushi',active:true,available:true,allergens:[]}]},
 {id:'proteine',name:'Proteine',selection_mode:'multi',included_count:2,extra_cents:300,ingredients:[{id:'salmone',name:'Salmone',active:true,available:true,allergens:[]},{id:'tonno',name:'Tonno',active:true,available:true,allergens:[]}]},
 {id:'mix',name:'Mix',selection_mode:'multi',included_count:3,extra_cents:150,ingredients:[{id:'mango',name:'Mango',active:true,available:true,allergens:[]}]},
 {id:'salse',name:'Salse',selection_mode:'sauce',included_count:0,extra_cents:0,ingredients:[{id:'salsa-soia',name:'Soia',active:true,available:true,allergens:[]},{id:'philadelphia',name:'Philadelphia',active:true,available:true,allergens:[]}]}
];
const config={base_price_cents:'1000',sauce_max_quantity:'5'};
const picks={base:[{id:'riso',quantity:1}],proteine:[],mix:[],salse:[{id:'salsa-soia',quantity:1}]};
test('la base è obbligatoria e tutte le altre categorie facoltative',()=>{
 const r=lib.computeItems([{quantity:1,selections:picks}],categories,config);
 assert.equal(r.total,1000);
 assert.throws(()=>lib.computeItems([{quantity:1,selections:{...picks,base:[]}}],categories,config),/base/);
});
test('la prima soia è gratis; due Philadelphia aggiungono 1 euro',()=>{
 const r=lib.computeItems([{quantity:2,selections:{...picks,salse:[...picks.salse,{id:'philadelphia',quantity:2}]}}],categories,config);
 assert.equal(r.items[0].unit_cents,1100);
 assert.equal(r.total,2200);
});
test('la capienza considera Poké e tolleranza solo ritiro',()=>{
 assert.equal(lib.slotAcceptable(19,3,20,2,'pickup'),true);
 assert.equal(lib.slotAcceptable(19,3,20,2,'delivery'),false);
 assert.equal(lib.slotAcceptable(20,1,20,2,'pickup'),false);
});
test('il codice di recupero è breve e criptograficamente generato',()=>{
 const codes=new Set(Array.from({length:40},()=>lib.recoveryCode()));
 assert.equal(codes.size,40);
 for(const code of codes)assert.match(code,/^ILEA-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
});
test('la cronologia individua modifica dell’orario e degli ingredienti',()=>{
 const original=lib.computeItems([{quantity:1,selections:picks}],categories,config);
 const edited=lib.computeItems([{quantity:1,selections:{...picks,proteine:[{id:'salmone',quantity:1}]}}],categories,config);
 const old={pickup_date:'2026-12-01',pickup_time:'20:15',fulfillment_type:'pickup',customer_name:'Mario',phone:'+393331234567',delivery_address_json:null,notes:'',items_json:JSON.stringify(original.items),total_cents:original.total};
 const now={date:'2026-12-01',time:'20:30',fulfillment_type:'pickup',name:'Mario',phone:'+393331234567',delivery_address:null,notes:'',items:edited.items,total_cents:edited.total};
 const changes=lib.orderEditChanges(old,now);
 assert.ok(changes.some(x=>/orario/i.test(x)));
 assert.ok(changes.some(x=>x.includes('Proteine')));
 assert.deepEqual(lib.orderEditChanges(old,{...now,time:old.pickup_time,items:original.items,total_cents:old.total_cents}),[]);
});
test('editor, WhatsApp, stampante e avvisi sono collegati',()=>{
 for(const route of ['/api/admin/order-edit','/api/admin/order-changes','/api/admin/print-queue','/api/admin/print-job-status','/api/admin/alerts'])assert.ok(worker.includes(route),route);
 assert.ok(admin.includes('data-edit-order'));
 assert.ok(admin.includes('whatsappUrl(o,code,changeLines)'));
 assert.ok(admin.includes('Centro stampa'));
 assert.ok(admin.includes('data-queue-print'));
 assert.ok(worker.includes('print_queue_on_accept'));
 assert.ok(app.includes('checkoutReviewTotal'));
});


test('mobile: cinque voci con menu Altro e niente refresh DOM quando invariato',()=>{
 const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
 assert.ok(admin.includes('ensureMobileNav()'));
 assert.ok(admin.includes('data-section="more"'));
 assert.ok(admin.includes('signature!==lastRenderSignature'));
 assert.ok(css.includes('#nav.sidenav>button[data-section="more"]'));
 assert.ok(css.includes('overflow:hidden!important'));
});
test('ordini pendenti prima dei confermati, KPI filtrabili, senza pannello giri',()=>{
 assert.ok(admin.includes("o.status==='pending'?0"));
 assert.ok(admin.includes('data-quick-view'));
 assert.ok(admin.includes('quickView=btn.dataset.quickView'));
 assert.ok(!admin.includes('<h3>Consegne da organizzare</h3>'));
});
test('l’accettazione accoda per impostazione predefinita e segnala eventuali errori',()=>{
 assert.ok(worker.includes("print_queue_on_accept!=='false'"));
 assert.ok(worker.includes('print_queue_warning'));
 assert.ok(admin.includes('result.print_queued'));
});


test('riordino ingredienti: API, controllo categoria e ordine condiviso col sito',()=>{
 assert.ok(worker.includes("/api/admin/ingredient-reorder"));
 assert.ok(worker.includes("source.category_id!==target.category_id"));
 assert.ok(worker.includes("ORDER BY sort_order,id"));
 assert.ok(worker.includes("UPDATE ingredients SET sort_order=CASE id"));
 assert.ok(admin.includes("data-move-ingredient"));
 assert.ok(admin.includes("data-move-position=\"before\""));
 assert.ok(admin.includes("data-move-position=\"after\""));
 assert.ok(admin.includes("loadBootstrap();"));
});


test('anagrafica cliente persistente e codice unico per numero',()=>{
 assert.ok(worker.includes('CREATE TABLE IF NOT EXISTS customer_registry'));
 assert.ok(worker.includes('INSERT OR IGNORE INTO customer_registry'));
 assert.ok(worker.includes('SELECT primary_name FROM customer_registry'));
 assert.ok(worker.includes('INSERT OR IGNORE INTO customer_recovery'));
});
test('WhatsApp: l’apertura non equivale a cliente avvisato',()=>{
 assert.ok(worker.includes('/api/admin/order-communication-confirm'));
 assert.ok(worker.includes('order_communications'));
 assert.ok(worker.includes('customer_notified'));
 assert.ok(admin.includes('data-customer-notified'));
 assert.ok(admin.includes('Confermi di aver effettivamente inviato'));
 assert.ok(admin.includes('markWhatsapp'));
});
test('comande: snapshot immutabile, revisione per contenuto e blocco versione superata',()=>{
 assert.ok(worker.includes('snapshot_json TEXT'));
 assert.ok(worker.includes('async function printRevision'));
 assert.ok(worker.includes('INSERT OR IGNORE INTO print_jobs(order_id,revision,snapshot_json)'));
 assert.ok(worker.includes('/api/admin/print-snapshot'));
 assert.ok(worker.includes('print_status'));
 assert.ok(admin.includes('data-job-id'));
 assert.ok(admin.includes('printOrder(x.dataset.jobPrint,Number(x.dataset.jobId))'));
});
test('archivio: paginazione dal server, ricerca e pulsanti iPhone',()=>{
 assert.ok(worker.includes('SELECT COUNT(*) AS n FROM orders'));
 assert.ok(worker.includes('LIMIT ? OFFSET ?'));
 assert.ok(admin.includes('ordersSearchSubmit'));
 assert.ok(admin.includes('ordersPrev'));
 assert.ok(admin.includes('ordersNext'));
 assert.ok(admin.includes('orderPage=1'));
});


test('ordine: badge da avvisare e avvisato collegati alla conferma persistente',()=>{
 assert.ok(worker.includes('AS customer_notified_at'));
 assert.ok(worker.includes('AS needs_customer_notice'));
 assert.ok(worker.includes('order_communications'));
 assert.ok(worker.includes('notified_at:notifiedAt'));
 assert.ok(admin.includes('customer-notice-badge'));
 assert.ok(admin.includes('! Da avvisare'));
 assert.ok(admin.includes('✓ Avvisato'));
 assert.ok(admin.includes('order.needs_customer_notice=false'));
});
