// Store text as inline strings, never formulas. No spreadsheet library in the storefront.
const bytes=s=>new TextEncoder().encode(s);
function zip(entries){
 const parts=[],dir=[];
 let offset=0,length=0;
 function header(...values){
  const data=[];
  for(const x of values){
   const n=Array.isArray(x)?x[0]:x;
   data.push(n&255,(n>>>8)&255);
   if(Array.isArray(x))data.push((n>>>16)&255,(n>>>24)&255);
  }
  return Uint8Array.from(data);
 }
 for(const [name,xml] of Object.entries(entries)){
  const path=bytes(name),body=bytes(xml);
  let crc=-1;
  for(const b of body){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  const fields=[20,0,0,0,33,[~crc],[body.length],[body.length],path.length,0];
  const local=header([0x04034b50],...fields);
  const record=header([0x02014b50],20,...fields,0,0,0,[0],[offset]);
  dir.push(record,path);length+=record.length+path.length;
  parts.push(local,path,body);offset+=local.length+path.length+body.length;
 }
 const n=dir.length/2;
 return new Blob([...parts,...dir,header([0x06054b50],0,0,n,n,[length],[offset],0)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
export function sheet(rows){
 const office='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
 const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
 const rel=(type,target)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+office+'/'+type+'" Target="'+target+'"/></Relationships>';
 const content=[['주문번호','받는 분','전화번호','우편번호','주소','상품','규격','박스','박스당 상품가','박스당 배송비','박스 순번','주문 총 박스 수'],...rows];
 const xml=content.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>'<c r="'+String.fromCharCode(65+j)+(i+1)+'"'+(typeof v==='number'?'><v>'+v+'</v></c>':' t="inlineStr"><is><t>'+String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')+'</t></is></c>')).join('')+'</row>').join('');
 return zip({
  '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
  '_rels/.rels':rel('officeDocument','xl/workbook.xml'),
  'xl/workbook.xml':'<workbook xmlns="'+main+'" xmlns:r="'+office+'"><sheets><sheet name="택배 출고" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels':rel('worksheet','worksheets/sheet1.xml'),
  'xl/worksheets/sheet1.xml':'<worksheet xmlns="'+main+'"><cols><col min="1" max="12" width="24" customWidth="1"/></cols><sheetData>'+xml+'</sheetData></worksheet>'
 });
}
