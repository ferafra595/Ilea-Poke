import {downloadReportPdf} from './pdf-export.js';
import {phonePickerMarkup,initPhonePicker,getPhonePickerValue} from './phone-prefix.js';
const reportLabel=k=>({orders:'Ordini ricevuti',bowls:'Poké ordinate',requested_cents:'Valore ordini validi',paid_cents:'Incassi registrati',delivered:'Ordini consegnati',not_delivered:'Non consegnati',pending:'In attesa',accepted:'Confermati / in preparazione',cancelled:'Annullati',rejected:'Rifiutati',no_show:'Non ritirati',unique_customers:'Clienti unici',repeat_customers:'Clienti ricorrenti nel periodo',valid_bowls:'Poké in ordini validi',delivered_bowls:'Poké consegnati',sauce_extra_cents:'Supplementi salse',other_extra_cents:'Altri supplementi',uncollected_overdue:'In ritardo',unpaid_delivered:'Consegnati da incassare',whatsapp_opened:'WhatsApp aperti',excess_cents:'Extra',delivery_fees_charged_cents:'Contributi domicilio'})[k]||k.replaceAll('_',' ');
const $=s=>document.querySelector(s);const eur=c=>(c/100).toLocaleString('it-IT',{style:'currency',currency:'EUR'});const esc=s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
let quickView='all',lastRenderSignature='',pendingOrderCount=0,refreshAgain=false,orderPage=1,orderPages=1,orderTotal=0,serverOrderSearch='';
let cfg=null,orders=[],section='orders',date=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),filter='all',refreshing=false,lastIds=new Set(),initialized=false,notifySound=false;
async function api(path,opts={}){const r=await fetch(path,{credentials:'same-origin',...opts,headers:{'content-type':'application/json',...(opts.headers||{})}});let j;try{j=await r.json()}catch{throw Error('Risposta del server non valida');}if(!r.ok){if(r.status===401&&path!=='/api/admin/login'&&path!=='/api/admin/me'){document.querySelector('#dashboard')?.classList.add('hidden');document.querySelector('#login')?.classList.remove('hidden');}throw Error(j.error||'Errore server');}return j;}
function flash(msg){const t=$('#toast');t.textContent=msg;t.classList.remove('hidden');setTimeout(()=>t.classList.add('hidden'),4000);}
async function loadBootstrap(){cfg=await api('/api/admin/bootstrap');}
async function login(ev){ev.preventDefault();try{await api('/api/admin/login',{method:'POST',body:JSON.stringify({password:$('#password').value})});$('#loginError').textContent='';await showApp();}catch(e){$('#loginError').textContent=e.message;}}
async function showApp(){await loadBootstrap();$('#login').classList.add('hidden');$('#dashboard').classList.remove('hidden');ensureDeliveryNav();ensurePrintNav();ensureMobileNav();await fetchOrders(true);navigate('orders');}
function statusLabel(x){return {pending:'In attesa',accepted:'Confermato',preparing:'Confermato',ready:'Confermato',completed:'Consegnato',rejected:'Annullato',cancelled:'Annullato',no_show:'Non ritirato'}[x]||x;}
function statusClass(x){return x==='pending'?'warn':x==='accepted'||x==='ready'||x==='completed'?'success':x==='rejected'||x==='cancelled'||x==='no_show'?'danger-tag':'';}
function playAlert(){try{const ctx=new (window.AudioContext||window.webkitAudioContext)();const osc=ctx.createOscillator(),gain=ctx.createGain();osc.type='sine';osc.frequency.value=830;gain.gain.value=.09;osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+.17);osc.onended=()=>ctx.close();}catch{}}
async function fetchOrders(initial=false,force=false){
 if(refreshing){if(force)refreshAgain=true;return;}
 refreshing=true;
 try{
  const requestDate=date,requestFilter=filter,requestPage=orderPage,requestSearch=serverOrderSearch;
  const q=new URLSearchParams({date:requestDate,filter:requestFilter,page:requestPage,q:requestSearch});
  const data=await api('/api/admin/orders?'+q);
  const pendingList=await api('/api/admin/orders?date=all&filter=pending');
  if(requestDate!==date||requestFilter!==filter||requestPage!==orderPage||requestSearch!==serverOrderSearch)return;
  const newPending=pendingList.orders.filter(o=>!lastIds.has(o.id));
  if(initial)initialized=true;
  else if(initialized&&newPending.length){
   playAlert();
   flash('🔔 '+newPending.length+' nuovo/i ordine/i!');
   if(typeof Notification!=='undefined'&&Notification.permission==='granted'){
    try{new Notification('Ilèa Resort: nuovi ordini',{body:newPending.length+' richieste da confermare nel gestionale.'});}catch{}
   }
  }
  pendingList.orders.forEach(o=>lastIds.add(o.id));
  pendingOrderCount=pendingList.total??pendingList.orders.length;
  document.title=(pendingOrderCount?'('+pendingOrderCount+') ':'')+'Ilèa Resort · Control Center';
  orders=data.orders;orderTotal=data.total??orders.length;orderPages=data.pages??1;
  const signature=JSON.stringify([date,filter,orderPage,serverOrderSearch,orders]);
  // Non distruggere il DOM ogni 12 secondi: sugli iPhone provoca salti nello scroll e perdita del focus.
  if(section==='orders'&&(force||signature!==lastRenderSignature)){
    const focus=document.activeElement,searchFocused=focus?.id==='ordersSearch';
    const oldScroll=window.scrollY;
    if(searchFocused&&!force)return;
    renderOrders();
    lastRenderSignature=signature;
    if(!initial&&oldScroll>0)requestAnimationFrame(()=>window.scrollTo({top:oldScroll,behavior:'instant'}));
  }
 }catch(e){flash(e.message);}
 finally{refreshing=false;if(refreshAgain){refreshAgain=false;queueMicrotask(()=>fetchOrders(false,true));}}
}
function ensurePrintNav(){
 const nav=$('#nav');if(!nav||nav.querySelector('[data-section="print"]'))return;
 const btn=document.createElement('button');btn.type='button';btn.dataset.section='print';btn.textContent='🖨️ Centro stampa';
 const last=nav.querySelector('[data-section="settings"]');if(last)nav.insertBefore(btn,last);else nav.append(btn);
 btn.onclick=()=>navigate('print');
}
function ensureMobileNav(){
 const nav=$('#nav');if(!nav||nav.querySelector('[data-section="more"]'))return;
 const more=document.createElement('button');more.type='button';more.dataset.section='more';
 more.className='admin-more-tab';more.innerHTML='<span class="mobile-tab-symbol">☰</span><span class="mobile-tab-label">Altro</span>';
 more.setAttribute('aria-controls','adminMoreDrawer');more.setAttribute('aria-expanded','false');
 nav.append(more);
 const backdrop=document.createElement('div');backdrop.id='adminMoreBackdrop';backdrop.className='admin-more-backdrop hidden';
 const drawer=document.createElement('div');drawer.id='adminMoreDrawer';drawer.className='admin-more-drawer hidden';
 drawer.setAttribute('role','dialog');drawer.setAttribute('aria-label','Altre sezioni del gestionale');
 document.body.append(backdrop,drawer);
 const close=()=>{drawer.classList.add('hidden');backdrop.classList.add('hidden');more.setAttribute('aria-expanded','false');};
 const build=()=>{
  const keys=['ingredients','menu','closing','delivery','print','settings'];
  drawer.innerHTML='<div class="more-drawer-heading"><strong>Altre sezioni</strong><button type="button" class="btn small light" id="closeMoreDrawer" aria-label="Chiudi menu">✕</button></div><div class="more-drawer-grid">'+keys.map(k=>{
   const item=nav.querySelector('[data-section="'+k+'"]');return item?'<button type="button" class="more-drawer-item '+(section===k?'is-active':'')+'" data-more-target="'+k+'">'+esc(item.textContent)+'</button>':'';
  }).join('')+'</div>';
  drawer.querySelector('#closeMoreDrawer').onclick=close;
  drawer.querySelectorAll('[data-more-target]').forEach(x=>x.onclick=()=>{close();navigate(x.dataset.moreTarget);window.scrollTo({top:0,behavior:'instant'});});
 };
 more.onclick=()=>{if(!drawer.classList.contains('hidden')){close();return;}build();drawer.classList.remove('hidden');backdrop.classList.remove('hidden');more.setAttribute('aria-expanded','true');};
 backdrop.onclick=close;
 window.addEventListener('keydown',ev=>{if(ev.key==='Escape')close();});
}
function ensureDeliveryNav(){const nav=$('#nav');if(!nav||nav.querySelector('[data-section="delivery"]'))return;const btn=document.createElement('button');btn.type='button';btn.dataset.section='delivery';btn.textContent='🛵 Consegne';const last=nav.querySelector('[data-section="settings"]');if(last)nav.insertBefore(btn,last);else nav.append(btn);btn.onclick=()=>navigate('delivery');}
function navigate(s){section=s;$('#nav').querySelectorAll('button').forEach(b=>b.classList.toggle('selected',b.dataset.section===s||(b.dataset.section==='more'&&!['orders','calendar','customers','statistics'].includes(s))));$('#pageTitle').textContent={orders:'Ordini Poké',ingredients:'Ingredienti e disponibilità',menu:'Menù e prezzi',calendar:'Calendario ritiri',settings:'Impostazioni',statistics:'Statistiche e risultati',customers:'Clienti e storico',closing:'Chiusura giornaliera',delivery:'Zone e orari domicilio',print:'Centro stampa e code'}[s];if(s==='orders'){renderOrders();lastRenderSignature=JSON.stringify([date,filter,orderPage,serverOrderSearch,orders]);}if(s==='ingredients')renderIngredients();if(s==='menu')renderMenu();if(s==='calendar'){renderCalendar();initCalendarOverview();}if(s==='settings')renderSettings();if(s==='statistics')renderStatistics();if(s==='customers')renderCustomers();if(s==='closing')renderClosing();if(s==='delivery')renderDeliveryAdmin();if(s==='print')renderPrintCenter();}
const heading=(title,desc)=>`<h3>${title}</h3><p class="muted">${desc}</p>`;
function orderDetails(o){return o.items.map((item,n)=>`<div style="margin-bottom:12px"><strong>${item.quantity} × Starter Bowl ${n+1} · ${eur(item.unit_cents)} cad.</strong><div>${item.selections.map(c=>c.selected.length?`<div><b>${esc(c.category)}</b>: ${c.selected.map(s=>esc(s.name)+(s.quantity>1?(' ×'+s.quantity):'')).join(', ')}</div>`:'').join('')}</div></div>`).join('');}
function whatsappUrl(o,recoveryCode="",changeLines=[]){if(o.status==='no_show'){const msg=`Ciao ${o.customer_name}, ti informiamo che il tuo ordine Poké ${o.id}, previsto per il ${o.date} alle ${o.time}, risulta ${o.fulfillment_type==='delivery'?'non consegnato':'non ritirato'}. Per chiarimenti contatta Ilèa Resort. Grazie.`;return `https://wa.me/${o.phone.replace(/\D/g,'')}?text=${encodeURIComponent(msg)}`;}const footer=cfg.settings.whatsapp_message_footer||'Grazie per aver scelto Ilèa Resort!';const changesText=changeLines.length?'⚠️ ATTENZIONE: ABBIAMO MODIFICATO IL TUO ORDINE.\n'+changeLines.slice(-14).map(x=>'• '+x).join('\n')+'\n\n':'';const msg=`Ciao ${o.customer_name}! 🌿\n\nIl tuo ordine Poké ${o.id} è confermato! ✅\n\n${changesText}${o.items.map((i,n)=>`${i.quantity} × Starter Bowl ${n+1}\n${i.selections.filter(c=>c.selected.length).map(c=>c.category+': '+c.selected.map(s=>s.name+(s.quantity>1?(' ×'+s.quantity):'')).join(', ')).join('\n')}`).join('\n\n')}\n\nTotale: ${eur(o.total_cents)}\n${o.fulfillment_type==='delivery'?'Consegna a domicilio':'Ritiro'}: ${o.date} alle ${o.time}\n${o.fulfillment_type==='delivery'?deliveryAddressText(o):cfg.settings.restaurant_address||'Ilèa Resort'}\nPagamento ${o.fulfillment_type==='delivery'?'alla consegna':'al ritiro'}.\n\n${recoveryCode?`🔐 Il tuo codice personale per ritrovare i Poké da qualsiasi dispositivo: ${recoveryCode}\nVai sul sito e inserisci numero + codice in «Ritrova i tuoi ordini». Conserva il codice e non condividerlo.\n\n`:''}${footer}`;return `https://wa.me/${o.phone.replace(/\D/g,'')}?text=${encodeURIComponent(msg)}`;}

