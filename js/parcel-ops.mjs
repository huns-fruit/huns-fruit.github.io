import {doc} from './parcel-pack.mjs?v=20261211-parcel-v1';
const $=id=>document.getElementById(id);
const api=async(op,x={})=>{
 const r=await sbRpc('retail_parcel_owner_v6',{op,x},15000);
 if(!r?.ok)throw Error('owner');
 return r;
};
function put(root,tag,text){const el=document.createElement(tag);el.textContent=text;root.append(el);return el;}
let epoch=0,timer,previous=null,printing=false;
async function printJob(id){
 const ticket=await api('print',{id});
 const frame=document.createElement('iframe');frame.style.cssText='width:1px;height:1px;position:absolute;left:-100px';
 frame.srcdoc=doc(ticket);
 const ready=new Promise(resolve=>frame.onload=resolve);document.body.append(frame);
 try{await ready;frame.contentWindow.print();}finally{setTimeout(()=>frame.remove(),30000);}
}
async function monitor(section,v){
 const alert=put(section,'div','알림 확인 중');alert.setAttribute('role','status');alert.className='reply';
 const enable=put(section,'button','');enable.className='minor';
 const describe=()=>enable.textContent=printing?'이 화면 자동 인쇄 끄기':'이 화면에서 자동 인쇄 켜기';
 describe();
 enable.onclick=()=>{printing=!printing;describe();};
 put(section,'small',' 화면이 열려 있을 때 새로 포장 대기가 된 주문만 인쇄 요청합니다. 인쇄창 취소 시 포장표 보기에서 다시 출력하세요.');
 async function tick(){
  if(v!==epoch)return;
  try{
   const r=await api('pulse');
   if(v!==epoch)return;
   const events=new Set([...r.events.map(o=>o.id+o.status),...r.claims]);
   if(!previous)alert.textContent=r.active?'택배 알림 확인 중 · 대기 주문 '+r.events.length+'건':'택배 접수 잠금 유지 중';
   else{
    const fresh=r.events.filter(o=>!previous.has(o.id+o.status)),claims=r.claims.filter(id=>!previous.has(id));
    if(fresh.length+claims.length){
     alert.textContent='새 주문·결제 상태 변경 '+fresh.length+'건 / 교환·환불 '+claims.length+'건 · 주문 새로고침으로 확인하세요.';
     document.title='[새 알림] 택배 주문 관리';
     if(printing)for(const o of fresh)if(o.status==='packing'&&printing&&v===epoch){
      try{await printJob(o.id);}catch{alert.textContent+=' 포장표 확인 필요';}
     }
    }
   }
   previous=events;
   if(v===epoch)timer=setTimeout(tick,r.active?20000:120000);
  }catch{alert.textContent='알림 조회 실패 · 다시 로그인하거나 새로고침해 주세요.';if(v===epoch)timer=setTimeout(tick,60000);}
 }
 await tick();
}
function report(section,data){
 const d=put(section,'details','');d.open=true;
 put(d,'summary','오늘의 택배 유입과 결제');
 const rows=data.report;
 const t=put(d,'table','');t.style.cssText='width:100%;text-align:right;font-size:13px';
 const head=t.insertRow();for(const s of ['유입','방문','주문','결제','박스','전환율','상품매출'])head.append(Object.assign(document.createElement('th'),{textContent:s}));
 for(const [source,label] of Object.entries({threads:'쓰레드',navercafe:'네이버카페',instagram:'인스타',direct:'기타'})){
  const r=rows.find(v=>v.source===source)||{visits:0,orders:0,paid:0,sales:0};
  const row=t.insertRow();for(const x of [label,r.visits,r.orders,r.paid,r.boxes??r.paid,(r.visits?Math.round(1000*r.paid/r.visits)/10:0)+'%',Number(r.sales).toLocaleString('ko-KR')+'원'])row.insertCell().textContent=x;
 }
 put(d,'small','오늘 첫 유입 탭 기준 · 배송비 제외 · 취소 '+rows.reduce((s,x)=>s+x.canceled,0)+'건');
}
function zones(section){
 put(section,'p','전국 배송 · 제주 및 도서산간 제외. 로젠 수동 접수 전 추가 운임 지역을 확인하고, 기사님께 인계한 뒤 송장을 등록하세요.');
}
export async function updateDesk(owner){
 const v=++epoch;clearTimeout(timer);$('ops6')?.remove();
 if(!owner){previous=null;printing=false;return;}
 const section=document.createElement('section');section.id='ops6';section.className='card';$('orders').before(section);
 try{
 const data=await api('dashboard');if(v!==epoch)return;
 monitor(section,v);report(section,data);zones(section);
 const call=async(op,x)=>{
  if(op==='dashboard')return {orders:data.orders.map(o=>{
   const c=x[o.id],rate=o.pay_state==='paid'?c?.cardBps:0;
   if(![c?.unit,c?.carrier,c?.box,rate].every(n=>Number.isSafeInteger(n)&&n>=0)||rate>10000)return o;
   const gross=o.price+o.freight,contribution=gross-(c.unit+c.box+c.carrier)*(o.qty??1)-Math.round(gross*rate/10000);
   return {...o,margin:{contribution,percent:Math.round(1000*contribution/gross)/10}};
  })};
  if(op==='sent')return (await api('batch',x)).count;
  if(op==='photo')return (await api('photo',{id:x})).photo;
 };
 put(section,'h2','택배 출고 준비');
 put(section,'p','입금·결제 확인 후 배송 가능한 주문만 선택할 수 있어요.');
 const box=put(section,'details','');put(box,'summary','박스당 비용으로 주문별 예상 이익 계산');
 const costs={};
 for(const [k,t] of Object.entries({unit:'매입 원가 (원)',box:'포장비 (원)',carrier:'계약 운임 (원)',cardBps:'카드 수수료율 (%)'})){
  const v=put(put(box,'label',t),'input','');v.type='number';v.min=0;
  if(k==='cardBps'){v.step='0.01';v.max='100'}
  costs[k]=v;
 }
 const calc=put(box,'button','계산하기');calc.className='minor';
 const items=[];
 for(const o of data.orders.filter(o=>o.ready)){
  const line=put(section,'div','');line.className='line';line.style.marginTop='12px';
  const label=put(line,'label',' '+o.item+' '+o.spec+' × '+(o.qty??1)+'박스 · '+o.id.slice(-6));
  const sel=document.createElement('input');sel.type='checkbox';sel.style.cssText='display:inline;width:auto;margin-right:6px';label.prepend(sel);
  const fields=Array.from({length:o.qty??1},(_,i)=>{
   const num=put(line,'input','');
   num.placeholder=(o.qty>1?(i+1)+'번 박스 · ':'')+'로젠 송장번호 11자리';
   num.setAttribute('aria-label',num.placeholder);num.inputMode='numeric';return num;
  });
  const value=put(line,'small','');items.push({sel,fields,value,id:o.id});
 }
 calc.onclick=async()=>{
  const rates=Object.fromEntries(Object.entries(costs).map(([k,v])=>[k,v.value===''||!v.checkValidity()?null:k==='cardBps'?Math.round(v.valueAsNumber*100):v.valueAsNumber]));
  const r=await call('dashboard',Object.fromEntries(items.map(i=>[i.id,rates])));
  for(const i of items){const m=r.orders.find(o=>o.id===i.id)?.margin;i.value.textContent=m?'예상 이익 '+m.contribution.toLocaleString('ko-KR')+'원 · '+m.percent+'%':'비용 확인 필요';}
 };
 const excel=put(section,'button','선택 주문 엑셀 다운로드');excel.className='minor';
 const sent=put(section,'button','인계한 주문 일괄 발송 처리');sent.className='primary';
 const status=put(section,'output','');status.setAttribute('role','status');
 excel.onclick=async()=>{
  try{
   const orders=items.filter(i=>i.sel.checked).map(({id})=>({id}));
   if(!orders.length||!confirm('받는 분 정보가 포함된 출고 파일입니다. 업무용 기기에 저장할까요?'))return;
   const {sheet}=await import('./parcel-sheet.mjs?v=20261220-boxes');
   const file=sheet((await api('export',orders)).rows);
   const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download='택배-포장대기.xlsx';a.click();
   setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }catch{status.textContent='출고 대상 주문을 확인해 주세요.'}
 };
 sent.onclick=async()=>{
  const rows=items.filter(i=>i.sel.checked).map(i=>({id:i.id,waybills:i.fields.map(f=>f.value.replace(/[ -]/g,''))}));
  const numbers=rows.flatMap(r=>r.waybills);
  if(!rows.length){status.textContent='주문을 선택하세요.';return;}
  if(numbers.some(n=>!/^\d{11}$/.test(n))||new Set(numbers).size!==numbers.length){
   status.textContent='박스마다 서로 다른 로젠 송장번호 11자리를 입력하세요.';return;
  }
  if(!confirm(rows.length+'건, 총 '+numbers.length+'박스를 기사님께 실제 인계했나요?'))return;
  try{sent.disabled=true;const n=await call('sent',rows);status.textContent=n+'건 발송 처리 완료';location.reload();}
  catch{status.textContent='송장번호와 주문 상태를 확인하세요. 일괄 처리를 보류했습니다.';sent.disabled=false;}
 };
 put(section,'h3','교환·환불 검토 '+data.claims.length+'건');
 // 처리 끝 표시. 서버 기능이 없으면 예전처럼 보여 준다
 const states=data.claims.length?await sbRpc('retail_parcel_claims_state',{},15000).catch(()=>null):null;
 if(v!==epoch)return;
 for(const c of data.claims){
  const s=states?.[c.id],stage=s?.closedAt?'처리 끝 '+new Date(s.closedAt).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul'}):c.stage;
  const line=put(section,'p',c.kind+' · '+c.id+' · '+stage+' · '+c.reason);
  if(s&&!s.photo){put(line,'small',' · 보관 기간이 지나 사진을 지웠어요');continue;}
  if(s){
   const end=put(line,'button',s.closedAt?'다시 확인 중으로':'처리 끝');end.className='minor';end.dataset.close=c.id;
   end.onclick=async()=>{
    if(!s.closedAt&&!confirm(c.kind+' 처리를 모두 마쳤나요?\n이 표시로 환불되거나 손님께 안내가 가지는 않아요. 사진은 오늘부터 3개월 안에 지워요.'))return;
    end.disabled=true;
    try{if(await sbRpc('retail_parcel_claim_close',{p_id:c.id,p_closed:!s.closedAt},15000)!=='saved')throw 0;await updateDesk(true);}
    catch{end.disabled=false;end.textContent='저장하지 못했어요 · 다시 누르기';}
   };
  }
  const b=put(line,'button','사진 확인');b.className='minor';
  b.onclick=async()=>{const img=put(line,'img','');img.style.maxWidth='100%';img.src='data:image/jpeg;base64,'+await call('photo',c.id);b.remove()};
 }
 }catch{section.textContent='택배 출고 정보를 불러오지 못했어요. 새로고침해 주세요.';}
}
