const JSON_HEADERS={'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const ACTIVE_STATUSES=['pending','accepted','preparing','ready'];
const UNPAID_DELIVERED_SQL="status='completed' AND payment_status='unpaid'";
const MANAGE_STATUSES=['accepted','completed','cancelled','no_show'];
const encode = s => new TextEncoder().encode(s);
const money = cents => (cents/100).toFixed(2).replace('.',',');
function out(data,status=200){return new Response(JSON.stringify(data),{status,headers:JSON_HEADERS});}
function fail(message,status=400){return out({error:message},status);}
function text(x,max=160){return String(x??'').trim().slice(0,max);}
function num(x,min,max,def){const v=Number(x);return Number.isInteger(v)&&v>=min&&v<=max?v:def;}
function parse(s,fallback){try{return JSON.parse(s);}catch{return fallback;}}
function normalizePhone(v){const raw=String(v??'').trim();let digits=raw.replace(/\D/g,'');const international=raw.startsWith('+')||raw.startsWith('00');if(raw.startsWith('00'))digits=digits.slice(2);if(!international){if(digits.length===10&&digits.startsWith('3'))digits='39'+digits;else return '';}return /^\d{9,15}$/.test(digits)?'+'+digits:'';}
function utcNow(){return new Date().toISOString();}
function localParts(d=new Date()){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d);const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return {date:`${p.year}-${p.month}-${p.day}`,time:`${p.hour}:${p.minute}`};}
function nextDay(date,n){const d=new Date(`${date}T12:00:00Z`);d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
function weekday(date){return new Date(`${date}T12:00:00Z`).getUTCDay();}
function minOf(t){const [h,m]=t.split(':').map(Number);return h*60+m;}
function clock(m){return `${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;}
async function settings(db){const {results}=await db.prepare('SELECT key,value FROM settings').all();return Object.fromEntries(results.map(x=>[x.key, x.value]));}
async function catalog(db,admin=false){const cats=(await db.prepare('SELECT * FROM categories ORDER BY sort_order,id').all()).results;const ing=(await db.prepare('SELECT * FROM ingredients ORDER BY sort_order,id').all()).results;const rules=await settings(db);for(const cat of cats)if(cat.selection_mode==='sauce'){cat.included_count=num(rules.sauce_soy_included,0,20,1);cat.extra_cents=num(rules.sauce_extra_cents,0,100000,50);}return cats.filter(c=>admin||c.active).map(c=>({...c,ingredients:ing.filter(i=>i.category_id===c.id&&(admin||i.active)).map(i=>({...i,allergens:parse(i.allergens,[])}))}));}
// Count physical Poké, not tickets. JSON1 is available in Cloudflare D1.
const BOWL_SUM=`COALESCE((SELECT SUM(CAST(json_extract(j.value,'$.quantity') AS INTEGER)) FROM orders occupied, json_each(occupied.items_json) j WHERE occupied.pickup_date=? AND occupied.pickup_time=? AND occupied.status IN ('pending','accepted','preparing','ready')),0)`;
function bowlCount(items){return items.reduce((total,it)=>total+it.quantity,0);}

const BOWL_SUM_EXCL=`COALESCE((SELECT SUM(CAST(json_extract(j.value,'$.quantity') AS INTEGER)) FROM orders occupied,json_each(occupied.items_json) j WHERE occupied.pickup_date=? AND occupied.pickup_time=? AND occupied.status IN ('pending','accepted','preparing','ready') AND occupied.public_id<>?),0)`;
function orderEditChanges(old,now){
 const changes=[],cmp=(a,b)=>JSON.stringify(a)!==JSON.stringify(b);
 const oldTime=old.pickup_date+' '+old.pickup_time,newTime=now.date+' '+now.time;
 if(oldTime!==newTime)changes.push('Data / orario: '+oldTime+' → '+newTime);
 if((old.fulfillment_type||'pickup')!==now.fulfillment_type)changes.push('Modalità: '+(old.fulfillment_type==='delivery'?'Domicilio':'Ritiro')+' → '+(now.fulfillment_type==='delivery'?'Domicilio':'Ritiro'));
 if(old.customer_name!==now.name)changes.push('Nome cliente aggiornato');
 if(old.phone!==now.phone)changes.push('Numero WhatsApp aggiornato');
 if(cmp(parse(old.delivery_address_json,null),now.delivery_address))changes.push('Indirizzo di consegna modificato');
 if((old.notes||'')!==now.notes)changes.push('Note dell’ordine aggiornate');
 const prev=parse(old.items_json,[]),current=now.items;
 for(let i=0;i<Math.max(prev.length,current.length);i++){
  const a=prev[i],b=current[i];
  if(!a){changes.push('Poké '+(i+1)+' aggiunto ('+b.quantity+' porzioni)');continue;}
  if(!b){changes.push('Poké '+(i+1)+' rimosso');continue;}
  if(a.quantity!==b.quantity)changes.push('Poké '+(i+1)+': quantità '+a.quantity+' → '+b.quantity);
  const oldCats=new Map((a.selections||[]).map(x=>[x.id,x]));
  for(const cat of b.selections||[]){
   const left=oldCats.get(cat.id)?.selected||[],right=cat.selected||[];
   const fmt=arr=>arr.map(x=>x.name+(x.quantity>1?' ×'+x.quantity:'')).join(', ')||'nessuno';
   const sig=arr=>arr.map(x=>x.id+':'+x.quantity).sort().join('|');
   if(sig(left)!==sig(right))changes.push('Poké '+(i+1)+' - '+cat.category+': '+fmt(left)+' → '+fmt(right));
  }
 }
 if(Number(old.total_cents)!==now.total_cents)changes.push('Totale: '+(old.total_cents/100).toFixed(2)+' € → '+(now.total_cents/100).toFixed(2)+' €');
 return changes;
}

function slotAcceptable(used,qty,cap,grace,type){return qty>0 && used<cap && (type==='delivery'?used+qty<=cap:used+qty<=cap+grace);}
async function usedBowls(db,date,time,exclude=''){const row=await db.prepare(`SELECT COALESCE(SUM(CAST(json_extract(j.value,'$.quantity') AS INTEGER)),0) AS bowls FROM orders o,json_each(o.items_json) j WHERE o.pickup_date=? AND o.pickup_time=? AND o.status IN ('pending','accepted','preparing','ready') AND o.public_id<>?`).bind(date,time,exclude).first();return Number(row?.bowls||0);}
function customerPhoneKey(v){const raw=String(v||'').trim();let digits=raw.replace(/\D/g,'');if(raw.startsWith('00'))digits=digits.slice(2);if(!raw.startsWith('+')&&!raw.startsWith('00')&&digits.length===10&&digits[0]==='3')digits='39'+digits;return digits.length>=9&&digits.length<=15?digits:'';}
async function ensureCustomerRegistry(db){
 await db.prepare("CREATE TABLE IF NOT EXISTS customer_registry(phone_key TEXT PRIMARY KEY,primary_name TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')))").run();
}
async function primaryCustomerName(db,phone,provided){
 const key=customerPhoneKey(phone),local=key.startsWith('39')?key.slice(2):key;
 if(!key)return text(provided,80);
 await ensureCustomerRegistry(db);
 const existing=await db.prepare("SELECT primary_name FROM customer_registry WHERE phone_key=?").bind(key).first();
 if(existing)return existing.primary_name;
 const first=await db.prepare("SELECT customer_name FROM orders WHERE REPLACE(REPLACE(REPLACE(phone,'+',''),' ',''),'-','') IN (?,?,?) ORDER BY created_at ASC,id ASC LIMIT 1").bind(key,local,'00'+key).first();
 await db.prepare("INSERT OR IGNORE INTO customer_registry(phone_key,primary_name) VALUES(?,?)").bind(key,text(first?.customer_name||provided||'Cliente',80)).run();
 return (await db.prepare("SELECT primary_name FROM customer_registry WHERE phone_key=?").bind(key).first()).primary_name;
}

// Customer recovery is an individual secret tied to the normalized phone, never to a browser.
// The V14 schema is created idempotently if an older D1 Production database was not migrated.
async function ensureRecoverySchema(db){
 await db.prepare(`CREATE TABLE IF NOT EXISTS customer_recovery (
 phone_key TEXT PRIMARY KEY,
 code_hash TEXT NOT NULL,
 code_cipher TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
 )`).run();
}
// Customer recovery is an individual secret tied to the normalized phone, never to a browser.
// The encrypted copy is only returned to an authenticated admin for manual WhatsApp sharing.
function recoveryCode(){
 // 8 caratteri casuali (40 bit), senza 0/O e 1/I: leggibile ma non prevedibile.
 const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
 const bytes=crypto.getRandomValues(new Uint8Array(8));
 const value=[...bytes].map(x=>alphabet[x&31]).join('');
 return 'ILEA-'+value.slice(0,4)+'-'+value.slice(4);
}
function tidyRecoveryCode(v){return text(v,48).toUpperCase().replace(/[^A-Z0-9]/g,'');}
async function recoveryKey(secret){if(!secret||secret.length<32)throw Error('SESSION_SECRET deve contenere almeno 32 caratteri');const digest=await crypto.subtle.digest('SHA-256',encode('ilea-customer-recovery-v1:'+secret));return crypto.subtle.importKey('raw',digest,{name:'AES-GCM'},false,['encrypt','decrypt']);}
async function sealRecovery(code,secret){const iv=crypto.getRandomValues(new Uint8Array(12));const key=await recoveryKey(secret);const enc=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,encode(code));return b64(iv)+'.'+b64(enc);}
function fromB64(s){const str=atob(s.replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(str,c=>c.charCodeAt(0));}
async function openRecovery(cipher,secret){const [v,data]=String(cipher).split('.');const value=await crypto.subtle.decrypt({name:'AES-GCM',iv:fromB64(v)},await recoveryKey(secret),fromB64(data));return new TextDecoder().decode(value);}
async function recoveryDigest(phone,code,secret){return hash('ilea-recovery-check-v1:'+phone+':'+tidyRecoveryCode(code)+':'+secret);}

async function ensureCommunicationSchema(db){
 await db.prepare("CREATE TABLE IF NOT EXISTS order_communications(order_id TEXT PRIMARY KEY,last_confirmed_at TEXT NOT NULL)").run();
}
async function ensurePrintSchema(db){
 await db.prepare(`CREATE TABLE IF NOT EXISTS print_jobs(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','printed','cancelled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  printed_at TEXT,
  snapshot_json TEXT,
  UNIQUE(order_id,revision)
 )`).run();
 const cols=(await db.prepare("PRAGMA table_info(print_jobs)").all()).results;
 if(!cols.some(x=>x.name==='snapshot_json'))await db.prepare("ALTER TABLE print_jobs ADD COLUMN snapshot_json TEXT").run();
}
async function printRevision(o){
 return 'content-'+(await hash([o.items_json,o.pickup_date,o.pickup_time,o.notes,o.total_cents,o.fulfillment_type,o.delivery_address_json].join('|'))).slice(0,28);
}
async function queuePrint(db,id){
 await ensurePrintSchema(db);
 const o=await db.prepare("SELECT * FROM orders WHERE public_id=?").bind(id).first();
 if(!o||!['accepted','preparing','ready','completed'].includes(o.status))return false;
 const revision=await printRevision(o),snapshot=JSON.stringify(orderView(o,true));
 const r=await db.prepare('INSERT OR IGNORE INTO print_jobs(order_id,revision,snapshot_json) VALUES(?,?,?)').bind(id,revision,snapshot).run();
 if(r.meta?.changes)await db.prepare("UPDATE print_jobs SET status='cancelled',updated_at=? WHERE order_id=? AND id<>(SELECT id FROM print_jobs WHERE order_id=? AND revision=?) AND status='queued'").bind(utcNow(),id,id,revision).run();
 return Boolean(r.meta?.changes);
}

function phoneVariants(phone){const key=customerPhoneKey(phone);return {key,local:key.startsWith('39')?key.slice(2):key};}
async function ensureCustomerRecovery(db,phone,secret){
 const key=customerPhoneKey(phone);
 if(!key)throw Error('Numero WhatsApp non valido per il codice personale');
 if(!secret||secret.length<32)throw Error('SESSION_SECRET non configurato per il codice personale');
 await ensureRecoverySchema(db);
 const existing=await db.prepare('SELECT code_cipher FROM customer_recovery WHERE phone_key=?').bind(key).first();
 if(existing)return {created:false};
 const code=recoveryCode(),cipher=await sealRecovery(code,secret);
 const signature=await sign(await recoveryDigest(key,code,secret),secret);
 // INSERT OR IGNORE è atomico: due ordini contemporanei non possono sovrascrivere il codice.
 const r=await db.prepare('INSERT OR IGNORE INTO customer_recovery(phone_key,code_hash,code_cipher) VALUES(?,?,?)').bind(key,signature,cipher).run();
 return {created:Boolean(r.meta?.changes)};
}
async function saveRecoveryForOrder(env,phone){
 try{await ensureCustomerRecovery(env.DB,phone,env.SESSION_SECRET);return true;}
 catch(e){console.error('customer-recovery/order',e);return false;}
}
function makeDeliveryPlan(rows,order,gap,nowMinutes=null){const priority=new Map(order.map((z,i)=>[z.id,Number(z.sort_order??i)]));const sorted=[...rows].sort((a,b)=>a.pickup_time.localeCompare(b.pickup_time)||(priority.get(a.delivery_zone_id)??999)-(priority.get(b.delivery_zone_id)??999)||a.created_at.localeCompare(b.created_at));let prev=-gap;return sorted.map((o,i)=>{const requested=minOf(o.pickup_time);const eta=Math.max(requested,prev+gap,nowMinutes??0);prev=eta;return {...o,estimated_time:clock(eta%1440),next_day:eta>=1440,sequence:i+1,delay_minutes:eta-requested};});}
function mealFor(time){return time<'16:00'?'lunch':'dinner';}
function mealRules(s,time){const lunch=s.lunch_enabled==='true'&&mealFor(time)==='lunch';return {cap:num(lunch?s.lunch_slot_capacity:s.slot_capacity,1,500,20),grace:num(lunch?s.lunch_pickup_grace:s.slot_pickup_grace_bowls,0,10,2),step:num(lunch?s.lunch_slot_minutes:s.slot_minutes,5,120,15),lead:num(lunch?s.lunch_lead_minutes:s.lead_minutes,0,720,30)};}
function serviceRanges(s,date){const day=String(weekday(date)),dinner=parse(s.pickup_schedule,{})[day]||[],lunch=s.lunch_enabled==='true'?(parse(s.lunch_schedule,{})[day]||[]):[];return [...lunch,...dinner].filter(r=>Array.isArray(r)&&r.length===2&&!parse(mealFor(r[0])==='lunch'?s.lunch_closed_dates:s.dinner_closed_dates,[]).includes(date));}
function slotsFor(date,s,counts,editDate=null){const parsed=new Date(date+'T12:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==date)return [];
 const now=localParts(),max=num(s.max_days_ahead,1,60,14),lead=num(s.lead_minutes,0,720,30),min=num(s.slot_minutes,5,120,15),cap=num(s.slot_capacity,1,500,20);
 if((date<now.date&&date!==editDate)||date>nextDay(now.date,max)||parse(s.closed_dates,[]).includes(date)||s.orders_enabled!=='true')return [];
 const blocked=parse(s.blocked_slots,{});const blockedToday=Array.isArray(blocked[date])?blocked[date]:[];
 const daySchedule=serviceRanges(s,date);
 const nowM=minOf(now.time);
 const result=[],seen=new Set();
 for(const range of daySchedule){if(!Array.isArray(range)||range.length!==2||!/^\d\d:\d\d$/.test(range[0])||!/^\d\d:\d\d$/.test(range[1]))continue;
   const rules=mealRules(s,range[0]);for(let m=minOf(range[0]);m<=minOf(range[1]);m+=rules.step){const slot=clock(m);if(seen.has(slot))continue;seen.add(slot);if(date===now.date&&date!==editDate&&m<nowM+rules.lead)continue; const remaining=rules.cap-(counts[slot]||0);if(remaining>0&&!blockedToday.includes(slot))result.push({time:slot,service:mealFor(slot),remaining,capacity:rules.cap,pickup_grace:rules.grace});}
 }
 return result.sort((a,b)=>a.time.localeCompare(b.time));
}
function deliveryWindow(s,service='dinner'){const lunch=service==='lunch'&&s.lunch_enabled==='true',start=lunch?(s.lunch_delivery_start||'09:00'):(s.delivery_order_start||'15:00'),end=lunch?(s.lunch_delivery_end||'11:30'):(s.delivery_order_end||'19:30'),now=localParts().time,enabled=s.delivery_enabled==='true';return {enabled,start,end,open:enabled&&now>=start&&now<=end};}
async function zones(db,all=false){return (await db.prepare(`SELECT id,name,postal_codes,fee_cents,active,sort_order FROM delivery_zones ${all?'':'WHERE active=1'} ORDER BY sort_order,name`).all()).results;}
function validateAddress(raw,zone){if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Indirizzo di consegna mancante');const street=text(raw.street,120),number=text(raw.number,12),zip=text(raw.zip,5),city=text(raw.city,70),bell=text(raw.bell,80),floor=text(raw.floor,30),instructions=text(raw.instructions,200);if(street.length<3||!number||!/^\d{5}$/.test(zip)||city.length<2)throw Error('Compila via, numero civico, CAP e comune per la consegna');const allowed=(zone.postal_codes||'').split(',').map(x=>x.trim()).filter(Boolean);if(allowed.length&&!allowed.includes(zip))throw Error('Il CAP indicato non è servito dalla zona selezionata');return {street,number,zip,city,bell,floor,instructions,zone_name:zone.name};}
async function getSlots(db,date,s,editDate=null){const r=await db.prepare(`SELECT pickup_time,SUM(CAST(json_extract(j.value,'$.quantity') AS INTEGER)) AS qty FROM orders o,json_each(o.items_json) j WHERE o.pickup_date=? AND o.status IN ('pending','accepted','preparing','ready') GROUP BY pickup_time`).bind(date).all();return slotsFor(date,s,Object.fromEntries(r.results.map(x=>[x.pickup_time,Number(x.qty||0)])),editDate);}

async function importKey(secret,use){return crypto.subtle.importKey('raw',encode(secret),{name:'HMAC',hash:'SHA-256'},false,[use]);}
function b64(b){return btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
async function sign(value,secret){const key=await importKey(secret,'sign');return b64(await crypto.subtle.sign('HMAC',key,encode(value)));}
async function verify(value,signature,secret){try{const key=await importKey(secret,'verify');const bytes=Uint8Array.from(atob(signature.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));return await crypto.subtle.verify('HMAC',key,bytes,encode(value));}catch{return false;}}
async function hash(val){return b64(await crypto.subtle.digest('SHA-256',encode(val)));}
async function sessionOk(req,env){if(!env.SESSION_SECRET)return false;const raw=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('ilea_session='))?.split('=')[1];if(!raw)return false;const [stamp,sig]=raw.split('.');if(!stamp||!sig||!/^\d+$/.test(stamp)||Date.now()>Number(stamp)||Number(stamp)>Date.now()+86400000)return false;return verify(stamp,sig,env.SESSION_SECRET);}
function cookie(value,req,age){const secure=new URL(req.url).protocol==='https:'?'; Secure':'';return `ilea_session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`;}
async function body(req){const len=Number(req.headers.get('content-length')||0);if(len>30000)throw Error('Richiesta troppo grande');return await req.json();}
function originOk(req,env){const origin=req.headers.get('origin');if(!origin)return true;return origin===new URL(req.url).origin || (!!env.APP_ORIGIN&&origin===env.APP_ORIGIN);}
function orderView(o,includeContact=false){const r={id:o.public_id,status:o.status,date:o.pickup_date,time:o.pickup_time,items:parse(o.items_json,[]),total_cents:o.total_cents,created_at:o.created_at,whatsapp_sent_at:o.whatsapp_sent_at,payment_status:o.payment_status,fulfillment_type:o.fulfillment_type||'pickup',delivery_zone_id:o.delivery_zone_id||null,delivery_address:parse(o.delivery_address_json,null),delivery_fee_cents:Number(o.delivery_fee_cents||0),delivery_planned_time:o.delivery_planned_time||null,delivery_plan_confirmed_at:o.delivery_plan_confirmed_at||null,updated_at:o.updated_at||null,customer_notified_at:o.customer_notified_at||null,needs_customer_notice:Boolean(o.needs_customer_notice)};if(includeContact){r.customer_name=o.customer_name;r.phone=o.phone;r.notes=o.notes;r.admin_notes=o.admin_notes;r.email_status=o.email_status;}return r;}
function computeItems(items,cats,s){if(!Array.isArray(items)||items.length<1||items.length>12)throw Error('Inserisci da 1 a 12 Poké');let total=0,count=0;const clean=[];
 for(const item of items){const qty=num(item.quantity,1,20,0);if(!qty)throw Error('Quantità non valida');const selections=item.selections;if(!selections||typeof selections!=='object'||Array.isArray(selections))throw Error('Composizione non valida');const result=[];let unit=num(s.base_price_cents,0,100000,1000);
 for(const cat of cats){const raw=selections[cat.id]||[];if(!Array.isArray(raw)||raw.length>100)throw Error('Selezioni non valide');const selected=[],seen=new Set();
 for(const sel of raw){const id=typeof sel==='string'?sel:text(sel?.id,60);const qtySel=typeof sel==='string'?1:Number(sel?.quantity);if(seen.has(id)||!Number.isInteger(qtySel)||qtySel<1||qtySel>(cat.selection_mode==='sauce'?num(s.sauce_max_quantity,1,5,2):10))throw Error('Quantità o ingrediente non valido');seen.add(id);const ingredient=cat.ingredients.find(x=>x.id===id);if(!ingredient||!ingredient.active||!ingredient.available)throw Error('Ingrediente non disponibile: '+id);if(cat.selection_mode==='single'&&qtySel!==1)throw Error('Ogni base può essere selezionata una sola volta');selected.push({id,name:ingredient.name,quantity:qtySel,allergens:ingredient.allergens});}
 if(cat.selection_mode==='single'&&selected.length<1)throw Error('Seleziona almeno una base');
 
 const amount=selected.reduce((n,x)=>n+x.quantity,0);const extra=cat.selection_mode==='sauce'?Math.max(0,amount-Math.min(num(s.sauce_soy_included,0,20,1),selected.find(x=>x.id==='salsa-soia')?.quantity||0))*num(s.sauce_extra_cents,0,100000,50):Math.max(0,amount-cat.included_count)*cat.extra_cents;unit+=extra;result.push({category:cat.name,id:cat.id,selected,extra_cents:extra});}
 if(unit>1000000)throw Error('Prezzo non valido');count+=qty;total+=unit*qty;clean.push({quantity:qty,unit_cents:unit,selections:result});
 }
 if(count>30||total>10000000)throw Error('Ordine troppo grande');return {items:clean,total};}
async function emailNewOrder(env,o){if(!env.RESEND_API_KEY||!env.ORDER_NOTIFY_EMAIL||!env.EMAIL_FROM)return 'not_configured';
 const message=`Nuovo ordine #${o.public_id}\nCliente: ${o.customer_name}\nTelefono: ${o.phone}\n${o.fulfillment_type==='delivery'?'Consegna':'Ritiro'}: ${o.pickup_date} ${o.pickup_time}\n${o.delivery_address||''}\nTotale: €${money(o.total_cents)}\n\nApri il gestionale: ${env.APP_ORIGIN||'il tuo indirizzo sito'}/admin`;
 try{const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'content-type':'application/json'},body:JSON.stringify({from:env.EMAIL_FROM,to:[env.ORDER_NOTIFY_EMAIL],subject:`Nuovo ordine Poké ${o.public_id}`,text:message})});return r.ok?'sent':'failed';}catch{return 'failed';}}