function routeWhatsApp(x){if(!x.delay_minutes)return '';const raw=String(x.phone||'').replace(/\D/g,'');if(!raw)return '';const applied=Boolean(x.confirmed_at);const msg=applied?`Ciao ${x.name}, ti confermiamo che l'orario di consegna per l'ordine Ilèa Resort è stato aggiornato dalle ${x.requested_time} alle ${x.estimated_time}. Ti chiediamo di confermarci la disponibilità. Grazie!`:`Ciao ${x.name}, per il tuo ordine Ilèa Resort previsto alle ${x.requested_time}, ti proponiamo la consegna alle ${x.estimated_time}. Puoi confermarci se questo orario va bene? Grazie!`;return `<a class="btn small outline" target="_blank" rel="noopener" href="https://wa.me/${raw}?text=${encodeURIComponent(msg)}">${applied?'Avvisa nuovo orario':'Proponi orario'} WhatsApp ↗</a>`;}
function deliveryAddressText(o){const a=o.delivery_address||{};return [a.street&&a.number?`${a.street} ${a.number}`:a.street,[a.zip,a.city].filter(Boolean).join(' '),a.zone_name&&`Zona ${a.zone_name}`,a.bell&&`Citofono: ${a.bell}`,a.floor&&`Piano/scala: ${a.floor}`,a.instructions&&`Note: ${a.instructions}`].filter(Boolean).join(' · ');}
async function openReschedule(id){const o=orders.find(x=>x.id===id);if(!o)return;const dlg=document.createElement('dialog');dlg.className='ilea-dialog';dlg.innerHTML=`<div class="dialog-head"><h2>Cambia orario · ${esc(id)}</h2><button type="button" class="btn small outline" id="resClose">Chiudi</button></div><p class="muted">${o.fulfillment_type==='delivery'?'Consegna a domicilio':'Ritiro'} · ${esc(o.date)} alle ${esc(o.time)}. Sono ammessi soltanto gli slot disponibili del calendario.</p><div class="field"><label>Nuova data</label><input type="date" id="resDate" value="${esc(o.date)}"></div><div class="field"><label>Nuovo orario disponibile</label><select id="resTime"><option value="">Caricamento…</option></select></div><p class="error" id="resError"></p><button type="button" class="btn block" id="resSave">Salva orario</button>`;document.body.append(dlg);dlg.showModal();dlg.querySelector('#resClose').onclick=()=>dlg.close();dlg.onclose=()=>dlg.remove();const date=dlg.querySelector('#resDate'),time=dlg.querySelector('#resTime');const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());date.min=o.date<today?o.date:today;let seq=0;const save=dlg.querySelector('#resSave'),error=dlg.querySelector('#resError');const reload=async()=>{const token=++seq;const selected=date.value;time.disabled=true;save.disabled=true;error.textContent='';time.innerHTML='<option value="">Caricamento…</option>';try{const r=await api('/api/admin/manual-slots?date='+encodeURIComponent(selected)+'&order_id='+encodeURIComponent(id));if(token!==seq)return;const values=r.slots.map(x=>x.time);if(date.value===o.date&&!values.includes(o.time))values.push(o.time);values.sort();time.innerHTML='<option value="">Seleziona un orario</option>'+values.map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join('');time.value=date.value===o.date?o.time:'';time.disabled=!values.length;save.disabled=!values.length;if(!r.slots.length)error.textContent='Nessun altro orario disponibile per questa data. Seleziona un altro giorno o controlla il calendario.';}catch(e){if(token!==seq)return;error.textContent=e.message;time.innerHTML='<option value="">Orari non disponibili</option>';}};date.onchange=reload;await reload();dlg.querySelector('#resSave').onclick=async()=>{try{if(!time.value)throw Error('Seleziona un orario');await api('/api/admin/order-reschedule',{method:'POST',body:JSON.stringify({id,date:date.value,time:time.value})});dlg.close();flash('Orario aggiornato. Avvisa il cliente con WhatsApp per comunicare la variazione.');await fetchOrders();}catch(e){dlg.querySelector('#resError').textContent=e.message;}};}
function renderDeliveryAdmin(){const current=cfg.settings,z=cfg.delivery_zones||[];$('#view').innerHTML=`<div class="admin-card"><h2>Consegna a domicilio</h2><p class="muted">Imposta la fascia oraria in cui i clienti possono INVIARE richieste per il domicilio. L’orario della consegna si sceglie separatamente negli slot del calendario.</p><form id="deliverySettings"><label class="delivery-toggle"><input type="checkbox" id="deliveryEnabled" ${current.delivery_enabled==='true'?'checked':''}> Abilita ordini a domicilio</label><div class="formgrid"><div class="field"><label>Richieste aperte dalle</label><input type="time" id="deliveryStart" value="${esc(current.delivery_order_start||'15:00')}"></div><div class="field"><label>Richieste aperte fino alle</label><input type="time" id="deliveryEnd" value="${esc(current.delivery_order_end||'19:30')}"></div></div><p class="muted">Fuori dalla fascia i clienti potranno ordinare solo con ritiro. Gli orari fanno riferimento all’Italia (Europe/Rome).</p><button class="btn">Salva orari e attivazione</button></form></div><div class="admin-card"><div class="row between"><div><h3>Zone di consegna</h3><p class="muted">Puoi creare zone e disattivarle senza cancellare gli indirizzi degli ordini storici.</p></div><button class="btn small" id="addDeliveryZone">＋ Aggiungi zona</button></div><div class="delivery-zone-list">${z.map(x=>`<div class="delivery-zone-card"><div><strong>${esc(x.name)}</strong> <span class="tag">Ordine percorso: ${Number(x.sort_order||0)}</span><div class="muted">${x.postal_codes?'CAP: '+esc(x.postal_codes):'Tutti i CAP indicati dal cliente, da verificare'} · 2,00 € per Poké · ${x.active?'Attiva':'Disattivata'}</div></div><div class="row"><button class="btn small outline" data-zone-edit="${esc(x.id)}">Modifica</button><button class="btn small light" data-zone-toggle="${esc(x.id)}">${x.active?'Disattiva':'Riattiva'}</button></div></div>`).join('')||'<p class="muted">Non ci sono zone: aggiungi la prima, poi abilita il domicilio.</p>'}</div></div>`;
 $('#view').insertAdjacentHTML('beforeend',`<section class="admin-card"><h3>Organizza i giri di consegna</h3><p class="muted">Dopo la chiusura degli ordini a domicilio, prepara un piano per zone e orari. Le zone seguono la priorità configurata sopra; le consegne distano almeno ${esc(current.delivery_gap_minutes||'15')} minuti l’una dall’altra. È una stima operativa: controlla il percorso prima di confermare e avvisa i clienti dei nuovi orari.</p><div class="formgrid"><div class="field"><label>Giorno consegne</label><input id="deliveryPlanDay" type="date" value="${new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}"></div><div class="field"><label>Intervallo minimo fra consegne (minuti)</label><select id="deliveryGap">${[5,10,15,20,30,45,60].map(x=>`<option value="${x}" ${Number(current.delivery_gap_minutes||15)===x?'selected':''}>${x} minuti</option>`).join('')}</select></div></div><div class="row tableflex"><button class="btn light" id="saveGap">Salva intervallo</button><button class="btn" id="previewPlan">Calcola giro</button></div><div id="deliveryPlanResult"></div></section>`);
 $('#saveGap').onclick=async()=>{try{await saveSettings({delivery_gap_minutes:Number($('#deliveryGap').value)});flash('Intervallo aggiornato');renderDeliveryAdmin();}catch(e){flash(e.message);}};
 $('#previewPlan').onclick=async()=>{const host=$('#deliveryPlanResult');host.textContent='Elaborazione...';try{
 const chosenDate=$('#deliveryPlanDay').value;
 const data=await api('/api/admin/delivery-plan?date='+encodeURIComponent(chosenDate));
 const info=data.already_applied?'✅ Giro già impostato: gli orari degli ordini e delle comande sono aggiornati.':data.partial_applied?'Alcune consegne sono già pianificate: verifica gli ordini prima di modificare il giro.':data.can_confirm?'Controlla attentamente il giro e premi Imposta giro per applicare gli orari.':'Potrai impostare il giro solo dopo le '+esc(data.cutoff)+' del giorno selezionato.';
 host.innerHTML=`<div class="route-notice">${esc(data.warning)}<br>${info}</div><div class="route-plan-list">${data.plan.map(x=>`<div class="route-stop"><div><strong>${x.sequence}. ${esc(x.zone_name)} · ${esc(x.estimated_time)}</strong> <span class="muted">${esc(x.requested_time)} ${data.already_applied?'orario precedente':'richiesto'} ${x.delay_minutes?`· +${x.delay_minutes} min`:''}${x.next_day?' · GIORNO SUCCESSIVO':''}</span><br><b>${esc(x.name)}</b> · ${x.bowls} Poké<br><span class="muted">${esc(x.address?.street||'')} ${esc(x.address?.number||'')}, ${esc(x.address?.zip||'')} ${esc(x.address?.city||'')}</span></div><span class="tag ${x.confirmed_at?'success':''}">${x.confirmed_at?'Giro impostato':'Da impostare'}</span>${routeWhatsApp(x)}</div>`).join('')||'<p class="muted">Non ci sono consegne attive nel giorno selezionato.</p>'}</div>${data.can_confirm&&data.plan.length&&!data.plan.some(x=>x.next_day)?'<button id="confirmDeliveryPlan" class="btn block">✓ Imposta giro e aggiorna orari</button>':''}`;
 const zoneGroups=new Map();for(const x of data.plan){const name=x.zone_name||'Zona non specificata';if(!zoneGroups.has(name))zoneGroups.set(name,[]);zoneGroups.get(name).push(x);}
 const zoneMapUrl=items=>{
  const addresses=items.slice(0,9).map(x=>[x.address?.street,x.address?.number,x.address?.zip,x.address?.city,'Italia'].filter(Boolean).join(' ')).filter(x=>x.trim().length>8);
  if(!addresses.length)return '';
  const origin=cfg.settings.restaurant_address||'Ilèa Resort, Via G. Garibaldi 212, 88837 Foresta, Italia';
  const args=new URLSearchParams({api:'1',origin,destination:addresses.at(-1),travelmode:'driving'});
  if(addresses.length>1)args.set('waypoints',addresses.slice(0,-1).join('|'));
  return 'https://www.google.com/maps/dir/?'+args.toString();
 };
 const loadSummary=`<section class="route-load"><h3>Raggruppamento operativo per zona</h3><p class="muted">Unisci le consegne della stessa zona in un giro, prima di decidere la partenza. L’ordine reale delle strade va verificato: questi non sono tempi di navigazione.</p>${[...zoneGroups.entries()].map(([zone,items])=>`<div class="route-load-zone"><div class="row between"><strong>${esc(zone)}</strong><span class="tag">${items.length} indirizzi · ${items.reduce((n,x)=>n+x.bowls,0)} Poké</span></div>${zoneMapUrl(items)?`<a class="btn small outline" href="${esc(zoneMapUrl(items))}" target="_blank" rel="noopener noreferrer">Apri giro su Google Maps ↗</a>`:''}${items.map(x=>`<div class="muted">${esc(x.estimated_time)} · ${esc(x.name)} · ${esc([x.address?.street,x.address?.number,x.address?.city].filter(Boolean).join(' '))}</div>`).join('')}</div>`).join('')}</section><div class="row"><button type="button" class="btn small outline" id="printDeliveryLoad">Stampa elenco consegne</button></div>`;
 host.insertAdjacentHTML('beforeend',loadSummary);
 $('#printDeliveryLoad')?.addEventListener('click',()=>{
   const printable=[...zoneGroups.entries()].map(([zone,items])=>`<h2>${esc(zone)} · ${items.length} consegne</h2>`+items.map(x=>`<p><strong>${esc(x.estimated_time)} · ${esc(x.name)} · ${x.bowls} Poké</strong><br>${esc([x.address?.street,x.address?.number,x.address?.zip,x.address?.city].filter(Boolean).join(' '))}${x.address?.instructions?'<br>'+esc(x.address.instructions):''}</p>`).join('')).join('');
   const win=window.open('','_blank');if(!win){flash('Abilita i popup per la stampa');return;}
   win.document.write('<!doctype html><html lang="it"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Elenco consegne</title><style>body{font:15px system-ui;max-width:700px;margin:auto;padding:18px}h2{border-bottom:1px solid #ccc}p{border-bottom:1px dashed #ddd;padding-bottom:12px}@media print{button{display:none}}</style></head><body><h1>Ilèa Resort · Consegne '+esc(data.date)+'</h1>'+printable+'<button onclick="print()">Stampa elenco</button></body></html>');win.document.close();
 });
 const b=$('#confirmDeliveryPlan');if(b)b.onclick=async()=>{
  const changed=data.plan.filter(x=>x.estimated_time!==x.requested_time).length;
  if(!confirm(`Impostare il giro di ${data.plan.length} consegne?\n\nGli orari di ${changed} ordini cambieranno anche nel gestionale e nella stampa cucina.\nDovrai informare i clienti interessati.\n\nProcedere?`))return;
  b.disabled=true;try{const r=await api('/api/admin/delivery-plan',{method:'POST',body:JSON.stringify({date:chosenDate,revision:data.revision})});flash(r.message);await fetchOrders();$('#previewPlan')?.click();}catch(e){flash(e.message);b.disabled=false;}
 };
 }catch(e){host.textContent=e.message;}};
 $('#deliverySettings').onsubmit=async e=>{e.preventDefault();try{await saveSettings({delivery_order_start:$('#deliveryStart').value,delivery_order_end:$('#deliveryEnd').value,delivery_enabled:$('#deliveryEnabled').checked});flash('Orari domicilio aggiornati');renderDeliveryAdmin();}catch(err){flash(err.message);}};$('#addDeliveryZone').onclick=()=>editDeliveryZone(null);document.querySelectorAll('[data-zone-edit]').forEach(b=>b.onclick=()=>editDeliveryZone(b.dataset.zoneEdit));document.querySelectorAll('[data-zone-toggle]').forEach(b=>b.onclick=async()=>{const zone=cfg.delivery_zones.find(x=>x.id===b.dataset.zoneToggle);try{const r=await api('/api/admin/delivery-zone',{method:'POST',body:JSON.stringify({...zone,active:!zone.active})});cfg.delivery_zones=r.zones;renderDeliveryAdmin();}catch(err){flash(err.message);}});}
