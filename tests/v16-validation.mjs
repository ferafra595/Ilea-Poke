import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {phonePickerMarkup,initPhonePicker,getPhonePickerValue} from '../public/phone-prefix.js';

const worker=readFileSync(new URL('../public/_worker.js',import.meta.url),'utf8');
const admin=readFileSync(new URL('../public/admin.js',import.meta.url),'utf8');
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const lib=new Function('crypto',worker.replace('export default {','const workerDefault = {')+';return {computeItems,slotsFor,mealRules,deliveryWindow,slotAcceptable,orderEditChanges,recoveryCode,normalizePhone,customerPhoneKey};')(webcrypto);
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


test('prefissi internazionali condivisi da checkout, recupero e ordine Admin',()=>{
 assert.ok(app.includes("phonePickerMarkup('phone')"));
 assert.ok(app.includes("phonePickerMarkup('reorderPhone')"));
 assert.ok(admin.includes("phonePickerMarkup('manualPhone')"));
 assert.ok(app.includes("getPhonePickerValue(document,'phone')"));
 assert.ok(app.includes("getPhonePickerValue(box,'reorderPhone')"));
 assert.ok(admin.includes("getPhonePickerValue(modal,'manualPhone')"));
 const html=phonePickerMarkup('clientPhone');
 assert.ok(html.includes('value="39" selected'));
 assert.ok(html.includes('value="41"'));
 assert.ok(html.includes('value="44"'));
 assert.ok(html.includes('value="other"'));
});
test('numeri esteri mantengono il proprio prefisso senza essere associati all’Italia',()=>{
 assert.equal(lib.normalizePhone('+393331234567'),'+393331234567');
 assert.equal(lib.normalizePhone('+41791234567'),'+41791234567');
 assert.equal(lib.normalizePhone('+3581234567'),'+3581234567');
 assert.equal(lib.normalizePhone('+12025550180'),'+12025550180');
 assert.equal(lib.normalizePhone('3331234567'),'+393331234567');
 assert.equal(lib.customerPhoneKey('+3581234567'),'3581234567');
 assert.equal(lib.customerPhoneKey('+393331234567'),'393331234567');
 assert.notEqual(lib.customerPhoneKey('+41791234567'),lib.customerPhoneKey('+393331234567'));
});
test('selettore prepara numero completo per nuovo cliente e caricamento cliente esistente',()=>{
 const make=(initial='')=>{
  const picker={value:'39',onchange:null},custom={value:'',required:false,classList:{toggle(){}}},local={value:initial};
  const els={'#clientPhonePrefix':picker,'#clientPhoneCustomPrefix':custom,'#clientPhone':local};
  return {root:{querySelector:selector=>els[selector]},picker,custom,local};
 };
 const swiss=make();
 initPhonePicker(swiss.root,'clientPhone','+41791234567');
 assert.equal(swiss.picker.value,'41');assert.equal(swiss.local.value,'791234567');
 assert.equal(getPhonePickerValue(swiss.root,'clientPhone'),'+41791234567');
 const italy=make('3331234567');
 assert.equal(getPhonePickerValue(italy.root,'clientPhone'),'+393331234567');
 const custom=make('123456789');
 custom.picker.value='other';custom.custom.value='+995';
 assert.equal(getPhonePickerValue(custom.root,'clientPhone'),'+995123456789');
 assert.throws(()=>getPhonePickerValue(make('12').root,'clientPhone'),/numero WhatsApp valido/);
});


test('una, due o tre basi selezionate: una obbligatoria e prezzi coerenti',()=>{
 const base=categories.find(c=>c.id==='base');
 const original=base.ingredients.slice();
 base.ingredients=[
  {id:'riso',name:'Riso sushi',active:true,available:true,allergens:[]},
  {id:'nero',name:'Riso nero',active:true,available:true,allergens:[]},
  {id:'iceberg',name:'Iceberg',active:true,available:true,allergens:[]}
 ];
 const oldExtra=base.extra_cents;
 try{
  base.extra_cents=0;
  const build=ids=>lib.computeItems([{quantity:1,selections:{...picks,base:ids.map(id=>({id,quantity:1}))}}],categories,config);
  assert.equal(build(['riso']).total,1000);
  assert.equal(build(['riso','nero']).total,1000);
  assert.equal(build(['riso','nero','iceberg']).total,1000);
  assert.throws(()=>build([]),/base/);
  assert.throws(()=>lib.computeItems([{quantity:1,selections:{...picks,base:[{id:'riso',quantity:2}]}}],categories,config),/base/);
  base.extra_cents=150;
  assert.equal(build(['riso','nero']).total,1150);
  assert.equal(build(['riso','nero','iceberg']).total,1300);
 }finally{base.ingredients=original;base.extra_cents=oldExtra;}
});
test('Home e Admin non sostituiscono le basi già selezionate',()=>{
 assert.ok(app.includes('picks[cat]={...p,[id]:v?0:1}'));
 assert.ok(admin.includes('picks[c.id]={...picks[c.id],[id]:n?0:1}'));
 assert.ok(app.includes("Seleziona almeno una base"));
 assert.ok(admin.includes("Seleziona almeno una base."));
});


