// Loaded only by the local browser harness, before parcel-customer.js.
(()=>{
 const call=window.trafficLab;
 if(!call)return;
 const $=id=>document.getElementById(id);
 const make=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;return e;};
 document.head.append(make('style',`
 #sales{overflow-wrap:anywhere}#sales table{width:100%;font-size:13px;border-collapse:collapse;text-align:right}
 #sales th:first-child,#sales td:first-child{text-align:left}#sales td,#sales th{padding:10px 2px;border-bottom:1px solid #e3ebe1}
 #sales p,#queue p{font-size:13px;color:#49634c}#queue{margin-top:10px;background:#edf6e9;border-radius:10px;padding:14px}
 #queue strong{color:#205631}#sales button{margin:5px 2px}
 `));
 if($('desk')){
  const section=make('section','');section.id='sales';section.className='card';$('orders').before(section);
  const names={threads:'쓰레드',navercafe:'네이버카페',instagram:'인스타',direct:'기타·직접'};
  async function draw(){
   const list=await call('report');
   section.replaceChildren(make('h2','오늘 들어온 손님 · 택배'),make('p','첫 유입 기준 · 결제 확인 후 집계 · 배송비 제외'));
   const table=make('table',''),head=table.insertRow();
   for(const h of ['채널','방문','주문','결제','전환율','상품매출'])head.append(make('th',h));
   for(const r of list){
    const row=table.insertRow();
    for(const value of [names[r.source],r.visits,r.orders,r.paid,r.rate+'%',r.sales.toLocaleString('ko-KR')+'원'])row.insertCell().textContent=value;
   }
   const refresh=make('button','다시 집계');refresh.className='minor';refresh.onclick=draw;
   section.append(table,make('p','취소 '+list.reduce((s,r)=>s+r.canceled,0)+'건 · 결제 배송비 '+list.reduce((s,r)=>s+r.shipping,0).toLocaleString('ko-KR')+'원'),refresh);
  }
  draw();return;
 }
 const q=new URLSearchParams(location.search);
 if(q.has('parcelPay'))return;
 const product=q.get('product'),focus=product==='gyeongsan-fuji-3kg';
 const raw=window.sbRpc;
 const sessionKey='parcel-session-'+new Date(Date.now()+32400000).toISOString().slice(0,10);
 const sid=sessionStorage.getItem(sessionKey)||crypto.randomUUID();
 sessionStorage.setItem(sessionKey,sid);
 const visit=call('visit',{sid,source:q.get('utm_source')});
 if(focus){
  document.title='경산 부사사과 3kg | 훈이네과일야채';
  document.querySelector('h1').textContent='경산 부사사과 3kg';
 }else if(product){
  $('offer').before(make('p','해당 상품 링크를 확인할 수 없어 택배 목록을 보여드려요.'));
 }
 const status=make('div','');status.id='queue';status.hidden=true;status.setAttribute('role','status');$('submit').before(status);
 let timer,waiting=false;
 function update(r){
  clearTimeout(timer);status.hidden=false;
  waiting=r.code==='waiting';
  const title=waiting?(r.ahead?'앞에 '+r.ahead+'팀이 기다리고 있어요':'다음 접수 자리를 기다리고 있어요'):
    ({turn:'주문할 차례예요',expired:'대기 시간이 지났어요',stock:'준비한 수량이 모두 소진됐어요',closed:'현재 접수 중이 아니에요',done:'이미 접수된 주문이에요'})[r.code]||'대기 상태를 다시 확인해 주세요';
  status.replaceChildren(make('strong',title),make('p',waiting?'이 화면에서 순서를 확인해 주세요. 아직 재고가 확보되거나 결제된 상태는 아니에요.':r.code==='turn'?'금액을 확인하고 아래 주문 버튼을 다시 눌러 주세요.':r.code==='expired'?'다시 주문하면 새 순서로 대기해요.':''));
  if(waiting&&!document.hidden)timer=setTimeout(poll,Math.min(25000,7000+1000*r.ahead));
 }
 async function poll(){
  if(!waiting||document.hidden)return;
  try{const state=await call('poll',sid);if(waiting)update(state);}
  catch{if(waiting)timer=setTimeout(poll,20000);}
 }
 document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden)poll()});
 window.sbRpc=async(name,p,...rest)=>{
  if(name==='retail_parcel_catalog_v4'){
   const r=await raw(name,p,...rest);
   if(focus&&r.enabled){
    r.offers=r.offers.filter(o=>o.sku==='7c1ba280-6048-4a13-a797-f2d9314dc13f');
    if(!r.offers.length)document.querySelector('h1').textContent='현재 판매가 종료된 상품입니다';
   }
   return r;
  }
  if(name!=='retail_parcel_request_v4'||p.p_sku!=='7c1ba280-6048-4a13-a797-f2d9314dc13f')return raw(name,p,...rest);
  await visit;
  const r=await call('submit',{sid,p});
  if(r.code==='waiting'){update(r);return {code:'busy'};}
  clearTimeout(timer);waiting=false;status.hidden=true;
  return r;
 };
})();