function editDeliveryZone(id){const z=(cfg.delivery_zones||[]).find(x=>x.id===id);const dlg=document.createElement('dialog');dlg.className='ilea-dialog';dlg.innerHTML=`<div class="dialog-head"><h2>${z?'Modifica':'Nuova'} zona</h2><button type="button" class="btn small outline" id="zClose">Chiudi</button></div><form id="zForm"><div class="field"><label>Nome zona *</label><input name="name" maxlength="70" required value="${esc(z?.name||'')}" placeholder="Es. Mesoraca"></div><div class="field"><label>CAP serviti, separati da virgola (facoltativi)</label><input name="postal_codes" value="${esc(z?.postal_codes||'')}" placeholder="Es. 88837,88838"></div><div class="field"><label>Priorità zona nel giro (1 = prima zona)</label><input name="sort_order" type="number" min="0" max="999" value="${Number(z?.sort_order??(cfg.delivery_zones?.length||0)+1)}"></div><div class="field"><label>Contributo consegna</label><input type="text" value="2,00 € per Poké (tutte le zone)" readonly><input type="hidden" name="fee" value="0"></div><p class="muted">I CAP restringono l'area accettata, ma non sostituiscono la verifica dell’indirizzo reale.</p><p class="error" id="zError"></p><button class="btn block">Salva zona</button></form>`;document.body.append(dlg);dlg.showModal();dlg.querySelector('#zClose').onclick=()=>dlg.close();dlg.onclose=()=>dlg.remove();dlg.querySelector('#zForm').onsubmit=async e=>{e.preventDefault();const f=e.target;try{const r=await api('/api/admin/delivery-zone',{method:'POST',body:JSON.stringify({id,name:f.elements.name.value,postal_codes:f.elements.postal_codes.value,fee_cents:Math.round(Number(f.elements.fee.value)*100),sort_order:Number(f.elements.sort_order.value),active:z?Boolean(z.active):true})});cfg.delivery_zones=r.zones;dlg.close();renderDeliveryAdmin();flash('Zona salvata');}catch(err){dlg.querySelector('#zError').textContent=err.message;}};}
let orderSearch='',orderKind='all';
function editExistingOrder(id){const order=orders.find(x=>x.id===id);if(!order)return flash('Ordine non trovato');if(!['pending','accepted','preparing','ready'].includes(order.status))return flash('Questo ordine non è più modificabile');openManualOrder({name:order.customer_name,phone:order.phone,items:order.items},order);}
function renderOrders(){
 const counts=Object.fromEntries(['pending','accepted','preparing','ready','completed'].map(k=>[k,orders.filter(o=>o.status===k).length]));
 const totalPaid=orders.filter(o=>o.payment_status==='paid').reduce((a,o)=>a+o.total_cents,0);
 const statusRank=o=>o.status==='pending'?0:['accepted','preparing','ready'].includes(o.status)?1:o.status==='completed'?2:3;
 const key=o=>statusRank(o)+' '+(o.fulfillment_type==='delivery'?'1 '+(o.delivery_address?.zone_name||'Zona da verificare'):'0 Ritiro al ristorante');
 const ordered=[...orders].sort((a,b)=>statusRank(a)-statusRank(b)||a.date.localeCompare(b.date)||a.time.localeCompare(b.time)||key(a).localeCompare(key(b))||a.created_at.localeCompare(b.created_at));
 $('#view').innerHTML=`${cfg.settings.orders_enabled!=='true'?'<div class="notice">Ordini online disattivati. Puoi comunque inserire ordini manualmente.</div>':''}
 <div class="ops-top"><div><div class="eyebrow">PANORAMICA OPERATIVA</div><h2>Ordini e consegne</h2><p class="muted">Conferma le richieste, consegna i Poké e registra gli incassi.</p></div><button class="btn" id="manualOrder">＋ Nuovo ordine manuale</button></div>
 <div class="ops-live" id="opsLive" aria-live="polite"><div class="admin-card">Caricamento della situazione operativa…</div></div>
 <div class="row between ops-archive-heading" id="ordersArchiveAnchor"><h3>Archivio e gestione ordini</h3><span class="muted">Filtra tutti gli ordini, compresi quelli conclusi</span></div><div class="quick-filter-status ${quickView==='all'?'hidden':''}" id="quickFilterStatus">Filtro rapido: <strong>${esc(({pending:'Da confermare',active:'Ordini attivi',pickup:'Ritiri',delivery:'Domicilio',late:'In ritardo'})[quickView]||'Tutti')}</strong><button type="button" class="btn small light" id="clearQuickFilter">Mostra tutti</button></div>
 <div class="admin-card filters"><div class="field"><label>Giorno ritiro / consegna</label><input type="date" id="filterDate" value="${date==='all'?'':date}"></div><div class="field"><label>Stato</label><select id="filterStatus">${[['all','Tutti gli stati'],['pending','In attesa'],['accepted','Confermati'],['preparing','Confermato'],['ready','Pronti'],['completed','Consegnati'],['rejected','Annullati (storico)'],['cancelled','Annullati'],['no_show','Non ritirati']].map(x=>`<option value="${x[0]}" ${filter===x[0]?'selected':''}>${x[1]}</option>`).join('')}</select></div><button class="btn small light" id="allDates">Tutte le date</button><button class="btn small light" id="todayBtn">Oggi</button><span class="muted">${orderTotal} ordini · pagina ${orderPage} di ${orderPages}</span></div>
 <div class="admin-card ops-fast-search"><label for="ordersSearch">Cerca in tutto l’archivio</label><input id="ordersSearch" class="input" placeholder="Nome cliente, numero, codice ordine o località"><button id="ordersSearchSubmit" type="button" class="btn small outline">Cerca</button><div class="row"><button type="button" class="btn small light" data-orders-type="all">Tutti</button><button type="button" class="btn small light" data-orders-type="pickup">Ritiri</button><button type="button" class="btn small light" data-orders-type="delivery">Domicilio</button></div></div>
 <div class="order-grid">${ordered.length?ordered.map((o,i)=>{const qty=o.items.reduce((n,i)=>n+i.quantity,0),important=o.status==='pending',group=statusRank(o),previous=i?statusRank(ordered[i-1]):null;return `${group!==previous?`<div class="delivery-group-title">${['Da confermare','Ordini confermati','Ordini consegnati','Ordini conclusi / annullati'][group]} <small>· ordinati per data e ora</small></div>`:''}<article class="order-card ${important?'is-urgent':''}" data-order-type="${esc(o.fulfillment_type||'pickup')}" data-order-status="${esc(o.status)}" data-order-date="${esc(o.date)}" data-order-time="${esc(o.time)}" data-order-search="${esc([o.id,o.customer_name,o.phone,o.delivery_address?.zone_name||'',o.delivery_address?.city||''].join(' ').toLowerCase())}"><div class="order-head"><div><div class="eyebrow">${esc(o.id)} · ${esc(o.date)}</div><div class="pickup-big">${esc(o.time)} <span class="tag ${statusClass(o.status)}">${o.status==='no_show'&&o.fulfillment_type==='delivery'?'Non consegnato':statusLabel(o.status)}</span>${['accepted','preparing','ready','completed'].includes(o.status)?`<span class="customer-notice-badge ${o.customer_notified_at&&!o.needs_customer_notice?'is-notified':'needs-notice'}" title="${o.customer_notified_at&&!o.needs_customer_notice?'Invio confermato dall’operatore':'Cliente ancora da avvisare o nuove modifiche da comunicare'}">${o.customer_notified_at&&!o.needs_customer_notice?'✓ Avvisato':'! Da avvisare'}</span>`:''}</div><h3>${esc(o.customer_name)}</h3><div class="muted">${qty} Poké · ${eur(o.total_cents)} · ${esc(o.phone)}</div>${o.fulfillment_type==='delivery'?`<div class="order-destination">🛵 ${esc(deliveryAddressText(o))} <a target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent([o.delivery_address?.street,o.delivery_address?.number,o.delivery_address?.zip,o.delivery_address?.city].filter(Boolean).join(' '))}">Apri mappa ↗</a></div>${o.delivery_planned_time?`<div class="hint">🛵 Piano consegne: ${esc(o.delivery_planned_time)} · conferma l'orario al cliente</div>`:''}`:'<div class="muted">🏠 Ritiro al ristorante</div>'}</div><div class="order-pay">${o.payment_status==='paid'?'✓ Incassato':'Da incassare'}</div></div><details ${important?'open':''}><summary>Composizione, allergeni e note</summary><div class="order-detail"><div>${orderDetails(o)}</div><div><b>Note cliente</b><p>${esc(o.notes)||'Nessuna'}</p><b>Pagamento</b><p>${o.payment_status==='paid'?'Pagato':'Da incassare'}</p><b>Email</b><p>${esc(o.email_status)}</p></div></div></details><div class="actions">${o.status==='pending'?`<button class="btn small" data-status="accepted" data-id="${o.id}">✓ Accetta</button><button class="btn small danger" data-status="cancelled" data-id="${o.id}">Annulla</button>`:''}${['accepted','preparing','ready'].includes(o.status)?`<button class="btn small" data-status="completed" data-id="${o.id}">✓ Consegnato</button>`:''}${['accepted','preparing','ready','completed','no_show'].includes(o.status)?`<button class="btn small light" data-whatsapp="${o.id}">${o.status==='no_show'?'↗ Avvisa mancato ritiro':o.whatsapp_sent_at?'✓ WhatsApp aperto':'↗ WhatsApp'}</button>`:''}${['accepted','preparing','ready','completed'].includes(o.status)?`<button class="btn small outline" data-customer-notified="${o.id}">✓ Cliente avvisato</button>`:''}${o.status==='completed'&&o.payment_status==='unpaid'?`<button class="btn small" data-payment="${o.id}">€ Registra incasso</button>`:''}${['accepted','preparing','ready'].includes(o.status)?`<button class="btn small outline" data-status="cancelled" data-id="${o.id}">Annulla</button>${['accepted','preparing','ready'].includes(o.status)?`<button class="btn small outline" data-status="no_show" data-id="${o.id}">${o.fulfillment_type==='delivery'?'Non consegnato':'Non ritirato'}</button>`:''}`:''}${["pending","accepted","preparing","ready"].includes(o.status)?`<button class="btn small outline" data-reschedule="${o.id}">⏰ Cambia orario</button>`:""}${['pending','accepted','preparing','ready'].includes(o.status)?`<button class="btn small outline" data-edit-order="${o.id}">✎ Modifica ordine</button>`:''}${['accepted','preparing','ready','completed'].includes(o.status)?`<button class="btn small light" data-queue-print="${o.id}">＋ Accoda stampa</button>`:''}<button class="btn small outline" data-print="${o.id}">▤ Stampa</button><button class="btn small light" data-events="${o.id}">Cronologia</button></div></article>`;}).join(''):'<div class="admin-card"><p class="muted">Nessun ordine con i filtri selezionati.</p></div>'}</div>`;
 $('#filterDate').onchange=e=>{quickView='all';orderPage=1;date=e.target.value||'all';fetchOrders(false,true);};$('#filterStatus').onchange=e=>{quickView='all';orderPage=1;filter=e.target.value;fetchOrders(false,true);};$('#allDates').onclick=()=>{quickView='all';orderPage=1;date='all';fetchOrders(false,true);};$('#todayBtn').onclick=()=>{quickView='all';orderPage=1;date=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());fetchOrders(false,true);};
 let currentType=orderKind;const searchInput=$('#ordersSearch');if(searchInput)searchInput.value=orderSearch||serverOrderSearch;
 const runSearch=()=>{const term=(searchInput?.value||'').toLowerCase().trim();orderSearch=term;document.querySelectorAll('.order-card[data-order-type]').forEach(card=>{const status=card.dataset.orderStatus,active=['pending','accepted','preparing','ready'].includes(status);
 const now=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date());
 const overdue=active&&(card.dataset.orderDate+' '+card.dataset.orderTime)<now;
 const viewOk=quickView==='all'||(quickView==='pending'&&status==='pending')||(quickView==='active'&&active)||(quickView==='pickup'&&active&&card.dataset.orderType==='pickup')||(quickView==='delivery'&&active&&card.dataset.orderType==='delivery')||(quickView==='late'&&overdue);
 card.hidden=!viewOk||(currentType!=='all'&&card.dataset.orderType!==currentType)||!card.dataset.orderSearch.includes(term);});document.querySelectorAll('.delivery-group-title').forEach(h=>{let next=h.nextElementSibling,any=false;while(next&&!next.classList.contains('delivery-group-title')){if(next.classList.contains('order-card')&&!next.hidden)any=true;next=next.nextElementSibling;}h.hidden=!any;});};
 if(searchInput)searchInput.oninput=runSearch;
 $('#ordersSearchSubmit').onclick=()=>{serverOrderSearch=searchInput.value.trim();orderSearch=serverOrderSearch;orderPage=1;fetchOrders(false,true);};
 if(searchInput)searchInput.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('#ordersSearchSubmit').click();}};
 const pager=document.createElement('div');pager.className='order-pages';pager.innerHTML=`<button type="button" class="btn small outline" id="ordersPrev" ${orderPage===1?'disabled':''}>← Precedenti</button><span>Pagina ${orderPage} / ${orderPages} · ${orderTotal} ordini</span><button type="button" class="btn small outline" id="ordersNext" ${orderPage>=orderPages?'disabled':''}>Successivi →</button>`;
 $('#view').append(pager);
 $('#ordersPrev').onclick=()=>{if(orderPage>1){orderPage--;fetchOrders(false,true);}};
 $('#ordersNext').onclick=()=>{if(orderPage<orderPages){orderPage++;fetchOrders(false,true);}};
 $('#clearQuickFilter')?.addEventListener('click',()=>{quickView='all';renderOrders();});
 document.querySelectorAll('[data-orders-type]').forEach(b=>b.onclick=()=>{currentType=b.dataset.ordersType;orderKind=currentType;document.querySelectorAll('[data-orders-type]').forEach(x=>x.classList.toggle('selected',x===b));runSearch();});
 runSearch();loadOperationalDashboard();
 document.querySelectorAll('[data-status]').forEach(b=>b.onclick=()=>changeStatus(b.dataset.id,b.dataset.status));document.querySelectorAll('[data-whatsapp]').forEach(b=>b.onclick=()=>markWhatsapp(b.dataset.whatsapp));document.querySelectorAll('[data-customer-notified]').forEach(b=>b.onclick=()=>confirmCustomerNotified(b.dataset.customerNotified));document.querySelectorAll('[data-print]').forEach(b=>b.onclick=()=>printOrder(b.dataset.print));document.querySelectorAll('[data-queue-print]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await api('/api/admin/print-queue',{method:'POST',body:JSON.stringify({id:b.dataset.queuePrint})});flash('Comanda inserita nel Centro stampa.');}catch(e){flash(e.message);}finally{b.disabled=false;}});document.querySelectorAll('[data-events]').forEach(b=>b.onclick=()=>showOrderEvents(b.dataset.events));document.querySelectorAll('[data-payment]').forEach(b=>b.onclick=()=>markPayment(b.dataset.payment));document.querySelectorAll('[data-reschedule]').forEach(b=>b.onclick=()=>openReschedule(b.dataset.reschedule));document.querySelectorAll('[data-edit-order]').forEach(b=>b.onclick=()=>editExistingOrder(b.dataset.editOrder));$('#manualOrder').onclick=()=>openManualOrder();
}
async function loadOperationalDashboard(){
 const host=$('#opsLive');if(!host)return;
 try{
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const data=await api('/api/admin/operations?date='+today);
  if(!host.isConnected)return;
  const late=data.overdue,cap=data.capacity;
  let notices={};try{notices=await api('/api/admin/alerts');}catch(e){console.warn('Caricamento avvisi',e);}
  const alertLines=[];
  if(notices.pending_older_than_8_min)alertLines.push(`⏳ ${notices.pending_older_than_8_min} ordini in attesa di conferma da oltre 8 minuti`);
  if(notices.uncommunicated_changes)alertLines.push(`✉️ ${notices.uncommunicated_changes} ordini modificati: verificare e comunicare le variazioni al cliente`);
  if(data.overdue)alertLines.push(`⚠️ ${data.overdue} ordini oltre l’orario previsto`);
  if(data.slots.some(x=>x.bowls>=cap))alertLines.push('📊 Una o più fasce hanno raggiunto la capienza dei Poké');
  const cards=[['Da confermare',data.pending,'⏳','pending'],['Poké ancora da preparare',data.bowls,'🥣','active'],['Ritiri in sospeso',data.pickup.length,'🏠','pickup'],['Consegne da effettuare',data.delivery.length,'🛵','delivery'],['In ritardo',late,'⚠','late']];
  const renderAction=o=>`<div class="ops-next-item"><span class="ops-time">${esc(o.time)}</span><div><strong>${esc(o.customer_name)}</strong><small>${o.bowls} Poké · ${o.fulfillment_type==='delivery'?esc(o.delivery_address?.zone_name||'Domicilio'):'Ritiro'}${o.overdue?' · IN RITARDO':''}</small></div><span class="tag ${statusClass(o.status)}">${statusLabel(o.status)}</span></div>`;
  host.innerHTML=`${alertLines.length?`<div class="ops-alerts" role="status"><h3>⚠️ Avvisi operativi</h3>${alertLines.map(line=>`<p>${esc(line)}</p>`).join('')}</div>`:''}<div class="ops-alert-toolbar"><span class="muted">Gli avvisi sono aggiornati mentre il gestionale è aperto.</span><button type="button" class="btn small outline" id="enableDesktopAlerts">🔔 Attiva notifiche browser</button></div><div class="ops-main-kpis">${cards.map(([label,value,icon,view])=>`<button type="button" class="ops-live-card" data-quick-view="${view}" aria-label="Visualizza ${label.toLowerCase()}"><span>${icon} ${label}</span><strong>${value}</strong><small>Vedi ordini ↗</small></button>`).join('')}</div>
  <div class="ops-live-columns"><section class="admin-card"><div class="row between"><h3>Prossimi ritiri</h3><span class="tag">${data.pickup.length}</span></div>${data.pickup.length?data.pickup.slice(0,8).map(renderAction).join(''):'<p class="muted">Nessun ritiro aperto.</p>'}</section></div>
  <section class="admin-card"><div class="row between"><h3>Carico cucina di oggi</h3><small class="muted">Massimo ${cap} Poké per fascia</small></div><div class="ops-slot-list">${data.slots.length?data.slots.map(s=>`<div class="ops-slot"><strong>${esc(s.time)}</strong><div class="ops-slot-track"><i style="width:${Math.min(100,100*s.bowls/cap)}%;background:${s.bowls>=cap?'#c28a4d':'#648469'}"></i></div><span>${s.bowls}/${cap}</span></div>`).join(''):'<p class="muted">Nessun Poké prenotato oggi.</p>'}</div></section>`;
  host.querySelectorAll('[data-quick-view]').forEach(btn=>btn.onclick=async()=>{
    quickView=btn.dataset.quickView;
    orderPage=1;serverOrderSearch='';date='all';filter='all';orderKind='all';orderSearch='';
    await fetchOrders(false,true);
    document.querySelector('#ordersArchiveAnchor')?.scrollIntoView({behavior:'smooth',block:'start'});
  });
  const desktopBtn=$('#enableDesktopAlerts');
  if(desktopBtn){
    if(typeof Notification==='undefined'){desktopBtn.disabled=true;desktopBtn.textContent='Notifiche non supportate dal browser';}
    else if(Notification.permission==='granted'){desktopBtn.textContent='✓ Notifiche browser attive';}
    else if(Notification.permission==='denied'){desktopBtn.disabled=true;desktopBtn.textContent='Notifiche bloccate nelle impostazioni del browser';}
    else desktopBtn.onclick=async()=>{try{const permission=await Notification.requestPermission();desktopBtn.textContent=permission==='granted'?'✓ Notifiche browser attive':'Notifiche non attivate';if(permission==='granted')flash('Avvisi del browser attivi mentre il gestionale resta aperto.');}catch(e){flash('Notifiche non disponibili: '+e.message);}};
  }
 }catch(e){host.innerHTML='<div class="notice">Impossibile caricare la situazione operativa: '+esc(e.message)+'</div>';}
}
function openManualOrder(preset=null,editOrder=null){
 const cats=cfg.categories.filter(c=>c.active);
 if(!cats.length){flash('Non ci sono categorie disponibili.');return;}
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const newPicks=(includeSoy=true)=>Object.fromEntries(cats.map(c=>[c.id,c.id==='salse'&&c.included_count>0&&includeSoy&&c.ingredients.some(i=>i.id==='salsa-soia'&&i.available&&i.active)?{'salsa-soia':1}:{}]));
 let picks=newPicks(),page=0,cart=[],editing=-1,submitting=false,slotList=[],slotRequest=0;
 const modal=document.createElement('dialog');modal.className='ilea-dialog ilea-manual-dialog';
 modal.innerHTML=`<div class="dialog-head"><div><div class="eyebrow">${editOrder?'MODIFICA ORDINE '+esc(editOrder.id):'ORDINE TELEFONICO / AL BANCO'}</div><h2>${editOrder?'Modifica ordine':'Nuovo ordine'}</h2></div><button class="btn small outline" type="button" id="closeManual">Chiudi</button></div>
 <form id="manualForm" novalidate>
  <div class="manual-customer"><div class="field"><label>Modalità</label><select id="manualFulfillment"><option value="pickup">Ritiro al ristorante</option><option value="delivery">Consegna a domicilio</option></select></div><div id="manualDeliveryFields" class="delivery-fields hidden"><div class="field"><label>Zona *</label><select id="manualDeliveryZone"><option value="">Seleziona zona</option>${(cfg.delivery_zones||[]).filter(z=>z.active).map(z=>`<option value="${esc(z.id)}">${esc(z.name)} · 2,00 € per Poké</option>`).join('')}</select></div><div class="formgrid"><div class="field"><label>Via / piazza *</label><input id="manualStreet"></div><div class="field"><label>Numero civico *</label><input id="manualNumber"></div><div class="field"><label>CAP *</label><input id="manualZip" inputmode="numeric" maxlength="5"></div><div class="field"><label>Comune *</label><input id="manualCity"></div><div class="field"><label>Citofono</label><input id="manualBell"></div><div class="field"><label>Piano / scala</label><input id="manualFloor"></div></div><div class="field"><label>Indicazioni</label><textarea id="manualInstructions" maxlength="200"></textarea></div></div><div class="formgrid"><div class="field"><label for="manualName">Nome cliente</label><input id="manualName" name="name" maxlength="80" autocomplete="name" required placeholder="Nome e cognome"></div><div class="field"><label for="manualPhone">Numero WhatsApp</label>${phonePickerMarkup('manualPhone')}</div></div><div class="field"><label for="manualDate">Data ritiro</label><input id="manualDate" name="date" type="date" min="${today}" value="${today}" required></div><div class="field"><label for="manualTime">Orario di ritiro disponibile</label><select id="manualTime" name="time" required><option value="">Caricamento orari…</option></select><small id="manualSlotInfo" class="muted" aria-live="polite">Gli orari seguono il calendario del ristorante.</small></div></div>
  <div class="manual-build"><div class="manual-build-head"><div><div class="eyebrow">COMPONI I POKÉ</div><h3 id="manualBowlHeading">Poké 1 · Starter Bowl</h3><p class="muted">Seleziona la scheda dell’ingrediente e usa + e − per le quantità.</p></div><strong class="manual-price" id="manualPrice"></strong></div><div id="manualWizard"></div><div class="manual-step-actions"><button class="btn light" type="button" id="manualBack">Indietro</button><button class="btn" type="button" id="manualNext">Continua →</button><button class="btn" type="button" id="manualAddBowl" hidden>Aggiungi Poké all’ordine</button></div></div>
  <div class="manual-cart"><h3>Poké nell’ordine <span id="manualCartCount" class="tag">0</span></h3><p class="muted">Puoi aggiungere più Poké diversi nello stesso ordine oppure aumentare la quantità di quelli identici.</p><div id="manualCartList"></div><div class="manual-total" id="manualTotal"></div></div>
  <div class="manual-footer"><div class="field"><label for="manualNotes">Note cucina (intero ordine)</label><textarea id="manualNotes" name="notes" maxlength="400" rows="2" placeholder="Richieste particolari…"></textarea></div><p class="error" id="manualError" role="alert"></p><button class="btn block" type="submit" id="manualSubmit">${editOrder?'Salva modifiche ordine':'Conferma ordine manuale'}</button></div>
 </form>`;
 document.body.append(modal);modal.showModal();
 const unavailablePicks=[];
 if(preset){
  modal.querySelector('#manualName').value=preset.name||'';

  if(Array.isArray(preset.items))for(const it of preset.items){
   const selected=newPicks(false);for(const c of it.selections||[]){const category=cats.find(x=>x.id===c.id);if(!category)continue;for(const item of c.selected||[]){if(category.ingredients.some(i=>i.id===item.id&&i.available&&i.active))selected[c.id][item.id]=Number(item.quantity)||1;else unavailablePicks.push(item.name||item.id);}}
   const valid=cats.every(c=>{const n=Object.values(selected[c.id]).reduce((s,v)=>s+v,0);return c.selection_mode==='single'?n>=1:c.selection_mode==='multi'?true:true;});
   if(valid)cart.push({quantity:Math.max(1,Math.min(20,Number(it.quantity)||1)),picks:selected});
  }
 }

 const inside=selector=>modal.querySelector(selector);
 initPhonePicker(modal,'manualPhone',preset?.phone||'');
 if(unavailablePicks.length){
  const warn=document.createElement('p');warn.className='notice';
  warn.textContent='ATTENZIONE: alcuni ingredienti dell’ordine precedente non sono più disponibili: '+[...new Set(unavailablePicks)].join(', ')+'. Sono esclusi dalla composizione modificabile: controlla attentamente i Poké prima di salvare.';
  inside('#manualForm').prepend(warn);
 }
 if(editOrder){
  inside('#manualFulfillment').value=editOrder.fulfillment_type||'pickup';
  inside('#manualDate').min=editOrder.date<today?editOrder.date:today;
  inside('#manualDate').value=editOrder.date;
  inside('#manualNotes').value=editOrder.notes||'';
  const address=editOrder.delivery_address||{};
  inside('#manualDeliveryZone').value=editOrder.delivery_zone_id||'';
  for(const [field,key] of [['#manualStreet','street'],['#manualNumber','number'],['#manualZip','zip'],['#manualCity','city'],['#manualBell','bell'],['#manualFloor','floor'],['#manualInstructions','instructions']]){
    inside(field).value=address[key]||'';
  }
  inside('#manualDeliveryFields').classList.toggle('hidden',inside('#manualFulfillment').value!=='delivery');
  const alert=document.createElement('p');alert.className='notice';alert.textContent='I prezzi saranno ricalcolati. Se cambi ingredienti o orario, le variazioni compariranno nel WhatsApp di conferma. Gli ordini conclusi non si possono modificare.';
  inside('#manualForm').prepend(alert);
 }

 inside('#closeManual').onclick=()=>modal.close();modal.onclose=()=>modal.remove();inside('#manualFulfillment').onchange=()=>{inside('#manualDeliveryFields').classList.toggle('hidden',inside('#manualFulfillment').value!=='delivery');renderCart();};
 const count=c=>Object.values(picks[c.id]||{}).reduce((a,b)=>a+Number(b),0);
 function estimate(sel){let price=Number(cfg.settings.base_price_cents)||0;for(const c of cats){if(c.selection_mode==='sauce'){const n=Object.values(sel[c.id]||{}).reduce((x,v)=>x+Number(v),0);price+=Math.max(0,n-Math.min(Number(c.included_count),Number((sel[c.id]||{})['salsa-soia']||0)))*Number(c.extra_cents);continue;}const amount=Object.values(sel[c.id]||{}).reduce((x,n)=>x+Number(n),0);price+=Math.max(0,amount-Number(c.included_count||0))*Number(c.extra_cents||0);}return price;}
 function copyPicks(value){return Object.fromEntries(cats.map(c=>[c.id,{...(value[c.id]||{})}]));}
 function selectionPayload(value){return Object.fromEntries(cats.map(c=>[c.id,Object.entries(value[c.id]||{}).filter(([,n])=>Number(n)>0).map(([id,quantity])=>({id,quantity:Number(quantity)}))]));}
 function verifyCategory(c){const n=count(c);if(c.selection_mode==='single'&&n<1)return 'Seleziona almeno una base.';return '';}
 function clearError(){inside('#manualError').textContent='';}
 function renderCart(){
  inside('#manualCartCount').textContent=String(cart.reduce((n,b)=>n+b.quantity,0));
  inside('#manualCartList').innerHTML=cart.length?cart.map((entry,index)=>`<div class="manual-cart-item"><div class="manual-cart-head"><strong>Poké ${index+1}</strong><span>${eur(estimate(entry.picks)*entry.quantity)}</span></div><p class="muted">${cats.map(c=>{const selections=Object.entries(entry.picks[c.id]||{}).filter(([,n])=>Number(n)>0).map(([id,n])=>{const ingredient=c.ingredients.find(i=>i.id===id);return ingredient?esc(ingredient.name)+(n>1?(' ×'+n):''):'';}).filter(Boolean);return selections.length?`<b>${esc(c.name)}:</b> ${selections.join(', ')}`:'';}).filter(Boolean).join(' · ')}</p><div class="manual-cart-actions"><label>Quantità <input type="number" min="1" max="20" value="${entry.quantity}" data-cart-qty="${index}" aria-label="Quantità Poké ${index+1}"></label><button class="btn small light" type="button" data-cart-edit="${index}">Modifica</button><button class="btn small outline" type="button" data-cart-remove="${index}">Rimuovi</button></div></div>`).join(''):'<p class="manual-empty">Ancora nessun Poké. Componi il primo e premi “Aggiungi Poké all’ordine”.</p>';
  inside('#manualTotal').innerHTML=`<span>Totale indicativo · ${cart.reduce((n,b)=>n+b.quantity,0)} Poké${inside('#manualFulfillment').value==='delivery'?' · Consegna '+eur(cart.reduce((n,b)=>n+b.quantity,0)*200):''}</span><strong>${eur(cart.reduce((n,b)=>n+estimate(b.picks)*b.quantity,0)+(inside('#manualFulfillment').value==='delivery'?cart.reduce((n,b)=>n+b.quantity,0)*200:0))}</strong>`;
  inside('#manualCartList').querySelectorAll('[data-cart-qty]').forEach(el=>el.onchange=()=>{const i=Number(el.dataset.cartQty),v=Number(el.value);if(!Number.isInteger(v)||v<1||v>20){el.value=cart[i].quantity;return;}cart[i].quantity=v;renderCart();});
  inside('#manualCartList').querySelectorAll('[data-cart-edit]').forEach(el=>el.onclick=()=>{editing=Number(el.dataset.cartEdit);picks=copyPicks(cart[editing].picks);page=0;drawWizard();inside('#manualBuildAnchor')?.scrollIntoView({behavior:'smooth',block:'start'});inside('.manual-build').scrollIntoView({behavior:'smooth',block:'start'});});
  inside('#manualCartList').querySelectorAll('[data-cart-remove]').forEach(el=>el.onclick=()=>{const i=Number(el.dataset.cartRemove);cart.splice(i,1);if(editing===i){editing=-1;picks=newPicks();page=0;drawWizard();}else if(editing>i)editing--;renderCart();});
 }
 function drawWizard(){const c=cats[page];if(!c)return;
  inside('#manualBowlHeading').textContent=editing>=0?`Modifica Poké ${editing+1}`:`Poké ${cart.length+1} · Starter Bowl`;
  inside('#manualPrice').textContent=eur(estimate(picks));
  const included=c.selection_mode==='sauce'?`${c.included_count} porzioni di soia incluse · altre porzioni ${eur(c.extra_cents)}`:c.selection_mode==='single'?`Minimo 1 base · ${c.included_count} inclusa${c.extra_cents?' · Extra '+eur(c.extra_cents):''}`:`${c.included_count} inclusi${c.extra_cents?' · Extra '+eur(c.extra_cents):''}`;
  inside('#manualWizard').innerHTML=`<div class="manual-progress">${cats.map((v,i)=>`<button type="button" data-page="${i}" class="${page===i?'active':i<page?'done':''}" aria-label="Vai a ${esc(v.name)}">${i<page?'✓':i+1}</button>`).join('')}</div><div class="manual-cat-head"><div><h4>${esc(c.name)}</h4><span class="muted">${esc(included)}</span></div><span class="tag">${count(c)}${c.selection_mode==='sauce'?' selezionate':c.selection_mode==='single'?' selezionate (min. 1)':' / '+c.included_count}</span></div><div class="manual-cards">${c.ingredients.filter(i=>i.active&&i.available).map(i=>{const n=picks[c.id][i.id]||0,has=cfg.ingredient_image_ids?.includes(i.id),url=has?'/api/public/ingredient-image?id='+encodeURIComponent(i.id):'/ingredients/'+encodeURIComponent(i.id)+'.webp';return `<div class="manual-option ${n?'active':''}" role="button" tabindex="0" data-choose="${esc(i.id)}" aria-pressed="${n?'true':'false'}"><span class="manual-check">${n?'✓':''}</span><span class="ingredient-thumb"><img src="${url}" alt="" loading="lazy" onerror="this.onerror=null;this.src='/ingredients/default.webp'"></span><span class="manual-option-name">${esc(i.name)}${i.allergens?.length?`<small>Allergeni: ${esc(i.allergens.join(', '))}</small>`:''}</span>${c.selection_mode==='single'?`<span class="manual-choose">${n?'Scelto':'Scegli'}</span>`:`<span class="manual-qty"><button type="button" class="qtybtn" data-delta="-1" data-id="${esc(i.id)}" ${!n?'disabled':''}>−</button><b>${n}</b><button type="button" class="qtybtn" data-delta="1" data-id="${esc(i.id)}">+</button></span>`}</div>`;}).join('')}</div>${c.selection_mode==='sauce'?'<p class="muted">Ogni + aggiunge una porzione. Il prezzo segue le regole indicate sopra.</p>':''}`;
  inside('#manualBack').disabled=page===0;inside('#manualNext').hidden=page===cats.length-1;inside('#manualAddBowl').hidden=page!==cats.length-1;
  inside('#manualAddBowl').textContent=editing>=0?'Salva modifiche Poké':'Aggiungi Poké all’ordine';
  inside('#manualWizard').querySelectorAll('[data-page]').forEach(el=>el.onclick=()=>{page=Number(el.dataset.page);drawWizard();});
  const change=(id,delta)=>{const n=picks[c.id][id]||0;if(c.selection_mode==='single')picks[c.id]={...picks[c.id],[id]:n?0:1};else{const max=c.selection_mode==='sauce'?Math.max(1,Number(cfg.settings.sauce_max_quantity)||2):10;picks[c.id][id]=Math.max(0,Math.min(max,n+delta));}clearError();drawWizard();};
  inside('#manualWizard').querySelectorAll('[data-choose]').forEach(el=>{el.onclick=e=>{if(e.target.closest('[data-delta]'))return;change(el.dataset.choose,el.classList.contains('active')?-1:1);};el.onkeydown=e=>{if((e.key==='Enter'||e.key===' ')&&!e.target.closest('button')){e.preventDefault();change(el.dataset.choose,el.classList.contains('active')?-1:1);}};});
  inside('#manualWizard').querySelectorAll('[data-delta]').forEach(el=>el.onclick=e=>{e.stopPropagation();change(el.dataset.id,Number(el.dataset.delta));});
 }
 function addCurrent(){const bad=cats.map(verifyCategory).find(Boolean);if(bad){inside('#manualError').textContent=bad;page=cats.findIndex(c=>verifyCategory(c));drawWizard();return false;}
  const entry={quantity:editing>=0?cart[editing].quantity:1,picks:copyPicks(picks)};
  if(editing>=0)cart[editing]=entry;else cart.push(entry);
  editing=-1;picks=newPicks();page=0;clearError();renderCart();drawWizard();return true;
 }
 inside('#manualBack').onclick=()=>{page=Math.max(0,page-1);drawWizard();};
 inside('#manualNext').onclick=()=>{const error=verifyCategory(cats[page]);if(error){inside('#manualError').textContent=error;return;}page=Math.min(cats.length-1,page+1);clearError();drawWizard();};
 inside('#manualAddBowl').onclick=()=>{if(addCurrent()){inside('.manual-cart').scrollIntoView({behavior:'smooth',block:'center'});}};
 inside('#manualPhone').addEventListener('input',e=>{e.target.value=e.target.value.replace(/[^\d+\s().-]/g,'').slice(0,20);});
 async function refreshManualSlots(){const value=inside('#manualDate').value,select=inside('#manualTime'),old=select.value,request=++slotRequest;select.disabled=true;select.innerHTML='<option value="">Caricamento orari…</option>';inside('#manualSlotInfo').textContent='Verifica delle fasce disponibili…';
  try{const r=await api('/api/admin/manual-slots?date='+encodeURIComponent(value)+(editOrder?'&order_id='+encodeURIComponent(editOrder.id):''));if(request!==slotRequest)return;slotList=r.slots||[];select.innerHTML='<option value="">Seleziona un orario</option>'+slotList.map(x=>`<option value="${esc(x.time)}">${esc(x.time)} · ${x.remaining} disponibilità</option>`).join('');
   if(editOrder&&value===editOrder.date&&!slotList.some(x=>x.time===editOrder.time)){
     select.insertAdjacentHTML('beforeend',`<option value="${esc(editOrder.time)}">${esc(editOrder.time)} · orario già assegnato a questo ordine</option>`);
   }
   const preferred=old||(editOrder&&value===editOrder.date?editOrder.time:'');
   if([...select.options].some(x=>x.value===preferred))select.value=preferred;
   select.disabled=select.options.length<=1;
   inside('#manualSlotInfo').textContent=!slotList.length?'Nessun altro orario disponibile: scegli un altro giorno o verifica il calendario.':'Sono mostrati gli orari disponibili e, quando applicabile, quello già assegnato.';
  }catch(e){if(request!==slotRequest)return;slotList=[];select.innerHTML='<option value="">Orari non disponibili</option>';select.disabled=true;inside('#manualSlotInfo').textContent='Errore nel caricamento: '+e.message;}}
 inside('#manualDate').onchange=refreshManualSlots;
 inside('#manualForm').onsubmit=async e=>{e.preventDefault();if(submitting)return;
  if(editing>=0){inside('#manualError').textContent='Salva prima le modifiche del Poké che stai modificando.';return;}
  if(!cart.length){inside('#manualError').textContent='Aggiungi almeno un Poké all’ordine.';return;}
  if(!e.currentTarget.reportValidity())return;
  let phone;try{phone=getPhonePickerValue(modal,'manualPhone');}catch(error){inside('#manualError').textContent=error.message;return;}
  const chosen=inside('#manualTime').value;if(!slotList.some(x=>x.time===chosen)&&!(editOrder&&inside('#manualDate').value===editOrder.date&&chosen===editOrder.time)){inside('#manualError').textContent='Scegli un orario disponibile.';return;}
  const items=cart.map(b=>({quantity:b.quantity,selections:selectionPayload(b.picks)}));const manualType=inside('#manualFulfillment').value;const manualAddr=manualType==='delivery'?{street:inside('#manualStreet').value,number:inside('#manualNumber').value,zip:inside('#manualZip').value,city:inside('#manualCity').value,bell:inside('#manualBell').value,floor:inside('#manualFloor').value,instructions:inside('#manualInstructions').value}:null;
  if(items.length>12||items.reduce((n,i)=>n+i.quantity,0)>30){inside('#manualError').textContent='Massimo 12 composizioni e 30 Poké per ordine.';return;}
  const button=inside('#manualSubmit');submitting=true;button.disabled=true;clearError();
  try{const payload={name:inside('#manualName').value.trim(),phone,date:inside('#manualDate').value,time:chosen,notes:inside('#manualNotes').value,items,fulfillment_type:manualType,delivery_zone_id:manualType==='delivery'?inside('#manualDeliveryZone').value:null,delivery_address:manualAddr};
   if(editOrder){payload.id=editOrder.id;payload.revision=editOrder.updated_at;}
   const result=await api(editOrder?'/api/admin/order-edit':'/api/admin/manual-order',{method:'POST',body:JSON.stringify(payload)});
   modal.close();
   if(editOrder){flash(result.unchanged?'Nessuna variazione da salvare':`Ordine modificato: ${result.changes?.length||0} variazioni registrate. Avvisa il cliente su WhatsApp.`);}
   else flash(`Ordine ${result.id} creato · ${eur(result.total_cents)}`+(result.recovery_ready===false?' · ATTENZIONE: codice cliente non generato, verifica la scheda Clienti.':''));
   date='all';filter='all';await fetchOrders();}
  catch(err){inside('#manualError').textContent=err.message;await refreshManualSlots();}finally{submitting=false;button.disabled=false;}
 };
 drawWizard();renderCart();refreshManualSlots();
}
async function changeStatus(id,status){if(['rejected','cancelled','no_show'].includes(status)&&!confirm(`Confermi ${status==='no_show'?'il mancato ritiro':status==='rejected'?'il rifiuto':'l’annullamento'} dell’ordine ${id}?`))return;try{const result=await api('/api/admin/order-status',{method:'POST',body:JSON.stringify({id,status})});flash(result.print_queue_warning|| (status==='accepted'&&result.print_queued?'Ordine accettato e comanda aggiunta al Centro stampa.':'Ordine aggiornato'));await fetchOrders(false,true);}catch(e){flash(e.message);}}
async function markPayment(id){if(!confirm('Confermi di aver incassato il pagamento al ritiro?'))return;try{await api('/api/admin/order-payment',{method:'POST',body:JSON.stringify({id})});flash('Pagamento registrato');await fetchOrders();}catch(e){flash(e.message);}}
async function confirmCustomerNotified(id){
 if(!confirm('Confermi di aver effettivamente inviato il messaggio WhatsApp al cliente?'))return;
 try{const result=await api('/api/admin/order-communication-confirm',{method:'POST',body:JSON.stringify({id})});const order=orders.find(o=>o.id===id);if(order){order.customer_notified_at=result.notified_at;order.needs_customer_notice=false;}renderOrders();flash('✓ Cliente avvisato: stato aggiornato sulla scheda.');await fetchOrders(false,true);}catch(e){flash(e.message);}
}
async function markWhatsapp(id){
 const o=orders.find(x=>x.id===id);if(!o)return;
 const popup=window.open('about:blank','_blank');if(!popup){flash('Consenti i popup per aprire WhatsApp');return;}popup.opener=null;
 let code='',changeLines=[];
 try{
  if(o.status!=='no_show'){
   const recovery=await api('/api/admin/customer-recovery',{method:'POST',body:JSON.stringify({phone:o.phone,action:'get'})});
   if(!recovery?.code)throw Error('Il server non ha restituito il codice personale. Controlla la scheda cliente.');
   code=recovery.code;
   const notice=await api('/api/admin/order-changes?id='+encodeURIComponent(id));changeLines=notice.changes||[];
  }
  popup.location.replace(whatsappUrl(o,code,changeLines));
 }catch(e){
  popup.close();flash('WhatsApp non preparato: '+e.message);
  return;
 }
 // La registrazione di apertura non deve impedire di comunicare con il cliente.
 // L'API traccia solo l'apertura: non certifica l'invio effettivo del messaggio.
 try{
  await api('/api/admin/order-whatsapp',{method:'POST',body:JSON.stringify({id})});
  o.whatsapp_sent_at=new Date().toISOString();
  renderOrders();
  flash('WhatsApp preparato: premi INVIA e poi conferma Cliente avvisato nel gestionale.');
 }catch(e){
  flash('WhatsApp aperto: il tracciamento non è riuscito ('+e.message+'). Il messaggio va inviato manualmente.');
 }
}
async function printOrder(id,jobId=null){
 let o=orders.find(x=>x.id===id);
 const w=window.open('','_blank');if(!w){flash('Abilita i popup per stampare');return;}
 if(jobId){try{o=(await api('/api/admin/print-snapshot?job_id='+jobId)).order;}catch(e){w.close();flash('Stampa non consentita: '+e.message);return;}}
 else if(!o){try{o=(await api('/api/admin/order-detail?id='+encodeURIComponent(id))).order;}catch(e){w.close();flash('Impossibile caricare comanda: '+e.message);return;}}


 // Una pagina fisica per OGNI porzione, anche quando la riga dell'ordine ha quantità > 1.
 const bowls=[];
 for(const [index,it] of (o.items||[]).entries()){
  const qty=Math.max(1,Math.min(100,Number(it.quantity)||1));
  for(let n=0;n<qty;n++)bowls.push({it,recipe:index+1,unit:n+1,quantity:qty});
 }
 if(!bowls.length){w.close();flash('Nessuna Poké presente nella comanda');return;}
 const delivery=o.fulfillment_type==='delivery';
 const label=delivery?'CONSEGNA A DOMICILIO':'RITIRO AL RISTORANTE';
 const when=esc(o.date)+' · '+esc(o.time);
 const total=eur(Number(o.total_cents)||0);
 const notes=esc(o.notes||'Nessuna');
 const address=delivery?esc(deliveryAddressText(o)):'';
 const pages=bowls.map(({it,recipe,unit,quantity},i)=>{
  const ingredients=(it.selections||[]).filter(cat=>(cat.selected||[]).length).map(cat=>
   '<div class="ingredient-line"><strong>'+esc(cat.category).toUpperCase()+':</strong> '+
   cat.selected.map(x=>esc(x.name)+(x.quantity>1?' ×'+x.quantity:'')).join(', ')+'</div>'
  ).join('');
  return '<article class="ticket-sheet">'+
   '<header><h1>ILÈA RESORT · CUCINA</h1><p class="order-code">COMANDA '+esc(o.id)+'</p>'+
   '<div class="order-fulfillment '+(delivery?'is-delivery':'is-pickup')+'">'+label+'</div>'+
   '<p class="order-time">'+when+'</p>'+
   '<p><strong>Cliente:</strong> '+esc(o.customer_name)+'</p>'+
   (delivery?'<p><strong>Telefono:</strong> '+esc(o.phone||'Non disponibile')+'</p>'+
   '<p><strong>Indirizzo di consegna:</strong> '+(address||'Non disponibile')+'</p>':'')+'</header>'+
   '<section class="single-bowl"><h2>1 × STARTER BOWL '+recipe+'</h2>'+
   (quantity>1?'<p class="portion">Porzione '+unit+' di '+quantity+' della stessa ricetta</p>':'')+
   ingredients+'<div class="bowl-unit-price"><span>PREZZO SINGOLO POKÉ</span><strong>'+(it.unit_cents!=null&&Number.isSafeInteger(Number(it.unit_cents))&&Number(it.unit_cents)>=0?eur(Number(it.unit_cents)):'Non disponibile')+'</strong></div></section>'+
   '<footer><div class="kitchen-notes"><strong>NOTE CUCINA</strong><p>'+notes+'</p></div>'+
   '<p class="order-total">TOTALE INTERO ORDINE: '+total+'</p>'+
   '<p class="ticket-count">Poké '+(i+1)+' di '+bowls.length+' · 1 foglio per Poké</p></footer>'+
   '</article>';
 }).join('');
 const html='<!doctype html><html lang="it"><head><meta charset="UTF-8">'+
 '<meta name="viewport" content="width=device-width, initial-scale=1">'+
 '<title>Comande '+esc(o.id)+' · '+bowls.length+' Poké</title><style>'+
 '*{box-sizing:border-box}html,body{margin:0;width:100%;font-family:Arial,Helvetica,sans-serif;color:#111;background:#eaece8}'+
 '.ticket-sheet{width:148mm;min-height:210mm;margin:16px auto;padding:10mm 9mm;background:#fff;box-shadow:0 6px 24px #172a201a;display:flex;flex-direction:column;overflow-wrap:anywhere}'+
 'h1{font-size:21px;line-height:1.15;margin:0 0 8px}p{font-size:15px;line-height:1.4;margin:5px 0}.ticket-sheet header p{font-size:16px;line-height:1.35}.order-code,.order-time{font-weight:750}.order-fulfillment{font-size:22px;font-weight:800;line-height:1.15;text-align:center;border:2px solid #111;padding:5px 6px;margin:6px 0;color:#111;background:#fff}.order-fulfillment.is-delivery{border:3px solid #111;background:#111;color:#fff}'+
 '.single-bowl{border-top:1px dashed #888;border-bottom:1px dashed #888;margin:13px 0;padding:13px 0}'+
 'h2{font-size:21px;line-height:1.2;margin:0 0 12px}.ingredient-line{font-size:24px;line-height:1.35;margin:10px 0;font-weight:400}.ingredient-line strong{font-weight:800}'+
 '.bowl-unit-price{display:flex;justify-content:space-between;align-items:center;gap:8px;border-top:1px solid #bbb;padding-top:7px;margin-top:8px;font-size:15px;font-weight:700}.bowl-unit-price strong{font-size:19px;white-space:nowrap}'+
 '.portion{font-size:13px;color:#444;margin:-5px 0 10px}.ticket-sheet footer{margin-top:auto;padding-top:12px}'+
 '.kitchen-notes{border-bottom:1px dashed #aaa;padding-bottom:7px}.kitchen-notes strong{font-size:15px}'+
 '.order-total{font-weight:800;font-size:17px;margin-top:12px}.ticket-count{font-size:12px;color:#555;margin-top:9px}'+
 '.print-toolbar{position:sticky;bottom:0;padding:14px;background:#fff;box-shadow:0 -4px 20px #0001;text-align:center}'+
 '.print-btn{display:inline-block;width:min(420px,100%);padding:14px;border:0;border-radius:10px;background:#254330;color:#fff;font-size:16px;font-weight:700;cursor:pointer}'+
 '@media(max-width:600px){.ticket-sheet{width:100%;min-height:0;margin:8px auto;padding:20px;box-shadow:none}.ingredient-line{font-size:21px}}'+
 '@page{size:A5 portrait;margin:0}'+
 '@media print{html,body{width:148mm;margin:0;padding:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}'+
 '.ticket-sheet{width:148mm;height:210mm;min-height:210mm;max-height:210mm;overflow:hidden;padding:10mm 9mm;margin:0;box-shadow:none;border:0;break-inside:avoid;page-break-inside:avoid;break-after:page;page-break-after:always}'+
 '.ticket-sheet:last-of-type{break-after:auto;page-break-after:auto}.print-toolbar{display:none!important}'+
 'h1{font-size:19px}h2{font-size:24px}p{font-size:13px}.ingredient-line{font-size:24px;margin:9px 0;line-height:1.3}'+
 '.bowl-unit-price{font-size:14px}.bowl-unit-price strong{font-size:18px}.order-total{font-size:15px}.ticket-count{font-size:11px}}'+
 '</style></head><body>'+pages+
 '<div class="print-toolbar"><button class="print-btn" onclick="window.print()">Stampa '+bowls.length+' comande A5</button></div>'+
 '</body></html>';
 w.document.open();w.document.write(html);w.document.close();
}