test('stampa: una pagina A5 separata per ogni Poké, incluse quantità multiple',()=>{
 assert.ok(admin.includes("for(let n=0;n<qty;n++)bowls.push"));
 assert.ok(admin.includes('bowls.map(({it,recipe,unit,quantity},i)=>'));
 assert.ok(admin.includes('1 × STARTER BOWL'));
 assert.ok(admin.includes('NOTE CUCINA'));
 assert.ok(admin.includes('TOTALE INTERO ORDINE'));
 assert.ok(admin.includes('@page{size:A5 portrait;margin:7mm}'));
 assert.ok(admin.includes('break-after:page'));
 assert.ok(admin.includes('.ticket-sheet:last-of-type{break-after:auto'));
 assert.ok(admin.includes('Stampa '+ "'+bowls.length+'" +' comande A5'));
});

test('regole salse personalizzabili, inclusi valori zero',()=>{const input=[{quantity:1,selections:{...picks,salse:[{id:'salsa-soia',quantity:2},{id:'philadelphia',quantity:1}]}}];assert.equal(lib.computeItems(input,categories,{...config,sauce_soy_included:'2',sauce_extra_cents:'125'}).total,1125);assert.equal(lib.computeItems(input,categories,{...config,sauce_soy_included:'0',sauce_extra_cents:'0'}).total,1000);});
test('correzione amministrativa su data storica senza riaprire gli ordini pubblici',()=>{const d='2020-01-03',s={orders_enabled:'true',pickup_schedule:JSON.stringify({5:[['19:00','20:00']]}),slot_minutes:'30',slot_capacity:'5'};assert.deepEqual(lib.slotsFor(d,s,{}),[]);assert.deepEqual(lib.slotsFor(d,s,{'19:30':5},d).map(x=>x.time),['19:00','20:00']);assert.deepEqual(lib.slotsFor(d,s,{},'2020-01-02'),[]);assert.deepEqual(lib.slotsFor(d,{...s,blocked_slots:JSON.stringify({[d]:['19:00']})},{},d).map(x=>x.time),['19:30','20:00']);});

test('pranzo disattivato conserva la cena e attivato usa capienza e passo indipendenti',()=>{const d='2020-01-03',s={orders_enabled:'true',pickup_schedule:JSON.stringify({5:[['19:00','19:30']]}),lunch_schedule:JSON.stringify({5:[['12:00','12:30']]}),slot_minutes:'30',slot_capacity:'5',lunch_slot_minutes:'15',lunch_slot_capacity:'2'};assert.deepEqual(lib.slotsFor(d,s,{},d).map(x=>x.time),['19:00','19:30']);const active={...s,lunch_enabled:'true'};assert.deepEqual(lib.slotsFor(d,active,{},d).map(x=>[x.time,x.capacity]),[['12:00',2],['12:15',2],['12:30',2],['19:00',5],['19:30',5]]);assert.deepEqual(lib.slotsFor(d,{...active,lunch_closed_dates:JSON.stringify([d])},{},d).map(x=>x.time),['19:00','19:30']);});

test('dashboard usa la capienza del servizio e preserva i dettagli durante il refresh',()=>{assert.equal(lib.mealRules({lunch_enabled:'true',lunch_slot_capacity:'4',slot_capacity:'12'},'12:30').cap,4);assert.equal(lib.mealRules({lunch_enabled:'true',lunch_slot_capacity:'4',slot_capacity:'12'},'19:30').cap,12);assert.ok(worker.includes('capacity:cap,remaining:Math.max(0,cap-bowls)'));assert.ok(admin.includes('operatorBusy()'));assert.ok(admin.includes('nextHost.replaceWith(previousHost)'));assert.ok(admin.includes('ordersSignature()'));assert.ok(admin.includes('openDetails.get(card.dataset.orderId)'));});

