'use strict';
window.ParcelTools=(()=>{
 const carriers={
  logen:['로젠택배','https://www.ilogen.com/web/personal/trace.pop/'],
  cj:['CJ대한통운','https://www.cjlogistics.com/ko/tool/parcel/tracking'],
  post:['우체국택배','https://trace.epost.go.kr/xtts/tt/epost/mobile/Trace.jsp'],
  hanjin:['한진택배','https://www.hanjin.com/kor/CMS/DeliveryMgr/WaybillSch.do?mCode=MN029'],
  lotte:['롯데택배','https://www.lottegl.com/mobile/reservation/tracking/index']
 };
 function status(o){
  if(o.delivered_at)return '배송 완료';
  if(o.status==='sent')return '발송 완료';
  if(o.status==='canceled')return o.payment==='refunded'?'카드 취소 완료':'주문 취소';
  return ({reserved:'카드 결제 대기',confirming:'카드 승인 확인 중',refunding:'카드 취소 확인 중',paid:'카드 결제 완료 · 포장 준비'})[o.payment]||
   (o.status==='packing'?'입금 확인 · 포장 준비':'입금 확인 대기');
 }
 function tracking(o){
  const bills=o.waybills?.length?o.waybills:o.waybill?[o.waybill]:[];
  const group=document.createElement('div');
  bills.forEach((waybill,i)=>group.append(labelFor(o.carrier,waybill,bills.length>1?(i+1)+'번 박스 · ':'')));
  return group;
 }
 function labelFor(carrier,waybill,prefix){
  const box=document.createElement('div');box.className='waybill';
  if(!waybill||!Object.hasOwn(carriers,carrier))return box;
  const [name,url]=carriers[carrier],number=document.createElement('b');
  number.textContent=prefix+name+' '+waybill;
  const copy=document.createElement('button');copy.type='button';copy.className='minor';copy.textContent='송장번호 복사';
  copy.onclick=async()=>{try{await navigator.clipboard.writeText(waybill);copy.textContent='복사 완료';}catch{copy.textContent='번호를 길게 눌러 복사하세요';}};
  const link=document.createElement('a');link.href=carrier==='logen'?url+encodeURIComponent(waybill):url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=carrier==='logen'?'로젠 배송조회 ↗':'택배사 배송조회 ↗';
  box.append(number,copy,link);
  return box;
 }
 async function payment(data){
  const r=await fetch(SB_URL+'/functions/v1/parcel-payment',{method:'POST',headers:sbHead(),body:JSON.stringify(data),signal:AbortSignal.timeout(35000)});
  if(!r.ok)throw Error('payment');return r.json();
 }
 return {carriers,status,tracking,payment};
})();
