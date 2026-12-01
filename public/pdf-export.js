// Ilèa Resort: esportazione PDF locale senza librerie e senza inviare dati a servizi esterni.
// Report A4 testuale, multipagina, con righe leggibili e dati completi dell'API.
function safe(value){return String(value??'—').replace(/[\r\n\t]+/g,' ').replace(/\s+/g,' ').replace(/[–—]/g,'-').replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/[^\x20-\x7e\xa0-\xff€]/g,'?');}
function pdfText(str){return safe(str).split('€').map(p=>p.replace(/[\\()]/g,'\\$&')).join('\\200');}
function byteCount(str){return str.length;}
export function buildReportPdf(title,sections,note=''){
 const lines=[{text:title,size:17,bold:true},{text:'ILÈA RESORT · REPORT GESTIONALE',size:10,bold:true},{text:'Generato: '+new Date().toLocaleString('it-IT'),size:9}, {text:'',size:9}];
 for(const [heading,rows] of sections){lines.push({text:heading,size:12,bold:true,spaceBefore:12});if(!rows.length)lines.push({text:'Nessun dato presente.',size:10});for(const [k,v] of rows){const line=safe(k)+'  :  '+safe(v);const max=96;for(let i=0;i<line.length;i+=max)lines.push({text:line.slice(i,i+max),size:9});}}
 if(note){lines.push({text:'',size:9});for(let i=0;i<note.length;i+=94)lines.push({text:note.slice(i,i+94),size:9});}
 const pages=[];let current=[],y=788;for(const entry of lines){const gap=(entry.spaceBefore||0)+Math.max(14,entry.size+6);if(y-gap<48){pages.push(current);current=[];y=788;}y-=gap;current.push({y,...entry});}if(current.length)pages.push(current);
 const objs=[];const add=x=>(objs.push(x),objs.length);const catalog=add(''),pagesObj=add('');const reg=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');const bold=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');const pageIds=[];
 for(const [idx,page] of pages.entries()){
  const ops=['0.11 0.21 0.15 rg'];for(const line of page){ops.push('BT /'+(line.bold?'F2':'F1')+' '+line.size+' Tf 50 '+line.y+' Td ('+pdfText(line.text)+') Tj ET');}
  ops.push('0.4 0.45 0.4 rg','BT /F1 9 Tf 50 30 Td (Ilea Resort - Pagina '+(idx+1)+' / '+pages.length+') Tj ET');
  const body=ops.join('\n')+'\n';const content=add('<< /Length '+byteCount(body)+' >>\nstream\n'+body+'endstream');const pageId=add('<< /Type /Page /Parent '+pagesObj+' 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 '+reg+' 0 R /F2 '+bold+' 0 R >> >> /Contents '+content+' 0 R >>');pageIds.push(pageId);
 }
 objs[catalog-1]='<< /Type /Catalog /Pages '+pagesObj+' 0 R >>';objs[pagesObj-1]='<< /Type /Pages /Kids ['+pageIds.map(id=>id+' 0 R').join(' ')+'] /Count '+pageIds.length+' >>';
 let out='%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';const offsets=[0];for(let i=0;i<objs.length;i++){offsets.push(out.length);out+=(i+1)+' 0 obj\n'+objs[i]+'\nendobj\n';}
 const pos=out.length;out+='xref\n0 '+(objs.length+1)+'\n0000000000 65535 f \n'+offsets.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('');out+='trailer\n<< /Size '+(objs.length+1)+' /Root '+catalog+' 0 R >>\nstartxref\n'+pos+'\n%%EOF';return new Uint8Array([...out].map(c=>c.charCodeAt(0)));
}
export function downloadReportPdf(title,sections,filename,note=''){
 const bytes=buildReportPdf(title,sections,note);const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));const a=document.createElement('a');a.href=url;a.download=filename;a.style.display='none';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),120000);
}