test('public cart keeps quantity, price and action controls in separate responsive rows',()=>{for(const token of ['cartitem-heading','cartitem-description','cartitem-quantity-row','cartitem-tools','data-edit','data-duplicate','data-remove','data-qty'])assert.ok(app.includes(token));const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');assert.ok(css.includes('#summaryContent .cartitem-tools'));assert.ok(css.includes('@container (max-width:245px)'));});

test('fasce sovrapposte o adiacenti non duplicano gli slot',()=>{const d='2020-01-03',s={orders_enabled:'true',pickup_schedule:JSON.stringify({5:[['19:00','19:30'],['19:30','20:00']]}),slot_minutes:'30',slot_capacity:'5'};assert.deepEqual(lib.slotsFor(d,s,{},d).map(x=>x.time),['19:00','19:30','20:00']);});
test('protezione connessione, richieste obsolete e recupero menu',()=>{assert.ok(admin.includes('orderConnection(false)'));assert.ok(admin.includes('AbortController'));assert.ok(app.includes('seq!==slotSequence||!el.isConnected'));assert.ok(app.includes('data-retry-slots'));assert.ok(app.includes('id="retryMenu"'));assert.ok(app.includes('request_id:pendingRequestId'));assert.ok(worker.includes('WHERE client_request_id=?'));});

test('dettaglio consegna condiviso fra WhatsApp e comande A5',()=>{const start=admin.indexOf('function deliveryCostBreakdown('),end=admin.indexOf('function whatsappUrl(',start);assert.ok(start>=0&&end>start);const {deliveryCostBreakdown,deliveryCostLabel}=new Function('eur',admin.slice(start,end)+';return {deliveryCostBreakdown,deliveryCostLabel};')(n=>(n/100).toFixed(2)+' EUR');const one={fulfillment_type:'delivery',items:[{quantity:1,unit_cents:1200}],delivery_fee_cents:200,total_cents:1400};assert.deepEqual(deliveryCostBreakdown(one),{count:1,fee:200,unit:200,subtotal:1200});const many={...one,items:[{quantity:2,unit_cents:1200},{quantity:1,unit_cents:1400}],delivery_fee_cents:600,total_cents:4400};assert.deepEqual(deliveryCostBreakdown(many),{count:3,fee:600,unit:200,subtotal:3800});assert.match(deliveryCostLabel(deliveryCostBreakdown(many)),/6.00 EUR.*3 Poké.*2.00 EUR per Poké/);assert.equal(deliveryCostBreakdown({...one,fulfillment_type:'pickup'}),null);assert.equal(deliveryCostBreakdown({...many,delivery_fee_cents:undefined}).fee,600);assert.ok(admin.includes('ticket-unit-fee'));assert.ok(admin.includes('ticket-delivery-fee'));});

test('stampa: totale di ciascuna Poké con consegna, senza alterare il totale ordine',async()=>{
 const start=admin.indexOf('async function printOrder('),end=admin.indexOf('function ingredientPhotoSrc(',start);
 const costsStart=admin.indexOf('function deliveryCostBreakdown('),costsEnd=admin.indexOf('function whatsappUrl(',costsStart);
 let html='';
 const orders=[];
 const window={open:()=>({document:{open(){},write(value){html=value;},close(){}}})};
 const eur=n=>(n/100).toFixed(2).replace('.',',')+' €';
 const printOrder=new Function('orders','window','eur','esc','deliveryAddressText',admin.slice(costsStart,costsEnd)+admin.slice(start,end)+';return printOrder;')(orders,window,eur,String,()=> 'Indirizzo di test');
 const o={id:'test',date:'2026-12-18',time:'19:45',fulfillment_type:'delivery',delivery_fee_cents:400,total_cents:2850,items:[{quantity:1,unit_cents:1250},{quantity:1,unit_cents:1200}]};
 orders.push(o);
 await printOrder(o.id);
 const rows=()=>[...html.matchAll(/<div class="ticket-unit-total"><span>TOTALE SINGOLA POKÉ \+ CONSEGNA<\/span><strong>(.*?)<\/strong><\/div>/g)].map(m=>m[1]);
 assert.deepEqual(rows(),['14,50 €','14,00 €']);
 assert.equal(html.split('TOTALE INTERO ORDINE: 28,50 €').length-1,2);
 o.items=[{quantity:2,unit_cents:1250}];o.total_cents=2900;
 await printOrder(o.id);
 assert.deepEqual(rows(),['14,50 €','14,50 €']);
 o.fulfillment_type='pickup';o.delivery_fee_cents=0;o.total_cents=2500;
 await printOrder(o.id);
 assert.deepEqual(rows(),[]);
 assert.ok(!html.includes('Consegna singola Poké:'));
 o.fulfillment_type='delivery';o.delivery_fee_cents=400;o.total_cents=2900;o.items=[{quantity:2,unit_cents:null}];
 await printOrder(o.id);
 assert.deepEqual(rows(),['Non disponibile','Non disponibile']);
});

test('da incassare: conteggio globale e filtro server prima della paginazione',()=>{
 const predicate=new Function(worker.slice(0,worker.indexOf('const encode'))+';return UNPAID_DELIVERED_SQL;')();
 assert.equal(predicate,"status='completed' AND payment_status='unpaid'");
 const operations=worker.slice(worker.indexOf("if(p==='/api/admin/operations'"),worker.indexOf("if(p==='/api/admin/events'"));
 assert.ok(operations.includes("'SELECT COUNT(*) AS n FROM orders WHERE '+UNPAID_DELIVERED_SQL"));
 assert.ok(operations.includes('unpaid_delivered:Number(unpaidDelivered?.n||0)'));
 const archive=worker.slice(worker.indexOf("if(p==='/api/admin/orders'"),worker.indexOf("if(p==='/api/admin/order-detail'"));
 assert.ok(archive.indexOf("if(filter==='unpaid_delivered'){where+=' AND '+UNPAID_DELIVERED_SQL;}")<archive.indexOf('SELECT COUNT(*) AS n FROM orders'));
 assert.ok(archive.includes("if(filter==='unpaid_delivered'){where+=' AND '+UNPAID_DELIVERED_SQL;}"));
 assert.ok(admin.includes("['unpaid_delivered','Da incassare']"));
 assert.ok(admin.includes("['Da incassare',data.unpaid_delivered"));
 assert.ok(admin.includes("date='all';filter=quickView==='unpaid_delivered'?'unpaid_delivered':'all'"));
 assert.ok(admin.includes("if(requestPage>(data.pages??1)){orderPage=data.pages??1;refreshAgain=true;return;}"));
 assert.ok(admin.includes("flash('Pagamento registrato');await fetchOrders(false,true);"));
});

test('stampa A5: margini di sicurezza, adattamento per singola pagina e nessun taglio rigido',()=>{
 const start=admin.indexOf("'@media print{html,body{width:auto"),end=admin.indexOf("'</style></head><body>'+pages",start);
 assert.ok(start>=0&&end>start);
 const printCss=admin.slice(start,end);
 assert.ok(printCss.includes('width:128mm;max-width:100%;height:auto;min-height:0'));
 assert.ok(printCss.includes('zoom:var(--print-scale,1)'));
 assert.ok(!printCss.includes('overflow:hidden'));
 assert.ok(!printCss.includes('max-height:210mm'));
 assert.ok(admin.includes('186*96/25.4'));
 assert.ok(admin.includes('window.addEventListener("beforeprint",fitTicketsForPrint)'));
 assert.ok(admin.includes('class="ticket-sheet"><div class="ticket-content"'));
});

test('adattamento A5: comande corte in scala originale, lunghe ridotte e ricalcolate prima della stampa',async()=>{
 const start=admin.indexOf('async function printOrder('),end=admin.indexOf('function ingredientPhotoSrc(',start);
 const costsStart=admin.indexOf('function deliveryCostBreakdown('),costsEnd=admin.indexOf('function whatsappUrl(',costsStart);
 let html='';
 const orders=[{id:'fit',date:'2026-12-28',time:'20:30',fulfillment_type:'delivery',delivery_fee_cents:400,total_cents:2900,items:[{quantity:2,unit_cents:1250}]}];
 const popup={document:{open(){},write(value){html=value;},close(){}}};
 const printOrder=new Function('orders','window','eur','esc','deliveryAddressText',admin.slice(costsStart,costsEnd)+admin.slice(start,end)+';return printOrder;')(orders,{open:()=>popup},String,String,()=> 'Test');
 await printOrder('fit');
 const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
 let heights=[500,900],scales=[],removed=0,beforePrint;
 const contents=heights.map((_,i)=>({cloneNode:()=>({style:{},getBoundingClientRect:()=>({height:heights[i]}),remove:()=>removed++}),style:{setProperty:(name,value)=>{assert.equal(name,'--print-scale');scales[i]=Number(value);}}}));
 const document={querySelectorAll:()=>contents,body:{appendChild(){}}};
 new Function('document','window',script)(document,{addEventListener:(event,fn)=>{assert.equal(event,'beforeprint');beforePrint=fn;}});
 const limit=186*96/25.4;
 assert.equal(scales[0],1);
 assert.ok(scales[1]<1&&900*scales[1]<=limit);
 heights=[1100,600];beforePrint();
 assert.ok(1100*scales[0]<=limit);
 assert.equal(scales[1],1);
 assert.equal(removed,4);
});
