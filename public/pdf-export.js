// ILEA Resort - report PDF A4 premium, generato interamente nel browser, senza servizi esterni.
function clean(value){
 return String(value??'—').replace(/[–—]/g,'-').replace(/[‘’]/g,"'").replace(/[“”]/g,'"')
  .replace(/·/g,' | ').replace(/[^\x20-\x7e\xa0-\xff€]/g,' ').replace(/[\r\n\t]+/g,' ').replace(/ +/g,' ').trim();
}
function pdfString(s){return clean(s).replace(/[\\()]/g,'\\$&').replace(/€/g,'\\200');}
function shorten(s,n){const v=clean(s);return v.length<=n?v:v.slice(0,n-3)+'...';}
export function buildReportPdf(title,sections,note=''){
 const dark='0.090 0.188 0.153',green='0.135 0.294 0.225',gold='0.705 0.594 0.365',pale='0.945 0.959 0.941',ink='0.118 0.177 0.149',grey='0.435 0.475 0.449',white='1 1 1',border='0.836 0.868 0.835';
 const pages=[];let ops=[],y=0,rowIndex=0;
 function rect(x,py,w,h,color){ops.push(color+' rg '+x+' '+py+' '+w+' '+h+' re f');}
 function line(x1,y1,x2,y2,color=border){ops.push(color+' RG 0.65 w '+x1+' '+y1+' m '+x2+' '+y2+' l S');}
 function label(t,x,py,size=10,bold=false,color=ink){ops.push(color+' rg BT /'+(bold?'F2':'F1')+' '+size+' Tf 1 0 0 1 '+x+' '+py+' Tm ('+pdfString(t)+') Tj ET');}
 function basePage(){
  ops=[];rowIndex=0;
  rect(0,0,595,842,white);rect(0,806,595,36,dark);rect(43,812,4,22,gold);
  label('ILÈA',57,816,15,true,white);label('RESORT   /   CONTROL CENTER',112,818,9,false,'0.81 0.89 0.83');
  rect(43,770,509,1,gold);
  label(shorten(title,68),43,739,17,true,dark);
  label('REPORT GESTIONALE    •    '+new Date().toLocaleDateString('it-IT'),43,718,9,false,grey);
  y=690;
 }
 function finishPage(){pages.push(ops);basePage();}
 function ensure(h){if(y-h<66)finishPage();}
 function heading(text){
  ensure(48);y-=12;rect(43,y-20,509,28,pale);rect(43,y-20,4,28,gold);
  label(shorten(text.toUpperCase(),64),57,y-11,11,true,dark);y-=38;rowIndex=0;
 }
 function row(k,v){
  const key=clean(k),value=clean(v);
  // Separate long data without clipping; a wrapped value is allowed on more than one line.
  const chunks=[];for(let i=0;i<value.length;i+=65)chunks.push(value.slice(i,i+65));if(!chunks.length)chunks.push('-');
  const height=Math.max(26,12+chunks.length*13);ensure(height+2);
  if(rowIndex++%2===0)rect(43,y-height+2,509,height,pale);
  label(shorten(key,43),55,y-15,9,false,ink);
  for(let i=0;i<chunks.length;i++)label(shorten(chunks[i],65),322,y-15-i*13,9,true,dark);
  line(43,y-height+2,552,y-height+2);y-=height;
 }
 function card(x,top,w,h,k,v){
  rect(x,top-h,w,h,pale);rect(x,top-h,3,h,gold);
  label(shorten(k.toUpperCase(),31),x+14,top-23,8,true,grey);
  label(shorten(v,22),x+14,top-55,21,true,dark);
 }
 basePage();
 const first=sections[0]||['Riepilogo',[]];const values=(first[1]||[]).map(([k,v])=>[clean(k),clean(v)]);
 const preferred=/incass|valore ordini|poké ordin|poke ordin|ordini ricev|ordini|totale|pagat|consegna|contanti|carta/i;
 const priority=values.filter(([k])=>preferred.test(k.toLowerCase())).slice(0,4);
 if(priority.length<4){for(const item of values){if(priority.length>=4)break;if(!priority.some(a=>a[0]===item[0]))priority.push(item);}}
 if(priority.length){
  const top=y;
  for(let i=0;i<priority.length;i++){const col=i%2,r=Math.floor(i/2);card(43+col*259,top-r*93,250,81,priority[i][0],priority[i][1]);}
  y=top-Math.ceil(priority.length/2)*93-5;
 }
 for(let s=0;s<sections.length;s++){
  const [sectionTitle,entries]=sections[s];
  heading(sectionTitle);
  const items=s===0?entries.filter(([k])=>!priority.some(p=>p[0]===clean(k))):entries;
  if(!items.length){ensure(28);label('I dati principali sono riepilogati nei riquadri iniziali.',54,y-13,9,false,grey);y-=29;}
  else for(const [k,v] of items)row(k,v);
  y-=8;
 }
 if(note){heading('Note e metodo');const words=clean(note).split(' ');let lineText='';for(const word of words){if((lineText+' '+word).length>85){ensure(19);label(lineText,54,y-12,9,false,grey);y-=17;lineText=word;}else lineText+=(lineText?' ':'')+word;}if(lineText){ensure(19);label(lineText,54,y-12,9,false,grey);y-=19;}}
 pages.push(ops);
 // Add footer with page index to each sheet.
 for(let i=0;i<pages.length;i++){
  const p=pages[i];p.push(border+' RG 0.65 w 43 48 m 552 48 l S');
  p.push(grey+' rg BT /F1 8 Tf 1 0 0 1 43 30 Tm ('+pdfString('ILÈA RESORT  |  Documento gestionale, non fiscale')+') Tj ET');
  p.push(grey+' rg BT /F1 8 Tf 1 0 0 1 499 30 Tm ('+pdfString('Pag. '+(i+1)+' / '+pages.length)+') Tj ET');
 }
 const objects=[];const add=x=>(objects.push(x),objects.length);
 const root=add(''),pagesRef=add('');
 const normalFont=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
 const boldFont=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
 const kids=[];
 for(const page of pages){
  const stream=page.join('\n')+'\n';
  const contentId=add('<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream');
  kids.push(add('<< /Type /Page /Parent '+pagesRef+' 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 '+normalFont+' 0 R /F2 '+boldFont+' 0 R >> >> /Contents '+contentId+' 0 R >>'));
 }
 objects[root-1]='<< /Type /Catalog /Pages '+pagesRef+' 0 R >>';
 objects[pagesRef-1]='<< /Type /Pages /Kids [ '+kids.map(id=>id+' 0 R').join(' ')+' ] /Count '+kids.length+' >>';
 let pdf='%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';const offsets=[0];
 for(let i=0;i<objects.length;i++){offsets.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n';}
 const start=pdf.length;pdf+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('');pdf+='trailer\n<< /Size '+(objects.length+1)+' /Root '+root+' 0 R >>\nstartxref\n'+start+'\n%%EOF';
 return Uint8Array.from(pdf,c=>c.charCodeAt(0)&255);
}
export function downloadReportPdf(title,sections,filename,note=''){
 const bytes=buildReportPdf(title,sections,note);
 const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));const a=document.createElement('a');
 a.href=url;a.download=filename;a.style.display='none';document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),120000);
}
