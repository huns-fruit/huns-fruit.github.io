window.ParcelCheckout=(()=>{
 const $=id=>document.getElementById(id);
 const q=new URLSearchParams(location.search);
 // 기존 택배 보고서가 지원하는 세 채널만 전달한다. 대기 번호와 주문 흐름은 그대로 둔다.
 const allowedSources=['threads','instagram','navercafe'];
 const tagged=allowedSources.includes(q.get('utm_source')) ? q.get('utm_source') : null;
 let capture;
 try{capture=window.HunineSource.capture();}catch{}
 function parcelSource(){
  // 공지 시행 전과 시각 확인 실패 시 기존 택배 링크 처리만 유지한다.
  try{
   const value=window.HunineSource.current();
   if(!value)return tagged;
   const code=window.HunineSource.parse(value).code;
   return allowedSources.includes(code) ? code : null;
  }catch{return tagged;}
 }
 const apple='7c1ba280-6048-4a13-a797-f2d9314dc13f';
 // 배송비 전환과 송장 처리에 쓰이는 서버 상품명은 그대로 둔다.
 const appleName='가정용 경산 부사사과';
 function displayName(o){
  return o.sku===apple && o.item==='경산 부사사과' && o.spec==='3kg · 국내산(경북 경산)' ? appleName : o.item;
 }
 const direct=q.get('product')==='gyeongsan-fuji-3kg';
 const call=(op,x={})=>sbRpc('retail_parcel_checkout_v6',{op,x},15000);
 const key='parcel6-'+new Date(Date.now()+32400000).toISOString().slice(0,10);
 let sid=null,session,info,timer,waiting=false;
 try{sid=sessionStorage.getItem(key)}catch{}
 const visit=()=>{
  // 상품 목록이 시간 확인보다 먼저 도착할 수 있다. 통계가 늦어도 접수는 진행한다.
  if(!session)session=(capture ? Promise.race([capture,new Promise(resolve=>setTimeout(resolve,300))]) : Promise.resolve())
  .catch(()=>{}).then(()=>call('visit',{sid,source:parcelSource()})).then(r=>{
   if(!r.sid){session=null;return null;}
   sid=r.sid;try{sessionStorage.setItem(key,sid)}catch{}return sid;
  }).catch(()=>{session=null;return null;});
  return session;
 };
 const queue=$('queue6');
 function state(r){
  clearTimeout(timer);waiting=r.code==='waiting';
  const label=waiting?(r.ahead?'앞에 '+r.ahead+'팀이 기다리고 있어요.':'다음 접수 자리를 기다리고 있어요.'):
    ({turn:'주문할 차례예요. 금액을 확인하고 주문 버튼을 다시 눌러 주세요.',stock:'품절됐어요.',closed:'접수가 종료됐어요.',done:'이미 접수됐어요.',expired:'순서가 만료됐어요. 다시 접수해 주세요.'})[r.code];
  queue.hidden=!label;
  queue.textContent=(label||'')+(waiting?' 이 화면에서 순서를 확인해 주세요. 재고 확보와 결제는 아직이에요.':'');
  if(waiting&&!document.hidden)timer=setTimeout(poll,Math.min(25000,8000+1000*r.ahead));
 }
 async function poll(){
  if(!waiting||document.hidden)return;
  try{const r=await call('poll',{sid});if(waiting)state(r);}catch{if(waiting)timer=setTimeout(poll,20000);}
 }
 document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden)poll()});
 async function list(){
  const r=await sbRpc('retail_parcel_catalog_v4',{},5500);
  if(r?.enabled&&Array.isArray(r.offers)){
   if(direct)r.offers=r.offers.filter(o=>o.sku===apple);
   if(r.offers.length){
    visit();
    if(!info)info=call('info').then(d=>d.ship).catch(()=>null);
    info.then(date=>{$('ship6').hidden=false;$('ship6').textContent=date?'지금 결제 확인 시 '+date+' 출고 예정 · 평일 오후 2시 마감, 공휴일 제외':'결제 전 매장에 출고일을 확인해 주세요.';});
   }
  }
  if(!r?.enabled||!r.offers?.length)$('ship6').hidden=true;
  return r;
 }
 async function submit(p){
  clearTimeout(timer);waiting=false;queue.hidden=true;
  if(!await visit())return {code:'busy'};
  const r=await call('submit',{sid,p});
  if(r.code==='expired'){session=null;sid=null;}
  if(r.code==='waiting')state(r);
  return r;
 }
 if(!q.has('parcelPay')&&direct){
  document.querySelector('h1').textContent=appleName+' 3kg';
  document.title=appleName+' 3kg | 훈이네과일야채 단구점';
 }
 const claims=$('claim6');
 new MutationObserver(()=>{claims.hidden=!$('tracking').querySelector('.waybill b')}).observe($('tracking'),{childList:true,subtree:true});
 claims.onsubmit=async e=>{
  e.preventDefault();
  const btn=claims.querySelector('button'),out=claims.querySelector('output');btn.disabled=true;
  let pic;
  try{
   const f=$('photo6').files[0];
   if(!f||f.size>3000000||!['image/jpeg','image/png','image/webp'].includes(f.type))throw Error();
   pic=await createImageBitmap(f);
   const scale=Math.min(1,1200/Math.max(pic.width,pic.height)),canvas=document.createElement('canvas');
   canvas.width=Math.max(1,Math.round(pic.width*scale));canvas.height=Math.max(1,Math.round(pic.height*scale));
   canvas.getContext('2d').drawImage(pic,0,0,canvas.width,canvas.height);
   const photo=canvas.toDataURL('image/jpeg',.76).split(',')[1];
   if(photo.length>1333332)throw Error();
   const r=await call('claim',{id:$('findId').value.trim(),phone:$('findPhone').value,kind:$('kind6').value,reason:$('why6').value,photo});
   if(!r?.ok)throw Error();
   claims.reset();out.textContent=r.created?'검토 요청을 접수했어요. 교환·환불은 매장 확인 후 진행돼요.':'이미 접수된 요청이 있어요.';
  }catch{out.textContent='주문 정보와 사진 파일을 확인해 주세요.';}
  finally{pic?.close();btn.disabled=false;}
 };
 return {list,submit,displayName};
})();