async function imageVersions(db){const rows=(await db.prepare('SELECT slot,updated_at FROM site_images').all()).results;return Object.fromEntries(rows.map(r=>[r.slot,r.updated_at]));}
function socialLink(v,platform){if(!v)return '';let u;try{u=new URL(v)}catch{throw Error('Inserisci un URL completo https:// per '+platform)}if(u.protocol!=='https:'||u.username||u.password)return (()=>{throw Error('Il link social deve usare HTTPS')})();const host=u.hostname.toLowerCase();const valid=platform==='Instagram'?['instagram.com','www.instagram.com']:['facebook.com','www.facebook.com','m.facebook.com','fb.com','www.fb.com'];if(!valid.includes(host))throw Error('Il link '+platform+' deve puntare alla piattaforma corretta');return u.href.slice(0,500);}

async function throttle(req,env,action,limit=12,period=600){
 const ip=req.headers.get('CF-Connecting-IP')||'unknown';const key=await hash([action,ip,env.SESSION_SECRET||''].join(':'));const now=Math.floor(Date.now()/1000);
 await env.DB.prepare('INSERT INTO request_limits(limit_key,hits,reset_at) VALUES(?,1,?) ON CONFLICT(limit_key) DO UPDATE SET hits=CASE WHEN reset_at<? THEN 1 ELSE hits+1 END,reset_at=CASE WHEN reset_at<? THEN excluded.reset_at ELSE reset_at END').bind(key,now+period,now,now).run();
 const row=await env.DB.prepare('SELECT hits FROM request_limits WHERE limit_key=?').bind(key).first();return row.hits<=limit;
}
async function event(db,orderId,type,oldValue,newValue){await db.prepare('INSERT INTO order_events(order_id,event_type,old_value,new_value) VALUES(?,?,?,?)').bind(orderId,type,oldValue??null,newValue??null).run();}
const FALLBACK_ALLERGEN_NOTICE='Gli allergeni devono essere verificati dal ristorante prima della pubblicazione. In caso di allergie contatta direttamente il locale prima di ordinare.';

