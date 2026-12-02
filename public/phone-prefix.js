// Selettore prefisso WhatsApp condiviso tra sito e gestionale.
const PHONE_COUNTRIES=[
 ['39','🇮🇹 Italia'],['41','🇨🇭 Svizzera'],['1','🇺🇸 USA / Canada'],['44','🇬🇧 Regno Unito'],
 ['33','🇫🇷 Francia'],['49','🇩🇪 Germania'],['34','🇪🇸 Spagna'],['43','🇦🇹 Austria'],
 ['355','🇦🇱 Albania'],['40','🇷🇴 Romania'],['48','🇵🇱 Polonia'],['30','🇬🇷 Grecia'],
 ['351','🇵🇹 Portogallo'],['31','🇳🇱 Paesi Bassi'],['32','🇧🇪 Belgio'],['385','🇭🇷 Croazia'],
 ['386','🇸🇮 Slovenia'],['381','🇷🇸 Serbia'],['387','🇧🇦 Bosnia'],['389','🇲🇰 Macedonia del Nord'],
 ['383','🇽🇰 Kosovo'],['382','🇲🇪 Montenegro'],['356','🇲🇹 Malta'],['357','🇨🇾 Cipro'],
 ['420','🇨🇿 Repubblica Ceca'],['421','🇸🇰 Slovacchia'],['36','🇭🇺 Ungheria'],
 ['45','🇩🇰 Danimarca'],['46','🇸🇪 Svezia'],['47','🇳🇴 Norvegia'],['358','🇫🇮 Finlandia'],
 ['353','🇮🇪 Irlanda'],['380','🇺🇦 Ucraina'],['90','🇹🇷 Turchia'],
 ['212','🇲🇦 Marocco'],['216','🇹🇳 Tunisia'],['20','🇪🇬 Egitto'],['213','🇩🇿 Algeria'],
 ['55','🇧🇷 Brasile'],['54','🇦🇷 Argentina'],['52','🇲🇽 Messico'],
 ['61','🇦🇺 Australia'],['64','🇳🇿 Nuova Zelanda'],['91','🇮🇳 India'],['86','🇨🇳 Cina'],
 ['81','🇯🇵 Giappone'],['82','🇰🇷 Corea del Sud'],['971','🇦🇪 Emirati Arabi'],['966','🇸🇦 Arabia Saudita'],
 ['27','🇿🇦 Sudafrica'],['234','🇳🇬 Nigeria'],['254','🇰🇪 Kenya']
];
const countryDigits=v=>String(v||'').replace(/\D/g,'');
export function phonePickerMarkup(id){
 const options=PHONE_COUNTRIES.map(([code,label])=>'<option value="'+code+'"'+(code==='39'?' selected':'')+'>+'+code+' · '+label+'</option>').join('');
 return '<div class="phone-country-field" data-phone-picker="'+id+'">'+
 '<label class="sr-only" for="'+id+'Prefix">Prefisso internazionale</label>'+
 '<select id="'+id+'Prefix" class="phone-prefix-select" aria-label="Prefisso internazionale">'+options+'<option value="other">Altro prefisso…</option></select>'+
 '<input id="'+id+'CustomPrefix" class="phone-custom-prefix hidden" type="tel" inputmode="numeric" placeholder="+..." maxlength="5" aria-label="Altro prefisso internazionale" autocomplete="off">'+
 '<input id="'+id+'" class="phone-local-number" type="tel" inputmode="tel" autocomplete="tel-national" placeholder="Numero WhatsApp" maxlength="20" required aria-label="Numero WhatsApp senza prefisso">'+
 '</div>';
}
export function initPhonePicker(root,id,fullPhone=''){
 const select=root.querySelector('#'+id+'Prefix');
 const custom=root.querySelector('#'+id+'CustomPrefix');
 const input=root.querySelector('#'+id);
 if(!select||!input||!custom)throw Error('Selettore telefono incompleto: '+id);
 const update=()=>{
   const other=select.value==='other';
   custom.classList.toggle('hidden',!other);
   custom.required=other;
 };
 select.onchange=update;
 const raw=String(fullPhone||'').trim();
 if(raw){
  const digits=countryDigits(raw.startsWith('00')?raw.slice(2):raw);
  const known=[...PHONE_COUNTRIES].sort((a,b)=>b[0].length-a[0].length).find(([code])=>digits.startsWith(code)&&digits.length-code.length>=6);
  if(known){
   select.value=known[0];input.value=digits.slice(known[0].length);
  }else if(raw.startsWith('+')||raw.startsWith('00')){
   select.value='other';custom.value='+'+digits.slice(0,Math.min(3,Math.max(1,digits.length-7)));
   input.value=digits.slice(countryDigits(custom.value).length);
  }else{select.value='39';input.value=digits;}
 }
 update();
 return {select,custom,input};
}
export function getPhonePickerValue(root,id){
 const select=root.querySelector('#'+id+'Prefix'),custom=root.querySelector('#'+id+'CustomPrefix'),input=root.querySelector('#'+id);
 const prefix=select?.value==='other'?countryDigits(custom?.value):countryDigits(select?.value);
 let national=countryDigits(input?.value);
 if(!prefix||prefix.length>3||!/^\d{1,3}$/.test(prefix))throw Error('Seleziona un prefisso internazionale valido.');
 // Consenti a chi incolla il numero completo di usare + o 00, ma non duplicare il prefisso.
 const raw=(input?.value||'').trim();
 if(raw.startsWith('+')||raw.startsWith('00')){
  const full=countryDigits(raw.startsWith('00')?raw.slice(2):raw);
  if(!full.startsWith(prefix))throw Error('Il prefisso nel numero non coincide con quello selezionato.');
  national=full.slice(prefix.length);
 }
 if(national.length<6||national.length>14||(prefix+national).length>15)throw Error('Inserisci un numero WhatsApp valido per il prefisso scelto.');
 return '+'+prefix+national;
}