function ingredientPhotoSrc(i){return (cfg.ingredient_image_ids||[]).includes(i.id)?'/api/public/ingredient-image?id='+encodeURIComponent(i.id):'/ingredients/'+encodeURIComponent(i.id)+'.webp';}
function ingredientPicture(i){const local='/ingredients/default.webp';return `<img class="ingredient-admin-thumb" src="${ingredientPhotoSrc(i)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${local}'">`;}
function showIngredientEditor(existing=null,selectedCategory=''){
 const edit=Boolean(existing),i=existing||{id:'',name:'',category_id:selectedCategory,available:1,active:1,allergens:[]};
 const dlg=document.createElement('dialog');dlg.className='ilea-dialog ingredient-editor';
 dlg.innerHTML=`<div class="dialog-head"><div><span class="eyebrow">GESTIONE MENÙ</span><h2>${edit?'Modifica ingrediente':'Nuovo ingrediente'}</h2></div><button type="button" class="btn small outline" id="closeEditor">✕</button></div>
 <form id="ingredientEditForm"><div class="ingredient-editor-preview">${edit?ingredientPicture(i):'<div class="ingredient-new-icon">＋</div>'}<span class="muted">${edit?'La fotografia si può sostituire o ripristinare dalla scheda ingrediente.':'Dopo il salvataggio puoi caricare una fotografia personalizzata.'}</span></div>
 <div class="field"><label for="editName">Nome ingrediente *</label><input id="editName" maxlength="100" value="${esc(i.name)}" required placeholder="Es. Salsa yogurt"></div>
 <div class="field"><label for="editCategory">Categoria *</label><select id="editCategory" required>${cfg.categories.map(c=>`<option value="${esc(c.id)}" ${c.id===i.category_id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></div>
 <div class="field"><label for="editAllergens">Allergeni</label><input id="editAllergens" value="${esc((i.allergens||[]).join(', '))}" placeholder="Es. Pesce, Crostacei"><small class="muted">Separali con una virgola. Verifica i dati con il ristorante.</small></div>
 <label class="ingredient-toggle"><input id="editAvailable" type="checkbox" ${i.available?'checked':''}> Disponibile ai clienti</label>
 <label class="ingredient-toggle"><input id="editActive" type="checkbox" ${i.active?'checked':''}> Visibile nel menù</label>
 <p class="error" id="ingredientEditError" role="alert"></p><div class="ingredient-editor-actions"><button type="button" class="btn outline" id="cancelEditor">Annulla</button><button class="btn" id="saveIngredient" type="submit">${edit?'Salva modifiche':'Aggiungi ingrediente'}</button></div></form>`;
 document.body.append(dlg);dlg.showModal();dlg.onclose=()=>dlg.remove();dlg.querySelector('#closeEditor').onclick=()=>dlg.close();dlg.querySelector('#cancelEditor').onclick=()=>dlg.close();
 dlg.querySelector('form').onsubmit=async ev=>{ev.preventDefault();const b=dlg.querySelector('#saveIngredient'),error=dlg.querySelector('#ingredientEditError');b.disabled=true;error.textContent='';
  const name=dlg.querySelector('#editName').value.trim(),category_id=dlg.querySelector('#editCategory').value,allergens=dlg.querySelector('#editAllergens').value.split(',').map(x=>x.trim()).filter(Boolean),available=dlg.querySelector('#editAvailable').checked,active=dlg.querySelector('#editActive').checked;
  try{
   if(edit)await api('/api/admin/ingredient',{method:'POST',body:JSON.stringify({id:i.id,name,category_id,available,active,allergens})});
   else await api('/api/admin/ingredient-create',{method:'POST',body:JSON.stringify({name,category_id,available,active,allergens})});
   await loadBootstrap();dlg.close();renderIngredients();flash(edit?'Ingrediente aggiornato correttamente':'Ingrediente aggiunto e disponibile nel menù');
  }catch(e){error.textContent=e.message;b.disabled=false;}
 };
}
function renderIngredients(){
 const all=cfg.categories.flatMap(c=>c.ingredients.map(i=>({...i,category:c.name,category_id:c.id})));
 $('#view').innerHTML=`<div class="ops-top"><div><div class="eyebrow">MENÙ E DISPONIBILITÀ</div><h2>Ingredienti</h2><p class="muted">Gestisci ingredienti, allergeni, foto, disponibilità e ordine di visualizzazione anche nella homepage.</p></div><button class="btn" id="ingredientCreateTop">＋ Nuovo ingrediente</button></div><div class="admin-card filters"><div class="field grow"><label>Cerca ingrediente</label><input id="ingredientSearch" placeholder="Cerca per nome…"></div><div class="field"><label>Disponibilità</label><select id="ingredientFilter"><option value="all">Tutti</option><option value="yes">Disponibili</option><option value="no">Esauriti</option></select></div><span class="muted" id="ingredientCount"></span></div><div id="ingredientResults"></div>`;
 $('#ingredientCreateTop').onclick=()=>showIngredientEditor();
 const paint=()=>{
  const term=$('#ingredientSearch').value.trim().toLowerCase(),type=$('#ingredientFilter').value;let count=0;
  $('#ingredientResults').innerHTML=cfg.categories.map(c=>{
   const items=c.ingredients.filter(i=>i.name.toLowerCase().includes(term)&&(type==='all'||(type==='yes'?Boolean(i.available):!i.available)));count+=items.length;
   return `<section class="admin-card"><div class="row between"><h3>${esc(c.name)} <small class="muted">${items.length}</small></h3><span class="tag">${c.ingredients.filter(i=>i.available).length} disponibili</span></div><div class="ingredients">${items.map(i=>`<div class="ingredient ${!i.available?'muted-ingredient':''}"><div class="ingredient-identity">${ingredientPicture(i)}<div><strong>${esc(i.name)}</strong><div class="ingredient-status ${i.available?'is-available':'is-unavailable'}">${i.available?'Disponibile':'Esaurito'}${i.active?'':' · Nascosto'}</div></div></div><div class="ingredient-actions"><label class="switch"><input type="checkbox" data-available="${esc(i.id)}" ${i.available?'checked':''}> Disponibile</label><button class="btn small outline" data-edit="${esc(i.id)}">Modifica</button><button type="button" class="btn small light" data-move-ingredient="${esc(i.id)}" aria-label="Sposta ${esc(i.name)} prima o dopo un altro ingrediente">↕ Sposta</button><label class="btn small light ingredient-upload-btn">Foto<input type="file" data-ingredient-file="${esc(i.id)}" accept="image/png,image/jpeg,image/webp" hidden></label><button class="btn small outline" data-remove-ingredient-file="${esc(i.id)}" title="Ripristina foto predefinita">Ripristina foto</button></div></div>`).join('')}</div><button class="btn small light add-to-category" data-create-category="${esc(c.id)}">＋ Aggiungi in ${esc(c.name)}</button></section>`;
  }).join('');$('#ingredientCount').textContent=count+' ingredienti';
  document.querySelectorAll('[data-create-category]').forEach(b=>b.onclick=()=>showIngredientEditor(null,b.dataset.createCategory));
  document.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>{const i=all.find(x=>x.id===b.dataset.edit);if(i)showIngredientEditor(i)});
  document.querySelectorAll('[data-move-ingredient]').forEach(btn=>btn.onclick=()=>{
    const source=all.find(i=>i.id===btn.dataset.moveIngredient);
    const category=cfg.categories.find(c=>c.id===source?.category_id);
    if(!source||!category)return;
    const targets=category.ingredients.filter(i=>i.id!==source.id);
    if(!targets.length){flash('Aggiungi almeno un altro ingrediente alla categoria per poterlo spostare.');return;}
    const dlg=document.createElement('dialog');dlg.className='ilea-dialog ingredient-move-dialog';
    dlg.innerHTML=`<div class="dialog-head"><div><div class="eyebrow">ORDINE INGREDIENTI</div><h2>Sposta ${esc(source.name)}</h2></div><button type="button" class="btn small light" data-cancel-move>✕</button></div>
     <p class="muted">Scegli un ingrediente della stessa categoria. Il nuovo ordine comparirà anche nel configuratore del sito.</p>
     <div class="field"><label for="ingredientMoveTarget">Posiziona rispetto a</label><select id="ingredientMoveTarget">${targets.map(i=>`<option value="${esc(i.id)}">${esc(i.name)}</option>`).join('')}</select></div>
     <div class="ingredient-move-actions"><button type="button" class="btn outline" data-move-position="before">↑ Prima di</button><button type="button" class="btn" data-move-position="after">↓ Dopo</button></div>
     <p class="muted" id="moveIngredientFeedback" role="status"></p>`;
    document.body.appendChild(dlg);
    dlg.querySelector('[data-cancel-move]').onclick=()=>dlg.close();
    dlg.addEventListener('close',()=>dlg.remove(),{once:true});
    dlg.querySelectorAll('[data-move-position]').forEach(button=>button.onclick=async()=>{
      const feedback=dlg.querySelector('#moveIngredientFeedback'),position=button.dataset.movePosition,target_id=dlg.querySelector('#ingredientMoveTarget').value;
      dlg.querySelectorAll('button').forEach(x=>x.disabled=true);
      feedback.textContent='Salvataggio nuovo ordine…';
      try{
        await api('/api/admin/ingredient-reorder',{method:'POST',body:JSON.stringify({id:source.id,target_id,position})});
        const term=$('#ingredientSearch')?.value||'',availability=$('#ingredientFilter')?.value||'all';
        await loadBootstrap();
        dlg.close();renderIngredients();
        $('#ingredientSearch').value=term;$('#ingredientFilter').value=availability;
        $('#ingredientSearch').dispatchEvent(new Event('input'));
        flash('Ordine aggiornato: la modifica è visibile anche sul sito.');
      }catch(e){dlg.querySelectorAll('button').forEach(x=>x.disabled=false);feedback.textContent=e.message;}
    });
    dlg.showModal();
  });
  document.querySelectorAll('[data-available]').forEach(input=>input.onchange=async()=>{input.disabled=true;try{await api('/api/admin/ingredient',{method:'POST',body:JSON.stringify({id:input.dataset.available,available:input.checked})});await loadBootstrap();renderIngredients();flash('Disponibilità aggiornata');}catch(e){input.checked=!input.checked;input.disabled=false;flash(e.message);}});
  document.querySelectorAll('[data-ingredient-file]').forEach(input=>input.onchange=async()=>{const file=input.files?.[0];if(!file)return;try{const encoded=await optimizeImage(file,'ingredient');await api('/api/admin/ingredient-image',{method:'POST',body:JSON.stringify({id:input.dataset.ingredientFile,...encoded})});await loadBootstrap();renderIngredients();flash('Foto salvata');}catch(e){flash(e.message);}});
  document.querySelectorAll('[data-remove-ingredient-file]').forEach(btn=>btn.onclick=async()=>{try{await api('/api/admin/ingredient-image',{method:'DELETE',body:JSON.stringify({id:btn.dataset.removeIngredientFile})});await loadBootstrap();renderIngredients();flash('Foto originale ripristinata');}catch(e){flash(e.message);}});
 };
 $('#ingredientSearch').oninput=paint;$('#ingredientFilter').onchange=paint;paint();
}
function renderMenu(){$('#view').innerHTML=`<div class="admin-card">${heading('Prezzo Starter Bowl','Prezzo in euro. Le modifiche valgono per i nuovi ordini, non per quelli già ricevuti.')}<form id="baseForm" class="row tableflex"><div class="field"><label>Prezzo base (€)</label><input type="number" min="0" max="1000" step="0.01" id="basePrice" value="${Number(cfg.settings.base_price_cents)/100}" required></div><button class="btn small">Salva prezzo</button></form></div>${cfg.categories.map(c=>`<div class="admin-card"><h3>${esc(c.name)}</h3><p class="muted">${c.selection_mode==='sauce'?'Imposta le porzioni di soia incluse e il prezzo di ogni altra porzione di salsa.':c.selection_mode==='single'?'Una base obbligatoria.':'Quantità incluse e prezzo per porzione extra.'}</p><form class="row tableflex" data-cat-form="${c.id}"><div class="field"><label>${c.selection_mode==='sauce'?'Porzioni di soia incluse':'Quantità incluse'}</label><input type="number" name="included" min="${c.selection_mode==='single'?1:0}" max="20" value="${c.included_count}" required></div><div class="field"><label>Prezzo extra (€)</label><input type="number" name="extra" min="0" max="1000" step="0.01" value="${c.extra_cents/100}" required></div><button class="btn small" type="submit">Salva</button></form></div>`).join('')}`;
$('#baseForm').onsubmit=async e=>{e.preventDefault();try{await saveSettings({base_price_cents:Math.round(Number($('#basePrice').value)*100)});flash('Prezzo salvato');}catch(ex){flash(ex.message);}};document.querySelectorAll('[data-cat-form]').forEach(f=>f.onsubmit=async e=>{e.preventDefault();try{await api('/api/admin/category',{method:'POST',body:JSON.stringify({id:f.dataset.catForm,included_count:Number(f.elements.included.value),extra_cents:Math.round(Number(f.elements.extra.value)*100)})});await loadBootstrap();flash('Regole aggiornate');}catch(ex){flash(ex.message);}});}
async function saveSettings(v){await api('/api/admin/settings',{method:'POST',body:JSON.stringify(v)});await loadBootstrap();}
function parsePickupSchedule(values,days){
 const result={};
 for(let i=0;i<7;i++){
  const input=String(values[i]||'').trim();
  result[i]=[];
  if(!input)continue;
  const lines=input.split(/\r?\n/);
  for(let n=0;n<lines.length;n++){
   const line=lines[n].trim();
   if(!line)continue;
   const match=line.match(/^(\d{1,2})[:.](\d{2})\s*[-–—]\s*(\d{1,2})[:.](\d{2})$/);
   const name=days[i]||'Giorno '+i;
   if(!match)throw Error(name+', riga '+(n+1)+': inserisci una fascia come 19:00-22:30 (accettato anche 19.00-22.30).');
   const [startH,startM,endH,endM]=match.slice(1).map(Number);
   if(startH>23||endH>23||startM>59||endM>59||startH*60+startM>=endH*60+endM)
    throw Error(name+', riga '+(n+1)+': orario non valido. La fine deve essere successiva all’inizio.');
   const clock=(h,m)=>String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');
   const range=[clock(startH,startM),clock(endH,endM)];
   if(result[i].length&&range[0]<result[i][result[i].length-1][1])
    throw Error(name+', riga '+(n+1)+': le fasce si sovrappongono o non sono in ordine.');
   result[i].push(range);
  }
  if(result[i].length>5)throw Error((days[i]||'Giorno '+i)+': massimo 5 fasce orarie.');
 }
 return result;
}
function schedule(){try{return JSON.parse(cfg.settings.pickup_schedule);}catch{return {};}}
function renderCalendar(){const days=['Domenica','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato'],s=schedule(),closed=JSON.parse(cfg.settings.closed_dates||'[]');$('#view').innerHTML=`<div class="admin-card" id="calendarOverview"><div class="row between tableflex"><div><h3>Programmazione ritiri</h3><p class="muted">Vedi gli ordini e blocca uno slot specifico senza chiudere tutta la giornata.</p></div><div class="field"><label>Giorno da controllare</label><input type="date" id="calendarDay" value="${new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}"></div></div><div id="calendarSlots" class="slot-overview">Caricamento...</div></div><div class="admin-card">${heading('Disponibilità del ritiro','Definisci una o più fasce per ogni giorno. Inserisci un intervallo per riga (es. 19:00-22:30). Sono accettati sia i due punti sia il punto: 19.00-22.30. Lascia vuoto per chiuso.')}<form id="scheduleForm">${days.map((d,i)=>`<div class="field"><label>${d}</label><textarea rows="2" id="day-${i}" placeholder="Chiuso">${(s[i]||[]).map(r=>r.join('-')).join('\n')}</textarea></div>`).join('')}<button class="btn">Salva giorni e orari</button></form></div><div class="admin-card">${heading('Giorni di chiusura straordinaria','Inserisci una data per riga nel formato AAAA-MM-GG.')}<form id="closedForm"><div class="field"><label>Date chiuse</label><textarea id="closedDates" rows="5" placeholder="2026-12-25">${closed.join('\n')}</textarea></div><button class="btn">Salva chiusure</button></form></div><div class="admin-card">${heading('Capacità e tempi','Numero massimo di Poké per fascia. Il ritiro può superare il limite soltanto con la tolleranza impostata, purché prima del nuovo ordine resti almeno un posto Poké.')}<form id="capacityForm" class="tableflex"><div class="field"><label>Intervallo slot (minuti)</label><select id="slotMinutes">${[5,10,15,20,30,60].map(v=>`<option value="${v}" ${+cfg.settings.slot_minutes===v?'selected':''}>${v} minuti</option>`).join('')}</select></div><div class="field"><label>Max Poké per slot</label><input id="slotCap" type="number" min="1" max="500" value="${cfg.settings.slot_capacity}"></div><div class="field"><label>Tolleranza Poké extra (solo ritiro)</label><input id="pickupGrace" type="number" min="0" max="10" value="${cfg.settings.slot_pickup_grace_bowls??2}"></div><div class="field"><label>Anticipo minimo (minuti)</label><input id="lead" type="number" min="0" max="720" value="${cfg.settings.lead_minutes}"></div><div class="field"><label>Giorni prenotabili avanti</label><input id="ahead" type="number" min="1" max="60" value="${cfg.settings.max_days_ahead}"></div><button class="btn">Salva parametri</button></form></div>`;
$('#scheduleForm').onsubmit=async e=>{e.preventDefault();try{const values=days.map((_,i)=>$(`#day-${i}`).value);const obj=parsePickupSchedule(values,days);await saveSettings({pickup_schedule:obj});flash('Orari aggiornati');renderCalendar();}catch(ex){flash(ex.message);}};$('#closedForm').onsubmit=async e=>{e.preventDefault();try{await saveSettings({closed_dates:$('#closedDates').value.split(/\n/).map(x=>x.trim()).filter(Boolean)});flash('Chiusure salvate');renderCalendar();}catch(ex){flash(ex.message);}};$('#capacityForm').onsubmit=async e=>{e.preventDefault();try{await saveSettings({slot_minutes:+$('#slotMinutes').value,slot_capacity:+$('#slotCap').value,slot_pickup_grace_bowls:+$('#pickupGrace').value,lead_minutes:+$('#lead').value,max_days_ahead:+$('#ahead').value});flash('Disponibilità aggiornata');renderCalendar();}catch(ex){flash(ex.message);}};}
async function initCalendarOverview(){const day=$('#calendarDay');if(!day)return;day.onchange=loadCalendarDay;await loadCalendarDay();}
async function loadCalendarDay(){const input=$('#calendarDay'),el=$('#calendarSlots');if(!input||!el)return;const d=input.value;el.textContent='Caricamento...';try{const r=await api('/api/admin/calendar-summary?from='+encodeURIComponent(d)+'&to='+encodeURIComponent(d));const blocked=r.blocked||{},arr=new Set(blocked[d]||[]),counts={};for(const x of r.rows){const key=x.time;counts[key]??={qty:0,total:0};if(['pending','accepted','preparing','ready'].includes(x.status))counts[key].qty+=x.qty;counts[key].bowls=(counts[key].bowls||0)+(x.bowls||0);counts[key].total+=x.total||0;}
 const day=new Date(d+'T12:00:00Z').getUTCDay(),ranges=schedule()[day]||[],step=Number(cfg.settings.slot_minutes)||15,capacity=Number(cfg.settings.slot_capacity)||5,opts=[];
 for(const [start,end] of ranges){let a=Number(start.slice(0,2))*60+Number(start.slice(3)),b=Number(end.slice(0,2))*60+Number(end.slice(3));for(let t=a;t<=b;t+=step){const time=String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');opts.push(time);}}
 el.innerHTML=opts.length?`<div class="calendar-grid">${opts.map(t=>`<div class="calendar-slot ${arr.has(t)?'blocked':''}"><strong>${t}</strong><span class="muted">${counts[t]?.bowls||0} / ${capacity} Poké</span><div class="ops-slot-track"><i style="width:${Math.min(100,100*(counts[t]?.bowls||0)/capacity)}%;background:${(counts[t]?.bowls||0)>=capacity?'#c28a4d':'#648469'}"></i></div><span class="muted">${Math.max(0,capacity-(counts[t]?.bowls||0))} Poké liberi · ${eur(counts[t]?.total||0)} richiesti</span><button class="btn small ${arr.has(t)?'light':'outline'}" data-slot="${t}">${arr.has(t)?'Riapri slot':'Blocca slot'}</button></div>`).join('')}</div>`:'<p class="muted">Nessuna fascia impostata per questo giorno.</p>';
 el.querySelectorAll('[data-slot]').forEach(b=>b.onclick=async()=>{const time=b.dataset.slot,updated=new Set(arr);if(updated.has(time))updated.delete(time);else updated.add(time);const all={...blocked,[d]:[...updated]};try{await saveSettings({blocked_slots:all});flash('Disponibilità slot aggiornata');loadCalendarDay();}catch(e){flash(e.message);}});
 }catch(e){el.textContent='Errore calendario: '+e.message;}}
function renderSettings(){$('#view').innerHTML=`<div class="admin-card"><h3>Attivazione ordini online</h3><p class="muted">Il sito è inizialmente chiuso alle ordinazioni finché non completi tutte le configurazioni.</p><div class="row between"><span class="tag ${cfg.settings.orders_enabled==='true'?'success':'warn'}">${cfg.settings.orders_enabled==='true'?'Ordini attivi':'Ordini disattivati'}</span><button class="btn ${cfg.settings.orders_enabled==='true'?'danger':''}" id="toggleOrders">${cfg.settings.orders_enabled==='true'?'Disattiva ordini':'Attiva ordini'}</button></div></div><div class="admin-card">${heading('Dati e testi pubblici','Le informazioni sono visibili ai clienti nel sito e nei messaggi.')}<form id="siteSettings">${[['hero_title','Titolo homepage'],['hero_subtitle','Sottotitolo homepage'],['restaurant_address','Indirizzo ritiro'],['restaurant_phone','Telefono ristorante'],['restaurant_email','Email di contatto (non imposta notifiche)'],['instagram_url','Link Instagram (https://www.instagram.com/...)'],['facebook_url','Link Facebook (https://www.facebook.com/...)'],['notice','Avviso clienti'],['whatsapp_message_footer','Frase finale WhatsApp']].map(([id,title])=>`<div class="field"><label for="${id}">${title}</label><input id="${id}" maxlength="500" value="${esc(cfg.settings[id]||'')}"></div>`).join('')}<div class="field"><label>Massimo porzioni per tipo di salsa</label><select id="sauceMax">${[1,2,3,4,5].map(v=>`<option value="${v}" ${+cfg.settings.sauce_max_quantity===v?'selected':''}>${v} porzioni per singola salsa</option>`).join('')}</select></div><button class="btn">Salva impostazioni</button></form></div>${imageSettingsHtml()}<div class="admin-card"><h3>Privacy e protezione dati</h3><p class="muted">Completa l'informativa, falla verificare dal responsabile del ristorante e abilita la presa visione prima di accettare ordini.</p><form id="privacySettings"><div class="field"><label>Titolare del trattamento (ragione sociale)</label><input name="privacy_controller" value="${esc(cfg.settings.privacy_controller||'')}" required></div><div class="field"><label>Contatto privacy (email)</label><input type="email" name="privacy_contact" value="${esc(cfg.settings.privacy_contact||'')}" required></div><div class="field"><label>Conservazione configurata (giorni, da gestire operativamente)</label><input type="number" min="30" max="1095" name="privacy_retention_days" value="${esc(cfg.settings.privacy_retention_days||'365')}"></div><label class="row"><input type="checkbox" name="privacy_policy_enabled" ${cfg.settings.privacy_policy_enabled==='true'?'checked':''}> Confermo che informativa, allergeni e processi sono stati verificati</label><p><a href="/privacy.html" target="_blank">Visualizza informativa</a></p><button class="btn">Salva configurazione privacy</button></form><hr><p class="muted">Pulizia manuale dati: rimuove in lotti di massimo 300 gli ordini conclusi oltre il periodo configurato. Prima esporta o conserva quanto necessario per obblighi legali e amministrativi.</p><button class="btn small outline danger" id="cleanupPrivacy">Elimina dati scaduti</button></div><div class="admin-card">${heading('Notifiche email','Per attivare realmente gli avvisi, occorrono RESEND_API_KEY, EMAIL_FROM e ORDER_NOTIFY_EMAIL tra i segreti/variabili di Cloudflare.')}<p class="muted">La notifica sonora funziona quando il gestionale è aperto. Per consentire l'audio al browser, premi il pulsante di prova.</p><button class="btn light" id="testSound">🔔 Prova suono</button></div>`;
$('#toggleOrders').onclick=async()=>{const enabled=cfg.settings.orders_enabled!=='true';if(enabled&&!confirm('Hai verificato orari, prezzi, ingredienti, allergeni, indirizzo e informativa privacy? Attivare gli ordini ora?'))return;try{await saveSettings({orders_enabled:enabled});renderSettings();flash('Stato ordini aggiornato');}catch(e){flash(e.message);}};$('#siteSettings').onsubmit=async e=>{e.preventDefault();const value={sauce_max_quantity:Number($('#sauceMax').value)};for(const name of ['hero_title','hero_subtitle','restaurant_address','restaurant_phone','restaurant_email','instagram_url','facebook_url','notice','whatsapp_message_footer'])value[name]=$('#'+name).value;try{await saveSettings(value);renderSettings();flash('Impostazioni salvate');}catch(ex){flash(ex.message);}};$('#testSound').onclick=()=>playAlert();bindImageSettings();$('#cleanupPrivacy').onclick=async()=>{if(!confirm('Eliminare irreversibilmente gli ordini conclusi oltre il periodo scelto? Verifica prima eventuali obblighi legali di conservazione.'))return;try{const r=await api('/api/admin/privacy-cleanup',{method:'POST',body:JSON.stringify({confirm:'ELIMINA_ORDINI_SCADUTI'})});flash(r.deleted+' ordini scaduti eliminati'+(r.more_possible?' (ci sono altri lotti)':''));}catch(e){flash(e.message);}};$('#privacySettings').onsubmit=async e=>{e.preventDefault();const f=e.currentTarget;try{await saveSettings({privacy_controller:f.elements.privacy_controller.value,privacy_contact:f.elements.privacy_contact.value,privacy_retention_days:Number(f.elements.privacy_retention_days.value),privacy_policy_enabled:f.elements.privacy_policy_enabled.checked});flash('Configurazione privacy aggiornata');renderSettings();}catch(err){flash(err.message);}};}

function imageSettingsHtml(){const details=[['hero','Immagine principale','Immagine grande a destra nella homepage'],['logo','Logo','Logo nell’intestazione del sito'],['secondary','Immagine secondaria','Fotografia nel footer sopra ai recapiti']];return `<div class="admin-card"><h3>Immagini del sito</h3><p class="muted">Carica JPG, PNG o WebP: il browser ridimensiona e ottimizza il file prima del salvataggio nel database D1. Si possono sostituire o ripristinare le immagini senza modificare GitHub.</p><div class="site-image-grid">${details.map(([slot,title,desc])=>`<div class="site-image-card"><div class="image-preview"><img src="/api/public/image?slot=${slot}&v=${encodeURIComponent(cfg.image_versions?.[slot]||'default')}" alt="Anteprima ${title}" data-preview="${slot}" onerror="this.style.visibility='hidden'"></div><h4>${title}</h4><p class="muted">${desc}</p><label class="btn small image-upload-label" for="upload-${slot}">Carica immagine</label><input type="file" id="upload-${slot}" data-upload="${slot}" accept="image/jpeg,image/png,image/webp" hidden><button type="button" class="btn small outline" data-remove-image="${slot}" ${cfg.image_versions?.[slot]?'':'disabled'}>Ripristina</button><p class="muted" id="image-status-${slot}" role="status"></p></div>`).join('')}</div></div>`;}
async function optimizeImage(file,slot){if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('Usa JPG, PNG o WebP');if(file.size>12*1024*1024)throw Error('File originale troppo grande (max 12 MB)');const img=await createImageBitmap(file);try{const max=slot==='ingredient'?500:slot==='logo'?800:slot==='hero'?1600:1100;const scale=Math.min(1,max/Math.max(img.width,img.height));const can=document.createElement('canvas');can.width=Math.max(1,Math.round(img.width*scale));can.height=Math.max(1,Math.round(img.height*scale));can.getContext('2d').drawImage(img,0,0,can.width,can.height);let blob;for(const quality of [.83,.7,.55,.4]){blob=await new Promise(r=>can.toBlob(r,'image/webp',quality));if(blob&&blob.size<=(slot==='ingredient'?300000:480000))break;}if(!blob||blob.size>(slot==='ingredient'?300000:480000))throw Error('Immagine troppo pesante: scegli una foto più piccola');const buffer=await blob.arrayBuffer();const bytes=new Uint8Array(buffer);let output='';for(let i=0;i<bytes.length;i+=8192)output+=String.fromCharCode(...bytes.subarray(i,i+8192));return {mime:'image/webp',data:btoa(output)};}finally{img.close();}}
function bindImageSettings(){document.querySelectorAll('[data-upload]').forEach(input=>input.onchange=async()=>{const slot=input.dataset.upload,el=document.getElementById('image-status-'+slot),f=input.files?.[0];if(!f)return;input.disabled=true;el.textContent='Ottimizzazione e caricamento in corso…';try{const encoded=await optimizeImage(f,slot);await api('/api/admin/site-image',{method:'POST',body:JSON.stringify({slot,...encoded})});await loadBootstrap();renderSettings();flash('Immagine '+slot+' aggiornata');}catch(e){el.textContent=e.message;}finally{input.disabled=false;}});document.querySelectorAll('[data-remove-image]').forEach(btn=>btn.onclick=async()=>{if(!confirm('Ripristinare l’immagine originale?'))return;try{await api('/api/admin/site-image',{method:'DELETE',body:JSON.stringify({slot:btn.dataset.removeImage})});await loadBootstrap();renderSettings();flash('Immagine ripristinata');}catch(e){flash(e.message);}});}
function datesForStats(period){const d=new Date(),fmt=x=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(x),end=fmt(d);let from=end;if(period==='7'||period==='30'||period==='90'||period==='365'){d.setDate(d.getDate()-(Number(period)-1));from=fmt(d);}else if(period==='month')from=end.slice(0,7)+'-01';else if(period==='all')from='2020-01-01';return {from,to:end};}
async function renderStatistics(){const pre=statsPeriod||'30',range=datesForStats(pre);$('#view').innerHTML=`<div class="ops-top"><div><div class="eyebrow">ANALISI ATTIVITÀ</div><h2>Statistiche Ilèa Poké</h2><p class="muted">Dati reali degli ordini registrati, raggruppati per data di ritiro.</p></div><div class="row tableflex"><button class="btn small outline" id="statsRefresh">↻ Aggiorna</button><button class="btn small" id="statsPDF" disabled>↓ Esporta PDF</button></div></div><div class="admin-card filters"><div class="field"><label>Periodo</label><select id="statsPeriod">${[['today','Oggi'],['7','Ultimi 7 giorni'],['30','Ultimi 30 giorni'],['90','Ultimi 90 giorni'],['month','Mese corrente'],['365','Ultimi 365 giorni'],['all','Dall’inizio']].map(([v,l])=>`<option value="${v}" ${v===pre?'selected':''}>${l}</option>`).join('')}</select></div><div class="field"><label>Dal</label><input type="date" id="statsFrom" value="${range.from}"></div><div class="field"><label>Al</label><input type="date" id="statsTo" value="${range.to}"></div><button class="btn small" id="statsApply">Applica</button></div><div id="statsContent" class="admin-card">Caricamento statistiche…</div>`;
$('#statsPeriod').onchange=e=>{statsPeriod=e.target.value;renderStatistics()};$('#statsRefresh').onclick=()=>fetchStatistics($('#statsFrom').value,$('#statsTo').value);$('#statsApply').onclick=()=>fetchStatistics($('#statsFrom').value,$('#statsTo').value);await fetchStatistics(range.from,range.to);}
let statsPeriod='30';
async function fetchStatistics(from,to){
 const dest=$('#statsContent');if(!dest)return;dest.className='admin-card';dest.textContent='Calcolo statistiche…';
 try{
  if(!from||!to||from>to)throw Error('Scegli un intervallo di date valido.');
  const r=await api('/api/admin/stats?'+new URLSearchParams({from,to})),t=r.totals;
   const pdfBtn=$('#statsPDF');if(pdfBtn){pdfBtn.disabled=false;pdfBtn.onclick=()=>downloadReportPdf('Statistiche Ilèa Resort · '+from+' / '+to,[
     ['Indicatori generali',Object.entries(t).map(([k,v])=>[reportLabel(k),k.endsWith('_cents')?eur(v):v])],
     ['Ritiro e domicilio',Object.entries(r.by_service||{}).flatMap(([k,v])=>Object.entries(v).map(([field,val])=>[(k==='pickup'?'Ritiro':'Domicilio')+' · '+reportLabel(field),field.endsWith('_cents')?eur(val):val]))],
     ['Zone di consegna',(r.by_zone||[]).flatMap(z=>[['Zona: '+((cfg.delivery_zones||[]).find(x=>x.id===z.zone_id)?.name||z.zone_id),z.orders+' ordini'],['Poké in zona',z.bowls],['Incassato in zona',eur(z.paid_cents)]])],
     ['Andamento giornaliero',(r.by_day||[]).flatMap(d=>[[d.date+' · ordini',d.orders],['Poké '+d.date,d.bowls],['Incassi '+d.date,eur(d.paid_cents)],['Valore '+d.date,eur(d.requested_cents)]])],
     ['Orari più richiesti',(r.by_hour||[]).map(h=>[h.hour+':00',h.count+' ordini'])],
     ['Ingredienti più scelti',(r.top_ingredients||[]).map(i=>[i.name+' · '+i.category,i.count+' porzioni'])],
     ['Supplementi', [['Consegna addebitata (ordini validi)',eur(r.delivery_fees_charged_cents||0)],...(r.extras_by_category||[]).map(x=>[x.category,eur(x.cents)])]]
   ],'ilea-statistiche-'+from+'-'+to+'.pdf','Dati aggregati per data ordine. Incassi secondo i pagamenti registrati; non è un documento fiscale.');}

  const daysInPeriod=Math.round((Date.parse(to+'T12:00:00Z')-Date.parse(from+'T12:00:00Z'))/86400000)+1;
  let previous=null;
  if(daysInPeriod>0&&daysInPeriod<=3650){
   const priorTo=new Date(Date.parse(from+'T12:00:00Z')-86400000),priorFrom=new Date(Date.parse(from+'T12:00:00Z')-daysInPeriod*86400000);
   try{previous=(await api('/api/admin/stats?'+new URLSearchParams({from:priorFrom.toISOString().slice(0,10),to:priorTo.toISOString().slice(0,10)}))).totals;}catch{}
  }

  const n=v=>Number(v)||0,pct=(v,d)=>d?((100*v)/d).toLocaleString('it-IT',{maximumFractionDigits:1})+'%':'0%';
  const total=n(t.orders),delivered=n(t.delivered),cancelled=n(t.cancelled),rejected=n(t.rejected),noShow=n(t.no_show),pending=n(t.pending),accepted=n(t.accepted);
  const statuses=[['Consegnati',delivered,'#3d7354'],['Da consegnare',accepted,'#7697ae'],['In attesa',pending,'#ddb46c'],['Non ritirati',noShow,'#c96b52'],['Annullati',cancelled,'#9d9fa2'],['Rifiutati',rejected,'#8b6e78']];
  const statusSum=statuses.reduce((sum,x)=>sum+x[1],0),missing=Math.max(0,total-statusSum);
  if(missing)statuses.push(['Altri stati',missing,'#aab3aa']);
  const donut=total?(()=>{let current=0;return statuses.filter(x=>x[1]>0).map((x)=>{const start=current;current+=100*x[1]/total;return `${x[2]} ${start.toFixed(3)}% ${current.toFixed(3)}%`;}).join(',');})():'#e9eee8 0% 100%';
  const card=(label,value,description)=>`<div class="stats-kpi"><span>${label}</span><strong>${value}</strong><small>${description}</small></div>`;
  const bucketKey=ymd=>{
   if(daysInPeriod>730)return ymd.slice(0,4);
   if(daysInPeriod>180)return ymd.slice(0,7);
   if(daysInPeriod>45){const d=new Date(ymd+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.toISOString().slice(0,10);}
   return ymd;
  };
  const grouped=new Map();
  for(let m=Date.parse(from+'T12:00:00Z'),end=Date.parse(to+'T12:00:00Z');m<=end;m+=86400000){
   const key=bucketKey(new Date(m).toISOString().slice(0,10));if(!grouped.has(key))grouped.set(key,{date:key,orders:0,paid:0});
  }
  for(const d of r.by_day||[]){const key=bucketKey(d.date),prev=grouped.get(key)||{date:key,orders:0,paid:0};prev.orders+=n(d.orders);prev.paid+=n(d.paid_cents);grouped.set(key,prev);}
  const days=[...grouped.values()].sort((a,b)=>a.date.localeCompare(b.date));
  const groupingLabel=daysInPeriod>730?'annuale':daysInPeriod>180?'mensile':daysInPeriod>45?'settimanale':'giornaliero';
  const maxDay=Math.max(1,...days.map(x=>x.orders));
  const w=760,h=240,padL=38,padR=16,padTop=18,padBottom=42,innerW=w-padL-padR,innerH=h-padTop-padBottom;
  const pts=days.map((x,i)=>({x:padL+(days.length<=1?innerW/2:i*innerW/(days.length-1)),y:padTop+innerH-(x.orders/maxDay)*innerH,n:x.orders,date:x.date}));
  const line=pts.map((q,i)=>(i?'L':'M')+q.x.toFixed(1)+' '+q.y.toFixed(1)).join(' ');
  const area=line?line+` L ${pts.at(-1).x.toFixed(1)} ${padTop+innerH} L ${pts[0].x.toFixed(1)} ${padTop+innerH} Z`:'';
  const grid=[0,.25,.5,.75,1].map(f=>`<g><line x1="${padL}" y1="${padTop+innerH*(1-f)}" x2="${w-padR}" y2="${padTop+innerH*(1-f)}" stroke="#e4eae2"/><text x="${padL-9}" y="${padTop+innerH*(1-f)+4}" text-anchor="end" font-size="11" fill="#778576">${Math.round(maxDay*f)}</text></g>`).join('');
  const ticks=pts.filter((_,i)=>i===0||i===pts.length-1||i%Math.max(1,Math.ceil(pts.length/7))===0).map(q=>`<text x="${q.x}" y="${h-12}" text-anchor="middle" font-size="11" fill="#6d7c6c">${esc(q.date.length===4?q.date:q.date.length===7?q.date.replace('-','/'):q.date.slice(5).replace('-','/'))}</text>`).join('');
  const chart=days.length?`<div class="stats-svg-wrap"><svg class="stats-line-chart" role="img" aria-label="Andamento degli ordini per data" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet"><defs><linearGradient id="ilea-stats-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#648b6a" stop-opacity=".22"/><stop offset="1" stop-color="#648b6a" stop-opacity=".01"/></linearGradient></defs>${grid}<path d="${area}" fill="url(#ilea-stats-fill)"/><path d="${line}" fill="none" stroke="#3d6850" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>${pts.map(q=>`<circle cx="${q.x}" cy="${q.y}" r="4" fill="#3d6850"><title>${esc(q.date)}: ${q.n} ordini</title></circle>`).join('')}${ticks}</svg></div>`:'<p class="muted">Nessun ordine nel periodo selezionato.</p>';
  const top=(r.top_ingredients||[]).slice(0,12),maxIng=Math.max(1,...top.map(x=>n(x.count)));
  const ranks=top.length?top.map((x,i)=>`<div class="stats-rank"><span class="stats-rank-name">${i+1}. ${esc(x.name)} <small>${esc(x.category)}</small></span><span class="stats-rank-track"><span style="width:${100*n(x.count)/maxIng}%"></span></span><b>${n(x.count)}</b></div>`).join(''):'<p class="muted">Nessun dato nel periodo.</p>';
  const hourData=r.by_hour||[],hourMax=Math.max(1,...hourData.map(x=>n(x.count)));
  const hourly=hourData.length?hourData.map(x=>`<div class="hour-row"><b>${esc(x.hour)}:00</b><span><i style="width:${100*n(x.count)/hourMax}%"></i></span><strong>${n(x.count)}</strong></div>`).join(''):'<p class="muted">Nessun orario rilevato.</p>';
  const accounted=statuses.reduce((sum,x)=>sum+x[1],0);
  dest.className='stats-v8';dest.innerHTML=`<div class="stats-kpi-grid">${card('Incassi registrati',eur(n(t.paid_cents)),'Pagamenti segnati come incassati')}${card('Valore degli ordini validi',eur(n(t.requested_cents)),'Esclusi annullati, rifiutati e non ritirati')}${card('Ordini ricevuti',total,'Tutti gli stati nel periodo')}${card('Clienti unici',n(t.unique_customers),'Per numero WhatsApp nel periodo')}${card('Clienti ricorrenti',n(t.repeat_customers),'Almeno 2 ordini nel periodo')}${card('Poké consegnati',n(t.delivered_bowls),'Solo ordini completati')}${card('Poké ordinate',n(t.bowls),'Include gli ordini non consegnati')}${card('Ordini consegnati',delivered,pct(delivered,total)+' del totale')}${card('Non ritirati',noShow,pct(noShow,total)+' del totale')}${card('Ordini da consegnare',accepted,'Confermati e ancora aperti')}${card('Pagamenti da registrare',n(t.unpaid_delivered),'Ordini consegnati non segnati come pagati')}${card('Valore medio ordine valido',eur((n(t.requested_cents))/Math.max(1,total-cancelled-rejected-noShow)),'Valore validi / numero ordini validi')}${card('Ritiri in ritardo',n(t.uncollected_overdue),'Non ancora consegnati oltre l’orario')}${card('WhatsApp aperti',n(t.whatsapp_opened),'Apertura, non invio certificato')}${card('Ordini annullati',cancelled+rejected,'Annullati e rifiutati')}${card('Supplementi salse',eur(n(t.sauce_extra_cents)),'Valore degli ordini validi')}${card('Altri supplementi',eur(n(t.other_extra_cents)),'Proteine, mix e croccanti')}</div>
  ${previous?`<section class="admin-card"><h3>Confronto con il periodo precedente</h3><p class="muted">Stesso numero di giorni, immediatamente prima dell’intervallo selezionato.</p><div class="stats-comparison">${[['Ordini',n(t.orders),n(previous.orders),''],['Poké',n(t.bowls),n(previous.bowls),''],['Incassi registrati',n(t.paid_cents),n(previous.paid_cents),'€']].map(([label,current,old,unit])=>`<div><span>${label}</span><strong>${unit?eur(current):current}</strong><small>${old?((current-old)/old*100).toLocaleString('it-IT',{maximumFractionDigits:1})+'%':'Nessun dato precedente comparabile'}</small></div>`).join('')}</div></section>`:''}
  <div class="stats-charts-v8"><section class="admin-card"><h3>Andamento ordini</h3><p class="muted">Raggruppamento ${groupingLabel}: tutti i periodi selezionati, anche senza ordini</p>${chart}</section><section class="admin-card"><h3>Distribuzione degli esiti</h3><p class="muted">Categorie distinte: nessun ordine contato due volte</p><div class="stats-donut-layout"><div class="stats-donut" style="background:conic-gradient(${donut})"><div><strong>${total}</strong><span>ordini</span></div></div><div class="stats-legend">${statuses.filter(x=>x[1]>0).map(x=>`<div><i style="background:${x[2]}"></i><span>${x[0]}</span><b>${x[1]} <small>(${pct(x[1],total)})</small></b></div>`).join('')}${!total?'<p>Nessun ordine nel periodo.</p>':''}</div></div><small class="muted">Totale categorie: ${accounted} su ${total} ordini.</small></section></div>
  <div class="stats-charts-v8"><section class="admin-card"><h3>Ingredienti più scelti</h3><p class="muted">Numero di porzioni selezionate, esclusi gli ordini annullati, rifiutati e non ritirati.</p><div class="stats-ranks">${ranks}</div></section><section class="admin-card"><h3>Orari più richiesti</h3><p class="muted">Numero di ordini per ora di ritiro, inclusi tutti gli stati.</p><div class="stats-hours">${hourly}</div></section></div><div class="stats-charts-v8"><section class="admin-card"><h3>Ritiro e domicilio</h3><p class="muted">Ordini e Poké per modalità; gli incassi seguono i pagamenti registrati.</p><div class="stats-ranks">${[['Ritiro',r.by_service?.pickup],['Domicilio',r.by_service?.delivery]].map(([name,s])=>`<div class="service-stats"><strong>${name}</strong><span>${Number(s?.orders||0)} ordini · ${Number(s?.bowls||0)} Poké</span><b>${eur(Number(s?.paid_cents||0))} incassati</b></div>`).join('')}</div><p class="muted">Supplementi di consegna addebitati agli ordini nel periodo: ${eur(Number(r.delivery_fees_charged_cents||0))}. Non equivalgono ai costi effettivi del trasporto.</p></section><section class="admin-card"><h3>Zone più richieste</h3><p class="muted">Numero di ordini a domicilio nel periodo.</p><div class="stats-ranks">${(r.by_zone||[]).sort((a,b)=>b.orders-a.orders).map(x=>`<div class="service-stats"><strong>${esc((cfg.delivery_zones||[]).find(z=>z.id===x.zone_id)?.name||'Zona storica')}</strong><span>${x.orders} ordini · ${x.bowls} Poké</span><b>${eur(x.paid_cents)} incassati</b></div>`).join('')||'<p class="muted">Nessuna consegna nel periodo.</p>'}</div></section></div>
  <div class="admin-card"><p class="muted stats-footnote">Le cifre sono ricavate dagli ordini registrati nel database per data di ritiro; gli incassi sono pagamenti segnati manualmente nel gestionale, non fatturato fiscale certificato. Gli ordini non ritirati sono conteggiati soltanto quando contrassegnati esplicitamente come tali.</p></div>`;
 }catch(e){dest.className='admin-card';dest.textContent='Impossibile caricare le statistiche: '+e.message;}
}


async function showOrderEvents(id){try{const r=await api('/api/admin/events?id='+encodeURIComponent(id));const rows=r.events||[];const dlg=document.createElement('dialog');dlg.className='ilea-dialog';dlg.innerHTML=`<h2>Cronologia ordine ${esc(id)}</h2>${rows.map(x=>`<p><strong>${esc(x.event_type)}</strong> · ${esc(x.created_at)}<br><span class="muted">${esc(x.old_value||'—')} → ${esc(x.new_value||'—')}</span></p>`).join('')||'<p class="muted">Nessun evento precedente disponibile.</p>'}<button class="btn block" id="eventClose">Chiudi</button>`;document.body.append(dlg);dlg.showModal();dlg.querySelector('#eventClose').onclick=()=>dlg.close();dlg.onclose=()=>dlg.remove();}catch(e){flash(e.message);}}
async function renderCustomers(){
 $('#view').innerHTML=`<div class="admin-card"><div class="eyebrow">ANAGRAFICA CLIENTI</div><h2>Clienti e storico</h2><p class="muted">Il primo nome associato a un numero WhatsApp resta quello principale. Ogni ordine successivo confluisce nella stessa scheda.</p><div class="field"><label for="customerSearch">Cerca nome o numero</label><input class="input" id="customerSearch" placeholder="Nome o telefono"></div><div id="customerList">Caricamento…</div></div>`;
 api('/api/admin/customers').then(r=>{
  const paint=()=>{const term=($('#customerSearch')?.value||'').toLowerCase().trim();const rows=r.customers.filter(c=>[c.name,c.phone,...(c.names||[])].some(x=>String(x).toLowerCase().includes(term)));
   $('#customerList').innerHTML=rows.map(c=>`<div class="customer-row"><div><strong>${esc(c.name)}</strong><small>${esc(c.phone)}</small><small>${c.orders} ordini · ${c.delivered} consegnati · ${c.no_show} non ritirati · ${eur(c.paid_cents)} incassati</small><small>Ultimo ordine: ${esc(c.last_order?.slice(0,10)||'—')}</small></div><button type="button" class="btn small outline" data-customer="${esc(c.phone)}">Apri scheda →</button></div>`).join('')||'<p class="muted">Nessun cliente trovato.</p>';
   $('#customerList').querySelectorAll('[data-customer]').forEach(b=>b.onclick=()=>openCustomerDetail(b.dataset.customer));
  };$('#customerSearch').oninput=paint;paint();
 }).catch(e=>{$('#customerList').textContent=e.message;});
}
async function openCustomerDetail(phone){
 let d;try{d=await api('/api/admin/customer-detail?phone='+encodeURIComponent(phone));}catch(e){flash(e.message);return;}
 const dlg=document.createElement('dialog');dlg.className='ilea-dialog ilea-customer-dialog';
 const composition=o=>o.items.map((it,index)=>`<div class="customer-bowl"><b>${Number(it.quantity)||1} × Starter Bowl ${index+1}</b>${(it.selections||[]).filter(c=>c.selected?.length).map(c=>`<div><strong>${esc(c.category||c.id)}</strong>: ${c.selected.map(i=>esc(i.name)+(i.quantity>1?' ×'+i.quantity:'')).join(', ')}</div>`).join('')}</div>`).join('');
 dlg.innerHTML=`<div class="dialog-head"><div><div class="eyebrow">SCHEDA CLIENTE</div><h2>${esc(d.name)}</h2><p class="muted">${esc(d.phone)}</p></div><button type="button" class="btn small outline" id="closeCustomer">Chiudi</button></div><div class="customer-detail-kpis"><div><strong>${d.orders.length}</strong><small>Ordini</small></div><div><strong>${d.orders.filter(o=>o.status==='completed').length}</strong><small>Consegnati</small></div><div><strong>${eur(d.orders.filter(o=>o.payment_status==='paid').reduce((n,o)=>n+Number(o.total_cents||0),0))}</strong><small>Incassi registrati</small></div></div><div class="row"><button class="btn" type="button" id="newCustomerOrder">＋ Nuovo ordine cliente</button></div><section class="customer-recovery-panel"><h3>🔐 Codice personale per riordinare</h3><p class="muted">Il cliente può recuperare tutti i suoi Poké da qualsiasi dispositivo inserendo numero e codice. Comunicalo soltanto al numero WhatsApp verificato.</p><p class="muted" id="recoveryStatus">${d.has_recovery_code?"✓ Codice già generato per questo numero":"Codice da generare: verrà creato automaticamente o, per ordini precedenti, alla prima consultazione."}</p><div class="row"><button class="btn light" type="button" id="sendCustomerCode">↗ Invia codice WhatsApp</button><button class="btn small outline" type="button" id="showCustomerCode">Mostra codice</button></div><div class="customer-code-reveal hidden" id="customerCodeReveal"><code id="customerCodeValue"></code><button class="btn small outline" type="button" id="copyCustomerCode">Copia codice</button><button class="btn small light" type="button" id="hideCustomerCode">Nascondi</button></div><p class="muted" id="recoveryInfo">Il codice rimane associato al numero anche dopo nuovi ordini. Aprire WhatsApp non significa che il messaggio sia stato inviato.</p></section><h3>Storico e composizioni</h3><div class="customer-orders">${d.orders.map((o,i)=>`<article class="customer-order"><div class="row between"><div><strong>${esc(o.date)} · ${esc(o.time)}</strong><div class="muted">${statusLabel(o.status)} · ${eur(o.total_cents)}</div></div><button type="button" class="btn small light" data-repeat-customer="${i}">Riordina e modifica</button></div><details ${i===0?'open':''}><summary>Composizione completa</summary>${composition(o)}</details></article>`).join('')}</div>`;
 document.body.append(dlg);dlg.showModal();dlg.querySelector('#closeCustomer').onclick=()=>dlg.close();dlg.onclose=()=>dlg.remove();
 dlg.querySelector('#newCustomerOrder').onclick=()=>{dlg.close();openManualOrder({name:d.name,phone:d.phone});};
 const customerCodeLink=code=>`https://wa.me/${d.phone.replace(/\D/g,'')}?text=${encodeURIComponent(`Ciao ${d.name}! 🌿\nIl tuo codice personale Ilèa Resort è: ${code}\n\nVai sul nostro sito, apri «Ritrova i tuoi ordini» e inserisci il tuo numero WhatsApp e questo codice. Potrai rivedere e modificare i tuoi Poké da qualsiasi dispositivo.\n\nConserva il codice e non condividerlo.`)}`;
 const revealCode=code=>{const el=dlg.querySelector('#customerCodeReveal');el.classList.remove('hidden');dlg.querySelector('#customerCodeValue').textContent=code;dlg.querySelector('#recoveryStatus').textContent='✓ Codice disponibile per questo numero';};
 dlg.querySelector('#showCustomerCode').onclick=async()=>{const btn=dlg.querySelector('#showCustomerCode');btn.disabled=true;try{const r=await api('/api/admin/customer-recovery',{method:'POST',body:JSON.stringify({phone:d.phone,action:'get'})});revealCode(r.code);dlg.querySelector('#recoveryInfo').textContent='Codice visibile soltanto in questa scheda Admin. Non condividerlo con altre persone.';}catch(e){flash(e.message);}finally{btn.disabled=false;}};
 dlg.querySelector('#copyCustomerCode').onclick=async()=>{const code=dlg.querySelector('#customerCodeValue').textContent;if(!code)return;try{await navigator.clipboard.writeText(code);dlg.querySelector('#recoveryInfo').textContent='Codice copiato. Comunicalo soltanto al cliente corretto.';}catch(e){flash('Copia non disponibile: seleziona manualmente il codice.');}};
 dlg.querySelector('#hideCustomerCode').onclick=()=>{dlg.querySelector('#customerCodeValue').textContent='';dlg.querySelector('#customerCodeReveal').classList.add('hidden');};
 const sendCode=async action=>{
  const popup=window.open('about:blank','_blank');if(!popup){flash('Consenti i popup per aprire WhatsApp');return;}popup.opener=null;
  try{const r=await api('/api/admin/customer-recovery',{method:'POST',body:JSON.stringify({phone:d.phone,action})});popup.location.replace(customerCodeLink(r.code));dlg.querySelector('#customerCodeValue').textContent='';dlg.querySelector('#customerCodeReveal').classList.add('hidden');dlg.querySelector('#recoveryStatus').textContent='✓ Codice disponibile per questo numero';dlg.querySelector('#recoveryInfo').textContent='Codice permanente incluso nel messaggio WhatsApp precompilato. Devi ancora premere INVIA.';}
  catch(e){popup.close();flash(e.message);}
 };
 dlg.querySelector('#sendCustomerCode').onclick=()=>sendCode('get');
 

 dlg.querySelectorAll('[data-repeat-customer]').forEach(b=>b.onclick=()=>{const order=d.orders[Number(b.dataset.repeatCustomer)];dlg.close();openManualOrder({name:d.name,phone:d.phone,items:order.items});});
}

async function renderPrintCenter(){
 $('#view').innerHTML=`<div class="ops-top"><div><div class="eyebrow">COMANDE</div><h2>Centro stampa</h2><p class="muted">Coda di stampa indipendente dal modello. La stampa fisica automatica sarà collegata solo dopo aver verificato stampante, rete e driver.</p></div><button class="btn small outline" id="printRefresh">↻ Aggiorna</button></div>
 <div class="notice">⚠️ Stampante non ancora collegata: le comande possono essere accodate e stampate manualmente dal browser, ma <strong>non</strong> partono automaticamente verso una stampante Ethernet.</div>
 <div class="admin-card"><h3>Accodamento alla conferma</h3><label class="row"><input type="checkbox" id="printQueueOnAccept"> <span>Crea automaticamente una comanda in coda quando accetto un ordine (nessuna stampa fisica)</span></label><p class="muted">Quando modifichi un ordine già accettato, viene accodata una nuova versione. Controlla prima di ristampare.</p><button id="savePrintSettings" class="btn small">Salva impostazione</button></div>
 <div class="admin-card"><h3>Comande in coda</h3><div id="printQueueList">Caricamento…</div></div>`;
 const checkbox=$('#printQueueOnAccept');checkbox.checked=cfg.settings.print_queue_on_accept!=='false';
 $('#savePrintSettings').onclick=async()=>{try{await api('/api/admin/print-settings',{method:'POST',body:JSON.stringify({queue_on_accept:checkbox.checked})});cfg.settings.print_queue_on_accept=String(checkbox.checked);flash('Impostazione coda salvata');}catch(e){flash(e.message);}};
 const load=async()=>{const el=$('#printQueueList');if(!el)return;try{
 const r=await api('/api/admin/print-queue');if(!el.isConnected)return;
 el.innerHTML=r.jobs.length?r.jobs.map(j=>`<article class="print-job"><div><strong>${esc(j.order_id)}</strong> · ${esc(j.customer_name)} <span class="tag">${j.stale?'Versione superata':j.status==='printed'?'Stampata manualmente':j.status==='cancelled'?'Annullata':'In coda'}</span><div class="muted">${esc(j.pickup_date)} · ${esc(j.pickup_time)} · ${j.bowls} Poké · ${eur(j.total_cents)}</div><small class="muted">Versione: ${esc(j.revision)}</small></div><div class="row tableflex"><button type="button" class="btn small light" data-job-print="${j.order_id}" data-job-id="${j.id}" ${j.stale||j.status==='cancelled'?'disabled title="Comanda superata"':''}>▤ Apri stampa</button>${!j.stale&&j.status==='queued'? `<button type="button" class="btn small outline" data-job-status="${j.id}" data-next-status="printed">Segna stampata</button>`:''}${j.status!=='cancelled'&&j.status!=='printed'?`<button type="button" class="btn small outline" data-job-status="${j.id}" data-next-status="cancelled">Annulla coda</button>`:''}</div></article>`).join(''):'<p class="muted">Nessuna comanda accodata. Puoi comunque aprire la stampa direttamente dalla sezione Ordini.</p>';
 el.querySelectorAll('[data-job-print]').forEach(x=>x.onclick=()=>printOrder(x.dataset.jobPrint,Number(x.dataset.jobId)));
 el.querySelectorAll('[data-job-status]').forEach(x=>x.onclick=async()=>{const status=x.dataset.nextStatus;if(status==='printed'&&!confirm('Confermi di aver effettivamente stampato questa comanda?'))return;try{await api('/api/admin/print-job-status',{method:'POST',body:JSON.stringify({job_id:Number(x.dataset.jobStatus),status})});load();}catch(e){flash(e.message);}});
 }catch(e){el.textContent='Errore caricamento coda: '+e.message;}};
 $('#printRefresh').onclick=load;await load();
}

async function renderClosing(){$('#view').innerHTML=`<div class="admin-card"><h2>Chiusura giornaliera</h2><p class="muted">Riepilogo operativo degli ordini, non certificazione fiscale.</p><div class="field"><label>Giorno</label><input type="date" id="closingDate" value="${new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}"></div><button class="btn" id="runClosing">Calcola giornata</button><div id="closingResult"></div></div>`;const update=async()=>{try{const d=await api('/api/admin/daily-close?date='+encodeURIComponent($('#closingDate').value));$('#closingResult').innerHTML=`<div class="stats">${[['Ordini',d.orders],['Poké',d.bowls],['Consegnati',d.delivered],['Non ritirati',d.no_show],['Annullati',d.cancelled],['Consegnati da incassare',d.unpaid],['Incassi registrati',eur(d.paid_cents)]].map(([k,v])=>`<div class="stat"><span class="muted">${k}</span><strong>${v}</strong></div>`).join('')}</div><div class="row tableflex"><button class="btn light" id="closingCSV">Esporta riepilogo CSV</button><button class="btn" id="closingPDF">↓ Esporta PDF</button></div>`;$('#closingPDF').onclick=()=>downloadReportPdf('Chiusura giornaliera · '+d.date,[['Riepilogo giornata',Object.entries(d).map(([k,v])=>[({orders:'Ordini',bowls:'Poké',delivered:'Consegnati',no_show:'Non ritirati',cancelled:'Annullati',unpaid:'Da incassare',paid_cents:'Incassi registrati',date:'Data'})[k]||k,k.endsWith('_cents')?eur(v):v])]],'ilea-chiusura-'+d.date+'.pdf','Riepilogo gestionale, non certificazione fiscale.');$('#closingCSV').onclick=()=>{const values=[['Dato','Valore'],...Object.entries(d)];const csv='\ufeff'+values.map(r=>r.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(';')).join('\r\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));a.download='ilea-chiusura-'+d.date+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);};}catch(e){$('#closingResult').textContent=e.message;}};$('#runClosing').onclick=update;await update();}
// Aggiungiamo le sezioni senza cambiare gli altri file della pagina admin.
for(const [key,label] of [['statistics','📊 Statistiche'],['customers','👥 Clienti'],['closing','📒 Chiusura']]){if(!document.querySelector('#nav [data-section="'+key+'"]')){const b=document.createElement('button');b.dataset.section=key;b.textContent=label;$('#nav').append(b);}}
const nav=$('#nav');if(nav){const settingsButton=nav.querySelector('[data-section="settings"]');if(settingsButton)nav.append(settingsButton);}
$('#loginForm').onsubmit=login;$('#nav').querySelectorAll('button').forEach(b=>b.onclick=()=>navigate(b.dataset.section));$('#refresh').onclick=async()=>{await loadBootstrap();await fetchOrders();if(section!=='orders')navigate(section);};$('#logout').onclick=async()=>{await api('/api/admin/logout',{method:'POST'});location.reload();};
(async()=>{try{await api('/api/admin/me');await showApp();}catch{$('#login').classList.remove('hidden');}})();
setInterval(async()=>{if(!$('#dashboard').classList.contains('hidden'))await fetchOrders();},12000);

window.addEventListener('pointerdown',()=>{try{const AC=window.AudioContext||window.webkitAudioContext;if(AC){const c=new AC();c.resume().then(()=>c.close()).catch(()=>{});}}catch{}},{once:true});