async function api(req,env){if(!env.DB)return fail('Database non collegato',503);const url=new URL(req.url),p=url.pathname,m=req.method;
 if(!['GET','HEAD','OPTIONS'].includes(m)&&!originOk(req,env))return fail('Origine non autorizzata',403);
 if(p==='/api/public/image'&&m==='GET'){
   const slot=url.searchParams.get('slot');if(!['logo','hero','secondary'].includes(slot))return fail('Immagine non valida',400);
   const img=await env.DB.prepare('SELECT mime,data_base64 FROM site_images WHERE slot=?').bind(slot).first();
   if(!img){if(slot==='logo'||slot==='hero')return env.ASSETS.fetch(new Request(new URL('/logo.png',url),req));return new Response(null,{status:404});}
   const binary=atob(img.data_base64),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
   return new Response(bytes,{headers:{'content-type':img.mime,'cache-control':'public, max-age=60','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
 }
 if(p==='/api/public/ingredient-image'&&m==='GET'){
   const id=text(url.searchParams.get('id'),70);if(!id)return fail('Ingrediente non valido');
   const img=await env.DB.prepare('SELECT mime,data_base64 FROM ingredient_images WHERE ingredient_id=?').bind(id).first();
   if(!img)return fail('Nessuna immagine personalizzata',404);
   const binary=atob(img.data_base64),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
   return new Response(bytes,{headers:{'content-type':img.mime,'cache-control':'public,max-age=60','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
 }
 if(p==='/api/public/config'&&m==='GET'){const s=await settings(env.DB);const cats=await catalog(env.DB);return out({name:env.RESTAURANT_NAME||'Ilèa Resort',settings:{orders_enabled:s.orders_enabled==='true',base_price_cents:Number(s.base_price_cents),hero_title:s.hero_title,hero_subtitle:s.hero_subtitle,notice:s.notice,restaurant_address:s.restaurant_address,restaurant_phone:s.restaurant_phone,restaurant_email:s.restaurant_email||'',instagram_url:s.instagram_url||'',facebook_url:s.facebook_url||'',image_versions:await imageVersions(env.DB),slot_minutes:Number(s.slot_minutes),slot_capacity:Number(s.slot_capacity),slot_pickup_grace_bowls:Number(s.slot_pickup_grace_bowls||2),max_days_ahead:Number(s.max_days_ahead),sauce_max_quantity:Number(s.sauce_max_quantity)},categories:cats,allergens_review_required:cats.some(c=>c.ingredients.some(i=>!i.allergens.length)),ingredient_image_ids:(await env.DB.prepare('SELECT ingredient_id FROM ingredient_images').all()).results.map(x=>x.ingredient_id),delivery:{...deliveryWindow(s),open:deliveryWindow(s).open||(s.lunch_enabled==='true'&&deliveryWindow(s,'lunch').open)},meal_delivery:{lunch:deliveryWindow(s,'lunch'),dinner:deliveryWindow(s)},lunch_enabled:s.lunch_enabled==='true',delivery_zones:await zones(env.DB),delivery_fee_per_bowl_cents:200});}
 if(p==='/api/public/privacy'&&m==='GET'){
  const s=await settings(env.DB);
  return out({controller:s.privacy_controller||'',contact:s.privacy_contact||'',retention_days:Number(s.privacy_retention_days)||365,enabled:s.privacy_policy_enabled==='true'});
 }
 if(p==='/api/public/slots'&&m==='GET'){const date=url.searchParams.get('date')||'';if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return fail('Data non valida');const s=await settings(env.DB),slots=await getSlots(env.DB,date,s);return out({date,slots:url.searchParams.get('fulfillment')==='delivery'?slots.filter(x=>deliveryWindow(s,x.service).open):slots});}
 if(p==='/api/public/order'&&m==='POST'){if(!await throttle(req,env,'order',8,900))return fail('Troppe richieste. Riprova più tardi.',429);const payload=await body(req),s=await settings(env.DB);if(s.orders_enabled!=='true')return fail('Ordini temporaneamente chiusi',403);if(s.privacy_policy_enabled!=='true'||!s.privacy_controller||!s.privacy_contact)return fail('Informativa privacy da configurare prima di accettare ordini',503);if(payload.privacy_ack!==true)return fail('Leggi l’informativa privacy prima di ordinare');const requestId=text(payload.request_id,36);if(!/^[0-9a-f-]{36}$/i.test(requestId))return fail('Identificativo richiesta non valido');const oldOrder=await env.DB.prepare('SELECT * FROM orders WHERE client_request_id=?').bind(requestId).first();if(oldOrder)return out({...orderView(oldOrder),token:oldOrder.public_token});const name=text(payload.name,80),phone=normalizePhone(payload.phone),date=text(payload.date,10),time=text(payload.time,5),notes=text(payload.notes,400);
 if(name.length<2||!/^\+?[0-9]{8,15}$/.test(phone))return fail('Inserisci nome e numero di telefono validi');
 const canonicalName=await primaryCustomerName(env.DB,phone,name);
 const cs=await catalog(env.DB,true);const {items,total}=computeItems(payload.items,cs.filter(c=>c.active),s);if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^\d{2}:\d{2}$/.test(time))return fail('Orario non valido');
 const type=payload.fulfillment_type==='delivery'?'delivery':'pickup';let zone=null,address=null,fee=0;
 if(type==='delivery'){const win=deliveryWindow(s,mealFor(time));if(!win.open)return fail(`Le consegne a domicilio si possono ordinare solo dalle ${win.start} alle ${win.end}. Puoi scegliere il ritiro al ristorante.`,409);zone=await env.DB.prepare('SELECT * FROM delivery_zones WHERE id=? AND active=1').bind(text(payload.delivery_zone_id,60)).first();if(!zone)return fail('Zona di consegna non disponibile. Seleziona una zona attiva.',409);try{address=validateAddress(payload.delivery_address,zone);}catch(e){return fail(e.message,400);}fee=bowlCount(items)*200;}
 const todaySlots=await getSlots(env.DB,date,s);if(!todaySlots.some(x=>x.time===time))return fail('Orario non più disponibile. Scegline un altro',409);
 // Capacity enforced atomically within D1's statement to prevent concurrent overbooking.
 const publicId=`IP-${crypto.randomUUID().slice(0,8).toUpperCase()}`,token=crypto.randomUUID()+crypto.randomUUID();
 const {cap,grace}=mealRules(s,time),qty=bowlCount(items);
 if(!slotAcceptable(await usedBowls(env.DB,date,time),qty,cap,grace,type))return fail('Lo slot non ha posto per tutti i Poké richiesti. Scegli un altro orario.',409);
 const stmt=env.DB.prepare(`INSERT INTO orders(public_id,public_token,customer_name,phone,pickup_date,pickup_time,notes,items_json,total_cents,client_request_id,fulfillment_type,delivery_zone_id,delivery_address_json,delivery_fee_cents) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${BOWL_SUM} < ? AND ${BOWL_SUM} + ? <= ?`).bind(publicId,token,canonicalName,phone,date,time,notes,JSON.stringify(items),total+fee,requestId,type,zone?.id||null,address?JSON.stringify(address):null,fee,date,time,cap,date,time,qty,type==='delivery'?cap:cap+grace);
 let r;try{r=await stmt.run();}catch(ex){if(String(ex).includes('UNIQUE')){const prior=await env.DB.prepare('SELECT * FROM orders WHERE client_request_id=?').bind(requestId).first();if(prior)return out({id:prior.public_id,token:prior.public_token,status:prior.status,total_cents:prior.total_cents,date:prior.pickup_date,time:prior.pickup_time,fulfillment_type:prior.fulfillment_type||'pickup'});}throw ex;}if(!r.meta.changes)return fail('Questo orario si è appena esaurito. Scegline un altro.',409);
 const recoveryReady=await saveRecoveryForOrder(env,phone);
 await event(env.DB,publicId,'created',null,'pending');const email_status=await emailNewOrder(env,{public_id:publicId,customer_name:canonicalName,phone,pickup_date:date,pickup_time:time,total_cents:total+fee,fulfillment_type:type,delivery_address:address?`${address.street} ${address.number}, ${address.zip} ${address.city} (${zone.name})`:''});await env.DB.prepare('UPDATE orders SET email_status=? WHERE public_id=?').bind(email_status,publicId).run();return out({id:publicId,token,status:'pending',total_cents:total+fee,date,time,fulfillment_type:type,delivery_address:address,recovery_ready:recoveryReady},201);
 }
 if(p==='/api/public/order-status'&&m==='GET'){const id=text(url.searchParams.get('id'),30),token=text(url.searchParams.get('token'),90);const o=await env.DB.prepare('SELECT * FROM orders WHERE public_id=? AND public_token=?').bind(id,token).first();return o?out(orderView(o)):fail('Ordine non trovato',404);}
 if(p==='/api/public/history'&&m==='POST'){
  if(!await throttle(req,env,'history',6,900))return fail('Troppi tentativi. Riprova tra 15 minuti.',429);
  const b=await body(req),phone=normalizePhone(b.phone),code=text(b.code,48);
  if(!phone||!code)return fail('Inserisci il numero WhatsApp e il tuo codice personale.',400);
  const {key,local}=phoneVariants(phone);let authorized=false;
  try{await ensureRecoverySchema(env.DB);}catch{return fail('Archivio codici cliente non disponibile. Controlla il collegamento D1.',503);}
  const record=await env.DB.prepare('SELECT code_hash FROM customer_recovery WHERE phone_key=?').bind(key).first();
  if(record&&env.SESSION_SECRET){const submitted=await recoveryDigest(key,code,env.SESSION_SECRET);authorized=await verify(submitted,record.code_hash,env.SESSION_SECRET);}
  if(!authorized)return fail('Numero o codice personale non valido. Richiedi il codice al ristorante.',403);
  const result=(await env.DB.prepare("SELECT public_id,pickup_date,pickup_time,status,items_json,total_cents FROM orders WHERE REPLACE(REPLACE(REPLACE(phone,'+',''),' ',''),'-','') IN (?,?,?) ORDER BY created_at DESC LIMIT 100").bind(key,local,'00'+key).all()).results;
  const owner=await primaryCustomerName(env.DB,phone,'Cliente');
  return out({customer_name:owner,phone:'+'+key,orders:result.map(o=>({id:o.public_id,date:o.pickup_date,time:o.pickup_time,status:o.status,items:parse(o.items_json,[]),total_cents:o.total_cents}))});
 }
 if(p==='/api/admin/login'&&m==='POST'){if(!env.ADMIN_PASSWORD||!env.SESSION_SECRET||env.SESSION_SECRET.length<32)return fail('Credenziali admin non configurate',503);const ip=await hash(req.headers.get('CF-Connecting-IP')||'local');const old=await env.DB.prepare('SELECT * FROM login_attempts WHERE ip_hash=?').bind(ip).first();const current=Math.floor(Date.now()/1000);if(old&&old.failures>=5&&current-old.last_failure<900)return fail('Troppi tentativi. Riprova tra 15 minuti.',429);const b=await body(req),candidate=text(b.password,500);if(await hash(candidate)!==await hash(env.ADMIN_PASSWORD)){const n=old&&current-old.last_failure<900?old.failures+1:1;await env.DB.prepare('INSERT INTO login_attempts(ip_hash,failures,last_failure) VALUES(?,?,?) ON CONFLICT(ip_hash) DO UPDATE SET failures=excluded.failures,last_failure=excluded.last_failure').bind(ip,n,current).run();return fail('Password non corretta',401);}await env.DB.prepare('DELETE FROM login_attempts WHERE ip_hash=?').bind(ip).run();const expiry=String(Date.now()+12*3600*1000);const sig=await sign(expiry,env.SESSION_SECRET);const r=out({ok:true});r.headers.set('set-cookie',cookie(`${expiry}.${sig}`,req,43200));return r;}
 if(p.startsWith('/api/admin/')){
  if(!await sessionOk(req,env))return fail('Sessione scaduta. Effettua l’accesso.',401);
  if(p==='/api/admin/me'&&m==='GET')return out({ok:true});
  if(p==='/api/admin/logout'&&m==='POST'){const r=out({ok:true});r.headers.set('set-cookie',cookie('',req,0));return r;}
  if(p==='/api/admin/bootstrap'&&m==='GET'){return out({settings:await settings(env.DB),categories:await catalog(env.DB,true),image_versions:await imageVersions(env.DB),ingredient_image_ids:(await env.DB.prepare('SELECT ingredient_id FROM ingredient_images').all()).results.map(x=>x.ingredient_id),delivery_zones:await zones(env.DB,true)});}
  if(p==='/api/admin/calendar-summary'&&m==='GET'){
    const from=text(url.searchParams.get('from'),10),to=text(url.searchParams.get('to'),10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||to<from||((new Date(to)-new Date(from))/86400000)>45)return fail('Intervallo non valido');
    const rows=(await env.DB.prepare(`SELECT pickup_date AS date,pickup_time AS time,status,COUNT(*) AS qty, SUM(COALESCE((SELECT SUM(CAST(json_extract(j.value,'$.quantity') AS INTEGER)) FROM json_each(orders.items_json) j),0)) AS bowls, SUM(total_cents) AS total FROM orders WHERE pickup_date BETWEEN ? AND ? GROUP BY pickup_date,pickup_time,status ORDER BY pickup_date,pickup_time`).bind(from,to).all()).results;
    return out({rows,blocked:parse((await settings(env.DB)).blocked_slots,{})});
  }
  if(p==='/api/admin/manual-slots'&&m==='GET'){
    const date=url.searchParams.get('date')||'';
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return fail('Data non valida');
    const settingsAdmin={...(await settings(env.DB)),orders_enabled:'true'};
    const id=url.searchParams.get('order_id');let editDate=null;if(id){const order=await env.DB.prepare('SELECT pickup_date,status FROM orders WHERE public_id=?').bind(id).first();if(!order||!ACTIVE_STATUSES.includes(order.status))return fail('Ordine non modificabile',409);editDate=order.pickup_date;}return out({date,slots:await getSlots(env.DB,date,settingsAdmin,editDate)});
  }
  if(p==='/api/admin/manual-order'&&m==='POST'){
    const b=await body(req),s=await settings(env.DB),name=text(b.name,80),phone=normalizePhone(b.phone),d=text(b.date,10),t=text(b.time,5),notes=text(b.notes,400);
    if(name.length<2||!/^\+?[0-9]{8,15}$/.test(phone))return fail('Nome o telefono non valido');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)||d<localParts().date||d>nextDay(localParts().date,60))return fail('Data o ora non valida');
    // L'ordine manuale rispetta sempre il calendario e gli slot effettivamente disponibili.
    // Non dipende dall'interruttore degli ordini online.
    const allowed=await getSlots(env.DB,d,{...s,orders_enabled:'true'});
    if(!allowed.some(slot=>slot.time===t))return fail('Orario non disponibile o fuori dal calendario del ristorante',409);
    const {items,total}=computeItems(b.items,(await catalog(env.DB,true)).filter(c=>c.active),s);
    const type=b.fulfillment_type==='delivery'?'delivery':'pickup';let zone=null,address=null,fee=0;
    if(type==='delivery'){zone=await env.DB.prepare('SELECT * FROM delivery_zones WHERE id=? AND active=1').bind(text(b.delivery_zone_id,60)).first();if(!zone)return fail('Zona di consegna non disponibile',409);try{address=validateAddress(b.delivery_address,zone);}catch(e){return fail(e.message,400);}fee=bowlCount(items)*200;}
    const canonicalName=await primaryCustomerName(env.DB,phone,name);
    const id=`IP-${crypto.randomUUID().slice(0,8).toUpperCase()}`;
    const {cap,grace}=mealRules(s,t),qty=bowlCount(items);
    if(!slotAcceptable(await usedBowls(env.DB,d,t),qty,cap,grace,type))return fail('Poké richiesti superiori alla capacità dello slot',409);
    const r=await env.DB.prepare(`INSERT INTO orders(public_id,public_token,customer_name,phone,pickup_date,pickup_time,notes,items_json,total_cents,status,email_status,fulfillment_type,delivery_zone_id,delivery_address_json,delivery_fee_cents) SELECT ?,?,?,?,?,?,?,?,?,'accepted','manual',?,?,?,? WHERE ${BOWL_SUM} < ? AND ${BOWL_SUM} + ? <= ?`).bind(id,crypto.randomUUID()+crypto.randomUUID(),canonicalName,phone,d,t,notes,JSON.stringify(items),total+fee,type,zone?.id||null,address?JSON.stringify(address):null,fee,d,t,cap,d,t,qty,type==='delivery'?cap:cap+grace).run();
    if(!r.meta.changes)return fail('Lo slot ha raggiunto la capienza prevista',409);const recoveryReady=await saveRecoveryForOrder(env,phone);await event(env.DB,id,'created',null,'accepted');
    try{if(s.print_queue_on_accept!=='false')await queuePrint(env.DB,id);}catch(e){console.error('print/manual-order-queue',e);}
    return out({ok:true,id,total_cents:total+fee,fulfillment_type:type,recovery_ready:recoveryReady},201);
  }
  if(p==='/api/admin/delivery-zone'&&m==='POST'){
    const b=await body(req),name=text(b.name,70),id=text(b.id,60),fee=num(b.fee_cents,0,30000,-1),codes=text(b.postal_codes,140).replace(/\s/g,'');
    if(name.length<2||fee<0||codes&&!/^(\d{5})(,\d{5})*$/.test(codes))return fail('Zona, costo o CAP non validi');
    try{if(id){const old=await env.DB.prepare('SELECT id FROM delivery_zones WHERE id=?').bind(id).first();if(!old)return fail('Zona non trovata',404);await env.DB.prepare('UPDATE delivery_zones SET name=?,postal_codes=?,fee_cents=?,active=?,sort_order=? WHERE id=?').bind(name,codes,fee,b.active===false?0:1,num(b.sort_order,0,999,Number((await env.DB.prepare('SELECT sort_order FROM delivery_zones WHERE id=?').bind(id).first()).sort_order)),id).run();}else{await env.DB.prepare('INSERT INTO delivery_zones(id,name,postal_codes,fee_cents,active,sort_order) VALUES(?,?,?,?,1,(SELECT COALESCE(MAX(sort_order),0)+1 FROM delivery_zones))').bind('dz-'+crypto.randomUUID().slice(0,12),name,codes,fee).run();}}catch(e){if(String(e).includes('UNIQUE'))return fail('Esiste già una zona con questo nome',409);throw e;}
    return out({ok:true,zones:await zones(env.DB,true)});
  }

  if(p==='/api/admin/order-edit'&&m==='POST'){
    const b=await body(req),id=text(b.id,30),revision=text(b.revision,40),s=await settings(env.DB);
    const old=await env.DB.prepare('SELECT * FROM orders WHERE public_id=?').bind(id).first();
    if(!old)return fail('Ordine non trovato',404);
    if(!ACTIVE_STATUSES.includes(old.status))return fail('Gli ordini conclusi o annullati non sono modificabili',409);
    if(!revision||revision!==old.updated_at)return fail('Ordine cambiato da un altro operatore: ricarica prima di modificare.',409);
    const name=text(b.name,80),phone=normalizePhone(b.phone),date=text(b.date,10),time=text(b.time,5),notes=text(b.notes,400);
    if(name.length<2||!phone)return fail('Inserisci nome e numero WhatsApp validi',400);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return fail('Data o orario non valido',400);
    const sameSlot=date===old.pickup_date&&time===old.pickup_time;
    if(!sameSlot){
     if((date<localParts().date&&date!==old.pickup_date)||date>nextDay(localParts().date,60))return fail('La data selezionata è fuori dall’intervallo consentito',409);
     const allowed=await getSlots(env.DB,date,{...s,orders_enabled:'true'},old.pickup_date);
     if(!allowed.some(x=>x.time===time))return fail('La fascia scelta è chiusa, già piena o non disponibile',409);
    }
    const {items,total}=computeItems(b.items,(await catalog(env.DB,true)).filter(x=>x.active),s);
    const type=b.fulfillment_type==='delivery'?'delivery':'pickup';
    let zone=null,address=null,fee=0;
    if(type==='delivery'){
     zone=await env.DB.prepare('SELECT * FROM delivery_zones WHERE id=? AND active=1').bind(text(b.delivery_zone_id,60)).first();
     if(!zone)return fail('Zona di consegna non disponibile',409);
     try{address=validateAddress(b.delivery_address,zone);}catch(e){return fail(e.message,400);}
     fee=bowlCount(items)*200;
    }
    const qty=bowlCount(items),oldQty=bowlCount(parse(old.items_json,[])),{cap,grace}=mealRules(s,time);
    const unchangedLoad=sameSlot&&qty<=oldQty&&type===(old.fulfillment_type||'pickup');
    if(!unchangedLoad&&!slotAcceptable(await usedBowls(env.DB,date,time,id),qty,cap,grace,type))return fail('La fascia non contiene abbastanza posti Poké per questa modifica',409);
    const updated={date,time,name,phone,notes,items,fulfillment_type:type,delivery_address:address,total_cents:total+fee};
    const changes=orderEditChanges(old,updated);
    if(!changes.length)return out({ok:true,unchanged:true,order:orderView(old,true)});
    const stamp=utcNow();
    const update=env.DB.prepare(`UPDATE orders SET customer_name=?,phone=?,pickup_date=?,pickup_time=?,notes=?,items_json=?,total_cents=?,fulfillment_type=?,delivery_zone_id=?,delivery_address_json=?,delivery_fee_cents=?,delivery_planned_time=NULL,delivery_plan_confirmed_at=NULL,updated_at=? WHERE public_id=? AND updated_at=? AND status IN ('pending','accepted','preparing','ready') AND (?=1 OR ( ${BOWL_SUM_EXCL} < ? AND ${BOWL_SUM_EXCL} + ? <= ? ))`).bind(name,phone,date,time,notes,JSON.stringify(items),total+fee,type,zone?.id||null,address?JSON.stringify(address):null,fee,stamp,id,revision,unchangedLoad?1:0,date,time,id,cap,date,time,id,qty,type==='delivery'?cap:cap+grace);
    const audit=env.DB.prepare("INSERT INTO order_events(order_id,event_type,old_value,new_value) SELECT ?,'order_edited',?,? FROM orders WHERE public_id=? AND updated_at=?").bind(id,JSON.stringify({date:old.pickup_date,time:old.pickup_time,total_cents:old.total_cents,items:parse(old.items_json,[])}),JSON.stringify({changes,updated_at:stamp}),id,stamp);
    const results=await env.DB.batch([update,audit]);
    if(results[0].meta?.changes!==1)return fail('L’ordine o la disponibilità sono cambiati: aggiorna la pagina e riprova.',409);
    if(phone!==old.phone)await saveRecoveryForOrder(env,phone);
    try{if((await settings(env.DB)).print_queue_on_accept!=='false'&&old.status!=='pending')await queuePrint(env.DB,id);}catch(e){console.error('print/edit-queue',e);}
    return out({ok:true,changes,order:orderView(await env.DB.prepare('SELECT * FROM orders WHERE public_id=?').bind(id).first(),true)});
  }
  if(p==='/api/admin/order-communication-confirm'&&m==='POST'){
    const b=await body(req),id=text(b.id,30);
    if(!await env.DB.prepare('SELECT public_id FROM orders WHERE public_id=?').bind(id).first())return fail('Ordine non trovato',404);
    await ensureCommunicationSchema(env.DB);
    const notifiedAt=utcNow();
    await env.DB.prepare("INSERT INTO order_communications(order_id,last_confirmed_at) VALUES(?,?) ON CONFLICT(order_id) DO UPDATE SET last_confirmed_at=excluded.last_confirmed_at").bind(id,notifiedAt).run();
    await event(env.DB,id,'customer_notified',null,'WhatsApp: conferma manuale operatore');
    return out({ok:true,notified_at:notifiedAt});
  }
  if(p==='/api/admin/order-changes'&&m==='GET'){
    const id=text(url.searchParams.get('id'),30),o=await env.DB.prepare('SELECT public_id FROM orders WHERE public_id=?').bind(id).first();
    if(!o)return fail('Ordine non trovato',404);
    await ensureCommunicationSchema(env.DB);
    const ack=await env.DB.prepare('SELECT last_confirmed_at FROM order_communications WHERE order_id=?').bind(id).first();
    const rows=(await env.DB.prepare("SELECT event_type,old_value,new_value,created_at FROM order_events WHERE order_id=? AND event_type IN ('order_edited','rescheduled','delivery_route_set') AND (? IS NULL OR created_at>?) ORDER BY id ASC LIMIT 40").bind(id,ack?.last_confirmed_at||null,ack?.last_confirmed_at||null).all()).results;
    const changes=[];
    for(const ev of rows){
      if(ev.event_type==='order_edited'){const p=parse(ev.new_value,{});for(const line of p.changes||[])changes.push(text(line,240));}
      else changes.push('Orario aggiornato: '+text(ev.old_value,40)+' → '+text(ev.new_value,40));
    }
    return out({changes:changes.slice(-35),has_changes:changes.length>0});
  }

  if(p==='/api/admin/order-reschedule'&&m==='POST'){
    const b=await body(req),id=text(b.id,30),d=text(b.date,10),t=text(b.time,5),s=await settings(env.DB);if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t))return fail('Data o orario non valido');
    const o=await env.DB.prepare('SELECT * FROM orders WHERE public_id=?').bind(id).first();if(!o)return fail('Ordine non trovato',404);if(!ACTIVE_STATUSES.includes(o.status))return fail('Puoi cambiare l’orario solo a ordini ancora aperti',409);
    if(d===o.pickup_date&&t===o.pickup_time)return out({ok:true});
    const target=await getSlots(env.DB,d,{...s,orders_enabled:'true'},o.pickup_date);if(!target.some(x=>x.time===t))return fail('La fascia selezionata non è disponibile o è fuori orario',409);
    const {cap,grace}=mealRules(s,t),qty=bowlCount(parse(o.items_json,[]));
    if(!slotAcceptable(await usedBowls(env.DB,d,t,id),qty,cap,grace,o.fulfillment_type||'pickup'))return fail('Lo slot non contiene abbastanza posti Poké',409);
    const r=await env.DB.prepare(`UPDATE orders SET pickup_date=?,pickup_time=?,updated_at=? WHERE public_id=? AND status IN ('pending','accepted','preparing','ready') AND ${BOWL_SUM} < ? AND ${BOWL_SUM} + ? <= ?`).bind(d,t,utcNow(),id,d,t,cap,d,t,qty,(o.fulfillment_type==='delivery'?cap:cap+grace)).run();
    if(!r.meta.changes)return fail('Slot occupato o ordine già aggiornato',409);await event(env.DB,id,'rescheduled',o.pickup_date+' '+o.pickup_time,d+' '+t);return out({ok:true});
  }
  if(p==='/api/admin/delivery-plan'&&m==='GET'){
    const date=text(url.searchParams.get('date'),10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return fail('Data non valida');
    const s=await settings(env.DB),gap=num(s.delivery_gap_minutes,5,60,15),allZones=await zones(env.DB,true);
    const rows=(await env.DB.prepare(`SELECT public_id,customer_name,phone,pickup_date,pickup_time,delivery_zone_id,delivery_address_json,delivery_planned_time,delivery_plan_confirmed_at,status,created_at,items_json FROM orders WHERE pickup_date=? AND fulfillment_type='delivery' AND status IN ('pending','accepted','preparing','ready') ORDER BY pickup_time,created_at`).bind(date).all()).results;
    const now=localParts(),canConfirm=date===now.date&&now.time>(s.delivery_order_end||'19:30');
    const allApplied=rows.length>0&&rows.every(x=>x.delivery_plan_confirmed_at);
    const partialApplied=rows.some(x=>x.delivery_plan_confirmed_at)&&!allApplied;
    const computed=allApplied?rows.map((r,i)=>({...r,estimated_time:r.pickup_time,sequence:i+1,delay_minutes:0,next_day:false})):
      makeDeliveryPlan(rows,allZones,gap,canConfirm?minOf(now.time):null);
    // Store the source time in an existing event, without changing the D1 schema.
    const previous=allApplied?(await env.DB.prepare(`SELECT order_id,old_value FROM order_events WHERE event_type='delivery_route_set' AND order_id IN (SELECT public_id FROM orders WHERE pickup_date=? AND fulfillment_type='delivery') ORDER BY id DESC`).bind(date).all()).results:[];
    const previousTimes=new Map();for(const x of previous)if(!previousTimes.has(x.order_id))previousTimes.set(x.order_id,x.old_value);
    const plan=computed.map(x=>({id:x.public_id,name:x.customer_name,phone:x.phone,requested_time:previousTimes.get(x.public_id)||x.pickup_time,estimated_time:x.estimated_time,previous_plan:x.delivery_planned_time,confirmed_at:x.delivery_plan_confirmed_at,zone_id:x.delivery_zone_id,zone_name:allZones.find(z=>z.id===x.delivery_zone_id)?.name||'Zona rimossa',address:parse(x.delivery_address_json,{}),bowls:bowlCount(parse(x.items_json,[])),sequence:x.sequence,delay_minutes:allApplied?Math.max(0,minOf(x.estimated_time)-minOf(previousTimes.get(x.public_id)||x.pickup_time)):x.delay_minutes,next_day:x.next_day}));
    // Fingerprint makes the preview explicit; if orders or times change, ask to recalculate.
    const revision=await hash(JSON.stringify(rows.map(x=>[x.public_id,x.pickup_time,x.status,x.delivery_plan_confirmed_at,x.items_json])));
    return out({date,gap,can_confirm:canConfirm&&!allApplied&&!partialApplied,already_applied:allApplied,partial_applied:partialApplied,revision,cutoff:s.delivery_order_end||'19:30',plan,warning:'Il piano è una stima operativa: verifica il percorso e comunica ai clienti ogni variazione di orario.'});
  }
  if(p==='/api/admin/delivery-plan'&&m==='POST'){
    const b=await body(req),date=text(b.date,10),now=localParts(),s=await settings(env.DB);
    if(date!==now.date||now.time<=(s.delivery_order_end||'19:30'))return fail('Il giro può essere impostato solo dopo la chiusura degli ordini a domicilio del giorno',409);
    const gap=num(s.delivery_gap_minutes,5,60,15),allZones=await zones(env.DB,true);
    const rows=(await env.DB.prepare(`SELECT public_id,pickup_date,pickup_time,delivery_zone_id,delivery_plan_confirmed_at,status,created_at,items_json FROM orders WHERE pickup_date=? AND fulfillment_type='delivery' AND status IN ('pending','accepted','preparing','ready') ORDER BY pickup_time,created_at`).bind(date).all()).results;
    if(!rows.length)return fail('Nessuna consegna da pianificare',409);
    if(rows.every(x=>x.delivery_plan_confirmed_at))return fail('Questo giro è già stato impostato. Non verranno cambiati di nuovo gli orari.',409);
    if(rows.some(x=>x.delivery_plan_confirmed_at))return fail('Alcuni ordini hanno già un giro impostato. Gestisci gli orari singolarmente prima di creare un nuovo giro.',409);
    const revision=await hash(JSON.stringify(rows.map(x=>[x.public_id,x.pickup_time,x.status,x.delivery_plan_confirmed_at,x.items_json])));
    if(b.revision!==revision)return fail('Gli ordini sono cambiati. Premi Calcola giro e verifica il piano aggiornato.',409);
    const plan=makeDeliveryPlan(rows,allZones,gap,minOf(now.time));
    if(plan.some(x=>x.next_day))return fail('Il giro supera la mezzanotte: modifica gli orari prima di impostarlo.',409);
    const cap=num(s.slot_capacity,1,500,20);
    const group=new Map();for(const x of plan){const qty=bowlCount(parse(x.items_json,[]));group.set(x.estimated_time,(group.get(x.estimated_time)||0)+qty);}
    // Check available bowl capacity against orders not included in this route.
    const ids=new Set(rows.map(x=>x.public_id));
    const otherOrders=(await env.DB.prepare(`SELECT public_id,pickup_time,items_json FROM orders WHERE pickup_date=? AND status IN ('pending','accepted','preparing','ready')`).bind(date).all()).results;
    for(const [time,qty] of group){let other=0;for(const x of otherOrders)if(!ids.has(x.public_id)&&x.pickup_time===time)other+=bowlCount(parse(x.items_json,[]));if(other+qty>cap)return fail(`Lo slot ${time} supera il limite di ${cap} Poké (già prenotati: ${other}; giro: ${qty}). Correggi prima di impostare il giro.`,409);}
    // The planned times are committed in the same transaction as the official times and audit entries.
    const stamp=utcNow(),statements=[];
    for(const x of plan){
      statements.push(env.DB.prepare(`UPDATE orders SET pickup_time=?,delivery_planned_time=?,delivery_plan_confirmed_at=?,updated_at=? WHERE public_id=? AND pickup_date=? AND pickup_time=? AND delivery_plan_confirmed_at IS NULL AND status IN ('pending','accepted','preparing','ready')`).bind(x.estimated_time,x.estimated_time,stamp,stamp,x.public_id,date,x.pickup_time));
      statements.push(env.DB.prepare(`INSERT INTO order_events(order_id,event_type,old_value,new_value) SELECT ?,'delivery_route_set',?,? WHERE (SELECT delivery_plan_confirmed_at FROM orders WHERE public_id=?)=?`).bind(x.public_id,x.pickup_time,x.estimated_time,x.public_id,stamp));
    }
    const results=await env.DB.batch(statements);
    if(results.some((r,i)=>i%2===0&&r.meta?.changes!==1))return fail('Un ordine è cambiato durante il salvataggio: ricontrolla il giro.',409);
    return out({ok:true,count:plan.length,changed:plan.filter(x=>x.estimated_time!==x.pickup_time).length,message:'Giro impostato: orari aggiornati negli ordini, nelle comande e nei messaggi WhatsApp. Avvisa i clienti delle variazioni.'});
  }
  if(p==='/api/admin/stats'&&m==='GET'){
    const from=text(url.searchParams.get('from'),10),to=text(url.searchParams.get('to'),10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||to<from||((new Date(to)-new Date(from))/86400000)>3660)return fail('Periodo non valido');
    const rows=(await env.DB.prepare(`SELECT public_id,pickup_date,pickup_time,status,items_json,total_cents,payment_status,whatsapp_sent_at,created_at,fulfillment_type,delivery_fee_cents,delivery_zone_id,phone FROM orders WHERE pickup_date BETWEEN ? AND ? ORDER BY pickup_date,pickup_time`).bind(from,to).all()).results;
    const today=localParts(),tot={orders:0,bowls:0,requested_cents:0,paid_cents:0,delivered:0,not_delivered:0,pending:0,accepted:0,cancelled:0,rejected:0,uncollected_overdue:0,unpaid_delivered:0,whatsapp_opened:0,no_show:0,excess_cents:0,valid_bowls:0,delivered_bowls:0,unique_customers:0,repeat_customers:0,sauce_extra_cents:0,other_extra_cents:0},days={},ingredients=new Map(),categories={},hours={},customerFrequency=new Map(),extrasByCategory=new Map(),services={pickup:{orders:0,bowls:0,paid_cents:0},delivery:{orders:0,bowls:0,paid_cents:0}},areaStats=new Map(),meals={lunch:{orders:0,bowls:0,paid_cents:0,requested_cents:0},dinner:{orders:0,bowls:0,paid_cents:0,requested_cents:0}};let deliveryFees=0;
    for(const o of rows){const dropped=['cancelled','rejected','no_show'].includes(o.status);const delivered=o.status==='completed';const qty=parse(o.items_json,[]).reduce((n,it)=>n+(Number(it.quantity)||0),0);const meal=meals[mealFor(o.pickup_time)];if(!dropped){meal.orders++;meal.bowls+=qty;meal.requested_cents+=Number(o.total_cents)||0;}if(o.payment_status==='paid')meal.paid_cents+=Number(o.total_cents)||0;tot.orders++;tot.bowls+=qty;if(!dropped)tot.valid_bowls+=qty;if(delivered)tot.delivered_bowls+=qty;const customerKey=customerPhoneKey(o.phone);if(customerKey)customerFrequency.set(customerKey,(customerFrequency.get(customerKey)||0)+1);const kind=o.fulfillment_type==='delivery'?'delivery':'pickup';services[kind].orders++;services[kind].bowls+=qty;if(o.payment_status==='paid')services[kind].paid_cents+=Number(o.total_cents)||0;if(kind==='delivery'){if(!dropped)deliveryFees+=Number(o.delivery_fee_cents)||0;const key=o.delivery_zone_id||'zona-non-specificata';const area=areaStats.get(key)||{zone_id:key,orders:0,bowls:0,paid_cents:0};area.orders++;area.bowls+=qty;if(o.payment_status==='paid')area.paid_cents+=Number(o.total_cents)||0;areaStats.set(key,area);} if(!dropped)tot.requested_cents+=Number(o.total_cents)||0;if(o.payment_status==='paid')tot.paid_cents+=Number(o.total_cents)||0;if(delivered)tot.delivered++;else tot.not_delivered++;if(o.status==='pending')tot.pending++;if(['accepted','preparing','ready'].includes(o.status))tot.accepted++;if(o.status==='cancelled')tot.cancelled++;if(o.status==='no_show')tot.no_show++;if(o.status==='rejected')tot.rejected++;if(delivered&&o.payment_status!=='paid')tot.unpaid_delivered++;if(o.whatsapp_sent_at)tot.whatsapp_opened++;if(!delivered&&!dropped&&(o.pickup_date<today.date||(o.pickup_date===today.date&&o.pickup_time<today.time)))tot.uncollected_overdue++;
       const d=days[o.pickup_date]||{date:o.pickup_date,orders:0,bowls:0,requested_cents:0,paid_cents:0,delivered:0};d.orders++;d.bowls+=qty;if(!dropped)d.requested_cents+=Number(o.total_cents)||0;if(o.payment_status==='paid')d.paid_cents+=Number(o.total_cents)||0;if(delivered)d.delivered++;days[o.pickup_date]=d;
       const hour=o.pickup_time.slice(0,2);hours[hour]=(hours[hour]||0)+1;
       if(!dropped)for(const it of parse(o.items_json,[])){for(const c of it.selections||[]){categories[c.category]=(categories[c.category]||0)+1;const supplement=(Number(c.extra_cents)||0)*(Number(it.quantity)||1);if(c.id==='salse')tot.sauce_extra_cents+=supplement;else tot.other_extra_cents+=supplement;extrasByCategory.set(c.category,(extrasByCategory.get(c.category)||0)+supplement);for(const item of c.selected||[]){const k=item.id||item.name,prev=ingredients.get(k)||{id:k,name:item.name||k,category:c.category,count:0};prev.count+=(Number(item.quantity)||1)*(Number(it.quantity)||1);ingredients.set(k,prev);}}}
    }
    tot.unique_customers=customerFrequency.size;tot.repeat_customers=[...customerFrequency.values()].filter(n=>n>1).length;
    const topIngredients=[...ingredients.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name)).slice(0,25);
    return out({from,to,totals:tot,by_day:Object.values(days).sort((a,b)=>a.date.localeCompare(b.date)),by_hour:Object.entries(hours).sort().map(([hour,count])=>({hour,count})),top_ingredients:topIngredients,by_service:services,by_meal:meals,by_zone:[...areaStats.values()],delivery_fees_charged_cents:deliveryFees,extras_by_category:[...extrasByCategory].map(([category,cents])=>({category,cents})).sort((a,b)=>b.cents-a.cents)});
  }
  if(p==='/api/admin/customer-recovery'&&m==='POST'){
    const b=await body(req),phone=normalizePhone(b.phone);
    if(!phone)return fail('Numero WhatsApp non valido',400);
    // Il codice resta fisso: non è prevista la rigenerazione ordinaria.
    if(b.action==='rotate')return fail('Il codice personale è permanente e non può essere rigenerato dal gestionale.',409);
    const {key,local}=phoneVariants(phone);
    if(!env.SESSION_SECRET||env.SESSION_SECRET.length<32)return fail('Codici cliente non disponibili: configura SESSION_SECRET di almeno 32 caratteri in Cloudflare Pages.',503);
    try{await ensureRecoverySchema(env.DB);}catch(e){console.error('recovery/schema',e);return fail('REC-01: archivio codici D1 non disponibile.',503);}
    let customer;
    try{customer=await env.DB.prepare("SELECT public_id FROM orders WHERE REPLACE(REPLACE(REPLACE(phone,'+',''),' ',''),'-','') IN (?,?,?) LIMIT 1").bind(key,local,'00'+key).first();}
    catch(e){console.error('recovery/customer-lookup',e);return fail('REC-02: errore nella ricerca del cliente in D1.',503);}
    if(!customer)return fail('Cliente senza ordini associati al numero: codice non disponibile',404);
    try{await ensureCustomerRecovery(env.DB,phone,env.SESSION_SECRET);}
    catch(e){console.error('recovery/create',e);return fail('REC-04: impossibile generare o salvare il codice cliente. Controlla Cloudflare D1.',503);}
    let rec;
    try{rec=await env.DB.prepare('SELECT code_cipher FROM customer_recovery WHERE phone_key=?').bind(key).first();}
    catch(e){console.error('recovery/code-lookup',e);return fail('REC-03: impossibile consultare il codice cliente.',503);}
    if(!rec)return fail('REC-05: codice cliente non salvato. Controlla D1.',503);
    try{const code=await openRecovery(rec.code_cipher,env.SESSION_SECRET);return out({phone:'+'+key,code,rotated:false});}
    catch(e){console.error('recovery/code-decrypt',e);return fail('REC-06: codice esistente non decifrabile. Verifica SESSION_SECRET e contatta il supporto.',409);}
  }
  if(p==='/api/admin/customers'&&m==='GET'){
    await ensureCustomerRegistry(env.DB);
    const all=(await env.DB.prepare(`SELECT phone,customer_name,status,payment_status,total_cents,created_at,id FROM orders ORDER BY created_at ASC,id ASC LIMIT 10000`).all()).results;
    const byPhone=new Map();for(const o of all){const key=customerPhoneKey(o.phone);if(!key)continue;let c=byPhone.get(key);if(!c){c={phone:'+'+key,name:o.customer_name,names:[],orders:0,delivered:0,no_show:0,paid_cents:0,last_order:o.created_at};byPhone.set(key,c);}c.orders++;if(o.created_at>c.last_order)c.last_order=o.created_at;if(o.status==='completed')c.delivered++;if(o.status==='no_show')c.no_show++;if(o.payment_status==='paid')c.paid_cents+=Number(o.total_cents||0);if(!c.names.includes(o.customer_name))c.names.push(o.customer_name);}
    const known=(await env.DB.prepare("SELECT phone_key,primary_name FROM customer_registry LIMIT 10000").all()).results;
    const names=new Map(known.map(x=>[x.phone_key,x.primary_name]));
    for(const entry of byPhone.values()){
      if(names.has(customerPhoneKey(entry.phone)))entry.name=names.get(customerPhoneKey(entry.phone));
      else await env.DB.prepare('INSERT OR IGNORE INTO customer_registry(phone_key,primary_name) VALUES(?,?)').bind(customerPhoneKey(entry.phone),entry.name).run();
    }
    return out({customers:[...byPhone.values()].sort((a,b)=>b.last_order.localeCompare(a.last_order)).slice(0,1000),partial:all.length===10000});
  }
  if(p==='/api/admin/customer-detail'&&m==='GET'){
    const key=customerPhoneKey(url.searchParams.get('phone'));
    if(!key)return fail('Numero cliente non valido',400);
    const local=key.startsWith('39')?key.slice(2):key;
    const rows=(await env.DB.prepare("SELECT * FROM orders WHERE REPLACE(REPLACE(REPLACE(phone,'+',''),' ',''),'-','') IN (?,?,?) ORDER BY created_at ASC,id ASC LIMIT 200").bind(key,local,'00'+key).all()).results;
    if(!rows.length)return fail('Nessun ordine associato al numero',404);
    try{await ensureRecoverySchema(env.DB);}catch{return fail('Impossibile inizializzare l’archivio codici cliente in D1.',503);}
    const recovery=await env.DB.prepare('SELECT phone_key FROM customer_recovery WHERE phone_key=?').bind(key).first();
    const primary=await primaryCustomerName(env.DB,'+'+key,rows[0].customer_name);
    return out({phone:'+'+key,name:primary,orders:rows.slice().reverse().map(o=>orderView(o,true)),partial:rows.length===200,has_recovery_code:Boolean(recovery)});
  }
  if(p==='/api/admin/alerts'&&m==='GET'){
    const now=localParts();
    const pending=(await env.DB.prepare("SELECT public_id,customer_name,created_at,pickup_date,pickup_time FROM orders WHERE status='pending' ORDER BY created_at ASC LIMIT 100").all()).results;
    await ensureCommunicationSchema(env.DB);
    const unnotified=(await env.DB.prepare("SELECT o.public_id,o.customer_name FROM orders o LEFT JOIN order_communications cm ON cm.order_id=o.public_id WHERE o.status IN ('pending','accepted','preparing','ready') AND EXISTS(SELECT 1 FROM order_events e WHERE e.order_id=o.public_id AND e.event_type IN ('order_edited','rescheduled','delivery_route_set') AND (cm.last_confirmed_at IS NULL OR e.created_at>cm.last_confirmed_at)) ORDER BY o.public_id LIMIT 100").all()).results;
    const oldPending=pending.filter(x=>Date.now()-Date.parse(x.created_at)>8*60000);
    return out({pending_total:pending.length,pending_older_than_8_min:oldPending.length,pending_ids:oldPending.slice(0,10).map(x=>x.public_id),uncommunicated_changes:unnotified.length,uncommunicated_ids:unnotified.slice(0,10).map(x=>x.public_id),checked_at:now.date+' '+now.time});
  }
  if(p==='/api/admin/operations'&&m==='GET'){
    const date=text(url.searchParams.get('date')||localParts().date,10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return fail('Data operativa non valida',400);
    const rows=(await env.DB.prepare("SELECT * FROM orders WHERE pickup_date=? ORDER BY pickup_time ASC,created_at ASC LIMIT 500").bind(date).all()).results;
    const active=rows.filter(o=>ACTIVE_STATUSES.includes(o.status));
    const unpaidDelivered=await env.DB.prepare('SELECT COUNT(*) AS n FROM orders WHERE '+UNPAID_DELIVERED_SQL).first();
    const used={},pickup=[],delivery=[],now=localParts();
    for(const o of active){const qty=bowlCount(parse(o.items_json,[]));used[o.pickup_time]=(used[o.pickup_time]||0)+qty;const x={...orderView(o,true),bowls:qty,overdue:date<now.date||(date===now.date&&o.pickup_time<now.time)};(o.fulfillment_type==='delivery'?delivery:pickup).push(x);}
    const s=await settings(env.DB),capacity=mealRules(s,'19:00').cap,lunch_capacity=mealRules(s,'12:00').cap;
    return out({date,capacity,lunch_capacity,lunch_enabled:s.lunch_enabled==='true',slots:Object.entries(used).sort(([a],[b])=>a.localeCompare(b)).map(([time,bowls])=>{const cap=mealRules(s,time).cap;return {time,bowls,capacity:cap,remaining:Math.max(0,cap-bowls)};}),pickup,delivery,unpaid_delivered:Number(unpaidDelivered?.n||0),pending:active.filter(x=>x.status==='pending').length,bowls:active.reduce((n,x)=>n+bowlCount(parse(x.items_json,[])),0),overdue:[...pickup,...delivery].filter(x=>x.overdue).length});
  }
  if(p==='/api/admin/events'&&m==='GET'){
    const id=text(url.searchParams.get('id'),30),known=await env.DB.prepare('SELECT public_id FROM orders WHERE public_id=?').bind(id).first();if(!known)return fail('Ordine non trovato',404);
    return out({events:(await env.DB.prepare('SELECT event_type,old_value,new_value,created_at FROM order_events WHERE order_id=? ORDER BY id DESC LIMIT 100').bind(id).all()).results});
  }
  if(p==='/api/admin/daily-close'&&m==='GET'){
    const date=text(url.searchParams.get('date'),10);if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return fail('Data non valida');
    const rows=(await env.DB.prepare('SELECT status,payment_status,total_cents,items_json FROM orders WHERE pickup_date=?').bind(date).all()).results;
    const summary={date,orders:rows.length,bowls:0,delivered:0,no_show:0,cancelled:0,unpaid:0,paid_cents:0};
    for(const o of rows){summary.bowls+=parse(o.items_json,[]).reduce((n,x)=>n+(Number(x.quantity)||0),0);if(o.status==='completed')summary.delivered++;if(o.status==='no_show')summary.no_show++;if(['cancelled','rejected'].includes(o.status))summary.cancelled++;if(o.status==='completed'&&o.payment_status!=='paid')summary.unpaid++;if(o.payment_status==='paid')summary.paid_cents+=o.total_cents;}
    return out(summary);
  }
  if(p==='/api/admin/privacy-cleanup'&&m==='POST'){
    const b=await body(req);if(b.confirm!=='ELIMINA_ORDINI_SCADUTI')return fail('Conferma esplicita richiesta',400);
    const setting=await settings(env.DB),days=num(setting.privacy_retention_days,30,1095,365);
    const cutoff=new Date(Date.now()-days*86400000).toISOString();
    const old=(await env.DB.prepare('SELECT public_id FROM orders WHERE created_at < ? AND status IN ("completed","cancelled","rejected","no_show") LIMIT 300').bind(cutoff).all()).results;
    if(!old.length)return out({deleted:0,older_than:cutoff});
    const ids=old.map(x=>x.public_id);
    await env.DB.batch([...ids.map(id=>env.DB.prepare('DELETE FROM order_events WHERE order_id=?').bind(id)),...ids.map(id=>env.DB.prepare('DELETE FROM orders WHERE public_id=?').bind(id))]);
    return out({deleted:ids.length,older_than:cutoff,more_possible:ids.length===300});
  }
  if(p==='/api/admin/ingredient-image'&&m==='POST'){
    const b=await req.json(),id=text(b.id,70),mime=text(b.mime,50),data=String(b.data||'');
    if(!await env.DB.prepare('SELECT id FROM ingredients WHERE id=?').bind(id).first())return fail('Ingrediente non trovato',404);
    if(!['image/jpeg','image/png','image/webp'].includes(mime)||data.length>450000||data.length<100||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))return fail('Immagine non valida, massimo 320 KB');
    const binary=atob(data);if(binary.length>320000)return fail('Immagine troppo grande');
    const prefix=binary.slice(0,16),ok=mime==='image/jpeg'?prefix.charCodeAt(0)===255&&prefix.charCodeAt(1)===216:mime==='image/png'?prefix.charCodeAt(0)===137&&prefix.slice(1,4)==='PNG':prefix.slice(0,4)==='RIFF'&&prefix.slice(8,12)==='WEBP';
    if(!ok)return fail('Formato file non corrispondente');
    await env.DB.prepare('INSERT INTO ingredient_images(ingredient_id,mime,data_base64,updated_at) VALUES(?,?,?,?) ON CONFLICT(ingredient_id) DO UPDATE SET mime=excluded.mime,data_base64=excluded.data_base64,updated_at=excluded.updated_at').bind(id,mime,data,utcNow()).run();return out({ok:true});
  }
  if(p==='/api/admin/ingredient-image'&&m==='DELETE'){
    const b=await body(req),id=text(b.id,70);await env.DB.prepare('DELETE FROM ingredient_images WHERE ingredient_id=?').bind(id).run();return out({ok:true});
  }
  // Lightweight notification check: all pending IDs, no customer details or historic events.
  if(p==='/api/admin/pending-orders'&&m==='GET'){
    const rows=(await env.DB.prepare("SELECT public_id AS id FROM orders WHERE status='pending' ORDER BY public_id").all()).results;
    return out({orders:rows,total:rows.length});
  }
  if(p==='/api/admin/orders'&&m==='GET'){
    await ensureCommunicationSchema(env.DB);
    const date=url.searchParams.get('date')||localParts().date,filter=url.searchParams.get('filter')||'all',search=text(url.searchParams.get('q')||'',80);
    const page=num(url.searchParams.get('page'),1,100000,1),pageSize=50,values=[];
    let where=' WHERE 1=1';
    if(date!=='all'){where+=' AND pickup_date=?';values.push(date);}
    if(filter==='unpaid_delivered'){where+=' AND '+UNPAID_DELIVERED_SQL;}else if(filter!=='all'){where+=' AND status=?';values.push(filter);}const meal=url.searchParams.get('meal');if(meal==='lunch')where+=" AND pickup_time<'16:00'";else if(meal==='dinner')where+=" AND pickup_time>='16:00'";
    if(search){where+=" AND (customer_name LIKE ? OR phone LIKE ? OR public_id LIKE ? OR delivery_address_json LIKE ?)";values.push(...Array(4).fill('%'+search.replace(/[%_]/g,'')+'%'));}
    const count=await env.DB.prepare('SELECT COUNT(*) AS n FROM orders'+where).bind(...values).first();
    // Select the requested page first; enrich only those rows with communication history.
    const sort="CASE WHEN status='pending' THEN 0 WHEN status IN ('accepted','preparing','ready') THEN 1 ELSE 2 END,pickup_date DESC,pickup_time ASC,created_at ASC,id ASC";
    const rows=(await env.DB.prepare(`WITH page AS (SELECT * FROM orders${where} ORDER BY ${sort} LIMIT ? OFFSET ?) SELECT page.*,cm.last_confirmed_at AS customer_notified_at,EXISTS(SELECT 1 FROM order_events e WHERE e.order_id=page.public_id AND e.event_type IN ('order_edited','rescheduled','delivery_route_set') AND (cm.last_confirmed_at IS NULL OR e.created_at>cm.last_confirmed_at)) AS needs_customer_notice FROM page LEFT JOIN order_communications cm ON cm.order_id=page.public_id ORDER BY ${sort}`).bind(...values,pageSize,(page-1)*pageSize).all()).results;
    return out({orders:rows.map(x=>orderView(x,true)),page,page_size:pageSize,total:Number(count.n||0),pages:Math.max(1,Math.ceil(Number(count.n||0)/pageSize))});
  }

  if(p==='/api/admin/order-detail'&&m==='GET'){
    const id=text(url.searchParams.get('id'),30),o=await env.DB.prepare('SELECT * FROM orders WHERE public_id=?').bind(id).first();
    return o?out({order:orderView(o,true)}):fail('Ordine non trovato',404);
  }
  if(p==='/api/admin/print-queue'&&m==='GET'){
    try{await ensurePrintSchema(env.DB);}catch(e){console.error('print/schema',e);return fail('Archivio stampa D1 non disponibile.',503);}
    const rows=(await env.DB.prepare("SELECT j.id,j.order_id,j.revision,j.status,j.created_at,j.printed_at,j.snapshot_json,o.status AS order_status,o.items_json AS current_items,o.notes AS current_notes,o.fulfillment_type AS current_type,o.delivery_address_json AS current_address,o.customer_name,o.pickup_date,o.pickup_time,o.items_json,o.total_cents FROM print_jobs j JOIN orders o ON o.public_id=j.order_id ORDER BY j.id DESC LIMIT 200").all()).results;
    return out({jobs:await Promise.all(rows.map(async j=>({...j,bowls:bowlCount(parse(j.snapshot_json?parse(j.snapshot_json,{}).items:parse(j.items_json,[]))),stale:j.revision!==await printRevision({items_json:j.current_items,pickup_date:j.pickup_date,pickup_time:j.pickup_time,notes:j.current_notes,total_cents:j.total_cents,fulfillment_type:j.current_type,delivery_address_json:j.current_address}),items_json:undefined,snapshot_json:undefined}))),device_connected:false,device_message:'Nessuna stampante associata. La coda conserva le comande, ma non effettua stampe automatiche.'});
  }
  if(p==='/api/admin/print-snapshot'&&m==='GET'){
    const id=num(url.searchParams.get('job_id'),1,1000000000,0);
    if(!id)return fail('Identificativo stampa non valido',400);
    await ensurePrintSchema(env.DB);
    const row=await env.DB.prepare("SELECT j.status AS print_status,j.revision,j.snapshot_json,o.* FROM print_jobs j JOIN orders o ON o.public_id=j.order_id WHERE j.id=?").bind(id).first();
    if(!row)return fail('Comanda non trovata',404);
    if(row.print_status==='cancelled'||row.revision!==await printRevision(row))return fail('Comanda superata: crea una nuova stampa dall’ordine aggiornato',409);
    if(!row.snapshot_json)return fail('Comanda precedente senza copia salvata. Ristampa dalla scheda ordine.',409);
    return out({order:parse(row.snapshot_json,{})});
  }
  if(p==='/api/admin/print-queue'&&m==='POST'){
    const b=await body(req),id=text(b.id,30);
    if(!await env.DB.prepare('SELECT public_id FROM orders WHERE public_id=?').bind(id).first())return fail('Ordine non trovato',404);
    try{await queuePrint(env.DB,id);}catch(e){console.error('print/queue',e);return fail('Non è stato possibile accodare la comanda in D1.',503);}
    return out({ok:true});
  }
  if(p==='/api/admin/print-job-status'&&m==='POST'){
    const b=await body(req),id=num(b.job_id,1,1000000000,0),status=b.status;
    if(!id||!['printed','queued','cancelled'].includes(status))return fail('Comanda o stato non valido',400);
    await ensurePrintSchema(env.DB);
    const row=await env.DB.prepare('SELECT j.revision,j.status AS print_status,o.* FROM print_jobs j JOIN orders o ON o.public_id=j.order_id WHERE j.id=?').bind(id).first();
    if(!row)return fail('Comanda non trovata',404);
    if(status==='printed'&&(row.print_status==='cancelled'||row.revision!==await printRevision(row)))return fail('Non puoi segnare stampata una comanda superata',409);
    const r=await env.DB.prepare("UPDATE print_jobs SET status=?,printed_at=CASE WHEN ?='printed' THEN ? ELSE NULL END,updated_at=? WHERE id=?").bind(status,status,utcNow(),utcNow(),id).run();
    if(!r.meta?.changes)return fail('Comanda non trovata',404);
    return out({ok:true});
  }
  if(p==='/api/admin/print-settings'&&m==='POST'){
    const b=await body(req),enabled=b.queue_on_accept===true;
    await env.DB.prepare("INSERT INTO settings(key,value) VALUES('print_queue_on_accept',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(enabled?'true':'false').run();
    return out({ok:true,queue_on_accept:enabled});
  }

  if(p==='/api/admin/order-status'&&m==='POST'){
    const b=await body(req),id=text(b.id,30),status=text(b.status,30);
    if(!MANAGE_STATUSES.includes(status))return fail('Stato non valido');
    const old=await env.DB.prepare('SELECT status FROM orders WHERE public_id=?').bind(id).first();if(!old)return fail('Ordine non trovato',404);
    const transitions={pending:['accepted','cancelled'],accepted:['completed','cancelled','no_show'],preparing:['completed','cancelled','no_show'],ready:['completed','cancelled','no_show']};
    if(!(transitions[old.status]||[]).includes(status))return fail('Passaggio di stato non consentito',409);
    const update=await env.DB.prepare('UPDATE orders SET status=?,updated_at=? WHERE public_id=? AND status=?').bind(status,utcNow(),id,old.status).run();
    if(!update.meta.changes)return fail('Ordine modificato contemporaneamente: aggiorna la pagina',409);
    await event(env.DB,id,'status',old.status,status);
    let printQueued=false,printQueueWarning=null;
    if(status==='accepted'){
      try{
        if((await settings(env.DB)).print_queue_on_accept!=='false')printQueued=await queuePrint(env.DB,id);
      }catch(e){console.error('print/accept-queue',e);printQueueWarning='Ordine accettato, ma la comanda non è stata accodata. Verifica Centro stampa.';}
    }
    return out({ok:true,print_queued:printQueued,print_queue_warning:printQueueWarning});
  }
  if(p==='/api/admin/order-payment'&&m==='POST'){const b=await body(req),id=text(b.id,30);const o=await env.DB.prepare('SELECT status FROM orders WHERE public_id=?').bind(id).first();if(!o)return fail('Ordine non trovato',404);if(o.status!=='completed')return fail('Segna prima l’ordine come ritirato');await env.DB.prepare("UPDATE orders SET payment_status='paid',updated_at=? WHERE public_id=?").bind(utcNow(),id).run();await event(env.DB,id,'payment','unpaid','paid');return out({ok:true});}
  if(p==='/api/admin/order-whatsapp'&&m==='POST'){const b=await body(req);const id=text(b.id,30);const o=await env.DB.prepare('SELECT status FROM orders WHERE public_id=?').bind(id).first();if(!o)return fail('Ordine non trovato',404);if(!['accepted','preparing','ready','completed','no_show'].includes(o.status))return fail('Conferma prima l’ordine');await env.DB.prepare('UPDATE orders SET whatsapp_sent_at=?,updated_at=? WHERE public_id=?').bind(utcNow(),id).run();await event(env.DB,id,'whatsapp_opened',null,o.status);return out({ok:true});}
  if(p==='/api/admin/ingredient-reorder'&&m==='POST'){
    const b=await body(req),id=text(b.id,70),targetId=text(b.target_id,70),position=b.position;
    if(!id||!targetId||id===targetId)return fail('Scegli un altro ingrediente come riferimento',400);
    if(position!=='before'&&position!=='after')return fail('Seleziona prima o dopo',400);
    const source=await env.DB.prepare('SELECT category_id FROM ingredients WHERE id=?').bind(id).first();
    const target=await env.DB.prepare('SELECT category_id FROM ingredients WHERE id=?').bind(targetId).first();
    if(!source||!target)return fail('Ingrediente non trovato',404);
    if(source.category_id!==target.category_id)return fail('Puoi spostare un ingrediente soltanto nella stessa categoria',409);
    const current=(await env.DB.prepare('SELECT id FROM ingredients WHERE category_id=? ORDER BY sort_order,id').bind(source.category_id).all()).results.map(x=>x.id);
    if(current.length>500)return fail('Categoria troppo numerosa per il riordino',409);
    const without=current.filter(x=>x!==id);
    const targetIndex=without.indexOf(targetId);
    if(targetIndex<0)return fail('Ingrediente di riferimento non trovato nella categoria',409);
    without.splice(targetIndex+(position==='after'?1:0),0,id);
    if(without.every((x,i)=>x===current[i]))return out({ok:true,unchanged:true});
    // Aggiornamento atomico: tutti gli ingredienti ricevono un ordinamento univoco 1,2,3...
    // Questo stesso sort_order viene già utilizzato da Admin e dalla homepage pubblica.
    const cases=without.map(()=> 'WHEN ? THEN ?').join(' ');
    const sql='UPDATE ingredients SET sort_order=CASE id '+cases+' ELSE sort_order END WHERE category_id=?';
    const args=without.flatMap((x,i)=>[x,i+1]).concat(source.category_id);
    await env.DB.prepare(sql).bind(...args).run();
    return out({ok:true});
  }
  if(p==='/api/admin/ingredient'&&m==='POST'){
    const b=await body(req),id=text(b.id,70),i=await env.DB.prepare('SELECT * FROM ingredients WHERE id=?').bind(id).first();
    if(!i)return fail('Ingrediente non trovato',404);
    const name=text(b.name??i.name,100),category_id=text(b.category_id??i.category_id,60);
    if(!name)return fail('Nome ingrediente obbligatorio');
    if(!await env.DB.prepare('SELECT id FROM categories WHERE id=?').bind(category_id).first())return fail('Categoria non valida');
    const available=b.available===undefined?i.available:(b.available?1:0),active=b.active===undefined?i.active:(b.active?1:0);
    const allergens=b.allergens===undefined?parse(i.allergens,[]):b.allergens;
    if(!Array.isArray(allergens)||allergens.length>20||allergens.some(x=>typeof x!=='string'||x.length>60))return fail('Allergeni non validi');
    await env.DB.prepare('UPDATE ingredients SET name=?,category_id=?,available=?,active=?,allergens=? WHERE id=?').bind(name,category_id,available,active,JSON.stringify(allergens),id).run();
    return out({ok:true});
  }
  if(p==='/api/admin/ingredient-create'&&m==='POST'){
    const b=await body(req),cat=text(b.category_id,60),name=text(b.name,100);
    if(!name)return fail('Inserisci il nome ingrediente');
    if(!await env.DB.prepare('SELECT id FROM categories WHERE id=?').bind(cat).first())return fail('Categoria non valida');
    const allergens=b.allergens??[];
    if(!Array.isArray(allergens)||allergens.length>20||allergens.some(x=>typeof x!=='string'||x.length>60))return fail('Allergeni non validi');
    const duplicate=await env.DB.prepare('SELECT id FROM ingredients WHERE category_id=? AND lower(trim(name))=lower(?)').bind(cat,name).first();
    if(duplicate)return fail('Un ingrediente con questo nome esiste già in questa categoria',409);
    const id=crypto.randomUUID(),available=b.available===false?0:1,active=b.active===false?0:1;
    await env.DB.prepare('INSERT INTO ingredients(id,category_id,name,available,active,allergens,sort_order) VALUES(?,?,?,?,?,?,(SELECT COALESCE(MAX(sort_order),0)+1 FROM ingredients WHERE category_id=?))').bind(id,cat,name,available,active,JSON.stringify(allergens),cat).run();
    return out({ok:true,id},201);
  }
  if(p==='/api/admin/site-image'&&m==='POST'){
    const len=Number(req.headers.get('content-length')||0);if(len>850000)return fail('Immagine troppo grande (massimo 500 KB)',413);
    const b=await req.json(),slot=text(b.slot,30),mime=text(b.mime,60),data=String(b.data||'');
    if(!['logo','hero','secondary'].includes(slot))return fail('Posizione immagine non valida');
    if(!['image/jpeg','image/png','image/webp'].includes(mime)||data.length>700000||data.length<100||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))return fail('Formato o dimensione immagine non validi');
    const binary=atob(data);if(binary.length>500000)return fail('L’immagine supera 500 KB');
    const header=binary.slice(0,16);const ok=mime==='image/jpeg'?header.charCodeAt(0)===255&&header.charCodeAt(1)===216:mime==='image/png'?header.startsWith('\x89PNG'.replace('\x89','\u0089')):header.slice(0,4)==='RIFF'&&header.slice(8,12)==='WEBP';
    if(!ok)return fail('Il file non corrisponde al formato dichiarato');
    const updated=utcNow();await env.DB.prepare('INSERT INTO site_images(slot,mime,data_base64,updated_at) VALUES(?,?,?,?) ON CONFLICT(slot) DO UPDATE SET mime=excluded.mime,data_base64=excluded.data_base64,updated_at=excluded.updated_at').bind(slot,mime,data,updated).run();
    return out({ok:true,version:updated});
  }
  if(p==='/api/admin/site-image'&&m==='DELETE'){
    const b=await body(req),slot=text(b.slot,30);if(!['logo','hero','secondary'].includes(slot))return fail('Posizione non valida');
    await env.DB.prepare('DELETE FROM site_images WHERE slot=?').bind(slot).run();return out({ok:true});
  }
  if(p==='/api/admin/settings'&&m==='POST'){const b=await body(req);const allowed={base_price_cents:[0,100000],slot_minutes:[5,120],slot_capacity:[1,500],slot_pickup_grace_bowls:[0,10],delivery_gap_minutes:[5,60],lead_minutes:[0,720],max_days_ahead:[1,60],sauce_max_quantity:[1,5],lunch_slot_capacity:[1,500],lunch_slot_minutes:[5,120],lunch_pickup_grace:[0,10],lunch_lead_minutes:[0,720]};const strings=['hero_title','hero_subtitle','notice','restaurant_phone','restaurant_address','restaurant_email','whatsapp_message_footer','instagram_url','facebook_url','privacy_controller','privacy_contact'];const updates=[];
   for(const [k,v] of Object.entries(b)){let val;if(Object.hasOwn(allowed,k)){const [min,max]=allowed[k];if(!Number.isInteger(Number(v))||Number(v)<min||Number(v)>max)return fail(`Valore non valido: ${k}`);val=String(v);}else if(k==='privacy_policy_enabled'){val=v===true||v==='true'?'true':'false';}else if(k==='privacy_retention_days'){const days=num(v,30,1095,0);if(!days)return fail('Conservazione dati non valida');val=String(days);}else if(k==='orders_enabled'||k==='delivery_enabled'||k==='lunch_enabled'){val=v===true||v==='true'?'true':'false';}else if(k==='delivery_order_start'||k==='delivery_order_end'||k==='lunch_delivery_start'||k==='lunch_delivery_end'){if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)))return fail('Orario consegne non valido');val=String(v);}else if(strings.includes(k)){val=(k==='instagram_url'?socialLink(text(v,500),'Instagram'):k==='facebook_url'?socialLink(text(v,500),'Facebook'):text(v,500));}else if(k==='blocked_slots'){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length>90)return fail('Blocchi non validi');for(const [d,slots] of Object.entries(v)){if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Array.isArray(slots)||slots.length>100||slots.some(t=>!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)))return fail('Fasce bloccate non valide');}val=JSON.stringify(v);}else if(['closed_dates','lunch_closed_dates','dinner_closed_dates'].includes(k)){if(!Array.isArray(v)||v.length>365||v.some(x=>!/^\d{4}-\d{2}-\d{2}$/.test(x)))return fail('Date chiusura non valide');val=JSON.stringify(v);}else if((k==='pickup_schedule'||k==='lunch_schedule')){if(typeof v!=='object'||v===null||Array.isArray(v))return fail('Orario non valido');for(const ranges of Object.values(v)){if(!Array.isArray(ranges)||ranges.length>5)return fail('Intervalli orari non validi');for(const r of ranges){if(!Array.isArray(r)||r.length!==2||r.some(t=>!/^([01]\d|2[0-3]):[0-5]\d$/.test(t))||minOf(r[0])>minOf(r[1]))return fail('Fasce orarie non valide');}}val=JSON.stringify(v);}else return fail(`Impostazione non modificabile: ${k}`);updates.push([k,val]);}
   const after={...(await settings(env.DB)),...Object.fromEntries(updates)};if((after.lunch_delivery_start||'09:00')>(after.lunch_delivery_end||'11:30'))return fail('Orari domicilio pranzo non validi');if(after.lunch_enabled==='true'){if(Object.values(parse(after.lunch_schedule,{})).flat().some(r=>r[0]>='16:00'||r[1]>='16:00'))return fail('Il pranzo deve terminare prima delle 16:00');if(Object.values(parse(after.pickup_schedule,{})).flat().some(r=>r[0]<'16:00'))return fail('Con il pranzo attivo, configura le fasce cena dalle 16:00 in poi');}if(after.delivery_order_start>after.delivery_order_end)return fail('L’inizio della fascia domicilio deve precedere la fine');if(after.delivery_enabled==='true'&&!(await zones(env.DB)).length)return fail('Attiva almeno una zona di consegna prima di abilitare il domicilio');
   await env.DB.batch(updates.map(([k,v])=>env.DB.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(k,v)));return out({ok:true});}
  if(p==='/api/admin/category'&&m==='POST'){const b=await body(req),id=text(b.id,60);const c=await env.DB.prepare('SELECT * FROM categories WHERE id=?').bind(id).first();if(!c)return fail('Categoria non trovata');const included=num(b.included_count,0,20,-1),extra=num(b.extra_cents,0,100000,-1);if(included<0||extra<0)return fail('Prezzi o quantità non validi');if(c.selection_mode==='single'&&included<1)return fail('La base deve includere almeno una scelta');if(c.selection_mode==='sauce'){await env.DB.batch([['sauce_soy_included',included],['sauce_extra_cents',extra]].map(([k,v])=>env.DB.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(k,String(v))));return out({ok:true});}await env.DB.prepare('UPDATE categories SET included_count=?,extra_cents=? WHERE id=?').bind(included,extra,id).run();return out({ok:true});}
  return fail('Funzione non trovata',404);
 }
 return fail('Percorso non trovato',404);
}
export default {async fetch(req,env){try{const url=new URL(req.url);if(url.pathname.startsWith('/api/')){if(req.method==='OPTIONS')return new Response(null,{status:204});return await api(req,env);}
 if(url.pathname==='/')return env.ASSETS.fetch(new Request(new URL('/index.html',url),req));
 return env.ASSETS.fetch(req);
 }catch(e){console.error('request error',e);return fail(e?.message==='Richiesta troppo grande'?e.message:'Errore interno. Riprova.',500);}}};
