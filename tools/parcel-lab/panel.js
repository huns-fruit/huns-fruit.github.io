// Test pages receive the bridge only inside the isolated rehearsal.
(async()=>{
 const $=id=>document.getElementById(id), call=window.parcelLab;
 if(!call)return;
 const section=document.createElement('section');section.className='card';
 function put(root,tag,text){const el=document.createElement(tag);el.textContent=text;root.append(el);return el;}
 const style=put(document.head,'style',`
 #lab{margin-top:12px;overflow-wrap:anywhere} #lab summary{cursor:pointer;font-weight:bold}
 #lab button,#claims button{margin-top:10px}#lab .line{border-top:1px solid #dde6da;padding:12px 0}
 #lab input[type=checkbox]{width:18px;display:inline-block;vertical-align:middle}
 #lab label{margin:8px 0} #lab .metric{background:#eef5e9;padding:10px;border-radius:9px}
 #lab img{max-width:100%}#lab h3{font-size:16px}#lab output{display:block;margin-top:10px}
 #offer .facts{margin-top:12px;padding:12px;background:#f4f7ee;border-radius:10px;font-size:14px;word-break:keep-all}
 #offer .facts summary{font-weight:bold}#offer .facts p{margin:6px 0}#offer .facts b{color:#23583a}
 `);
 section.id='lab';
 if($('order')){
  const info=await call('info');
  function enhance(){
   const row=document.querySelector('#offer .fuji');
   if(!row||row.querySelector('.facts'))return;
   const facts=document.createElement('div');facts.className='facts';
   put(facts,'b',info.ship?'지금 결제 확인 시 '+info.ship+' 출고 예정':'출고일 확인 필요');
   const d=put(facts,'details','');
   put(d,'summary','한 상자 구성과 보관법');
   put(d,'p','경북 경산에서 온 부사사과 3kg 한 상자예요. 사진은 구성 예시로 사과 크기와 개수는 달라질 수 있어요.');
   put(d,'p','받으시면 상자를 열어 상태를 확인하고, 사과는 한 알씩 감싸 냉장 보관해 주세요.');
   put(d,'p','파손 시 상자와 상품을 보관하고 아래 배송조회에서 사진과 함께 교환·환불을 요청해 주세요.');
   row.insertBefore(facts,row.querySelector('button'));
  }
  new MutationObserver(enhance).observe($('offer'),{childList:true});enhance();
  const msg=put($('order'),'p','');$('postal').after(msg);msg.setAttribute('role','status');
  let seq=0;
  async function check(){
   const n=++seq;const addr=$('addr'),postal=$('postal');
   addr.setCustomValidity('배송지 확인 중');
   const result=await call('zone',{postal:postal.value,addr:addr.value});
   if(n!==seq)return;
   msg.textContent=({ok:'배송 가능 지역',blocked:'이 주소는 택배 배송이 어렵습니다.',review:'배송 지역 확인이 필요합니다. 매장에 문의해 주세요.',invalid:'우편번호와 주소를 확인해 주세요.'})[result];
   addr.setCustomValidity(result==='ok'?'':msg.textContent);
   $('order').dispatchEvent(new Event('input'));
  }
  $('postal').onchange=check;$('addr').onchange=check;
  const claims=put($('lookup'),'form','');claims.id='claims';claims.hidden=true;
  claims.innerHTML='<h3>교환·환불 요청</h3><select aria-label="요청 종류"><option>교환</option><option>환불</option></select><label>사유<input maxlength="300" required></label><label>상품 사진 한 장 · 3MB 이하 · 개인정보는 가려주세요<input type="file" accept="image/jpeg,image/png,image/webp" required></label><button class="primary">검토 요청</button><output role="status"></output>';
  new MutationObserver(()=>{claims.hidden=!$('tracking').querySelector('.waybill b')}).observe($('tracking'),{childList:true,subtree:true});
  claims.onsubmit=async e=>{
   e.preventDefault();const [kind,reason,file,button,out]=claims.elements;button.disabled=true;
   try{
    const f=file.files[0];if(!f||f.size>3000000)throw Error();
    const photo=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=reject;r.readAsDataURL(f)});
    out.textContent=await call('claim',{id:$('findId').value,phone:$('findPhone').value,kind:kind.value,reason:reason.value,photo});
    claims.reset();
   }catch{out.textContent='주문정보와 사진을 확인해 주세요.'}finally{button.disabled=false;}
  };
  return;
 }
 if(!$('desk'))return;
 const data=await call('dashboard');
 $('orders').before(section);
 put(section,'h2','택배 출고 준비');
 put(section,'p','입금·결제 확인 후 배송 가능한 주문만 선택할 수 있어요.');
 const box=put(section,'details','');put(box,'summary','한 박스당 예상 이익 계산');
 const costs={};
 for(const [k,t] of Object.entries({unit:'매입 원가 (원)',box:'포장비 (원)',carrier:'계약 운임 (원)',cardBps:'카드 수수료율 (%)'})){
  const v=put(put(box,'label',t),'input','');v.type='number';v.min=0;
  if(k==='cardBps'){v.step='0.01';v.max='100'}
  costs[k]=v;
 }
 const calc=put(box,'button','계산하기');calc.className='minor';
 const items=[];
 for(const o of data.orders.filter(o=>o.ready)){
  const line=put(section,'div','');line.className='line';
  const label=put(line,'label',' '+o.item+' · '+o.id.slice(-6));
  const sel=document.createElement('input');sel.type='checkbox';label.prepend(sel);
  const num=put(line,'input','');num.placeholder='로젠 송장번호 11자리';num.inputMode='numeric';
  const value=put(line,'small','');items.push({sel,num,value,id:o.id});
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
  try{const data=await call('excel',items.filter(i=>i.sel.checked).map(i=>i.id));
   const a=document.createElement('a');a.href='data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,'+data;a.download='택배-포장대기.xlsx';a.click();
  }catch{status.textContent='출고 대상 주문을 확인해 주세요.'}
 };
 sent.onclick=async()=>{
  const rows=items.filter(i=>i.sel.checked).map(i=>({id:i.id,waybill:i.num.value.trim()}));
  if(!rows.length||!confirm(rows.length+'박스를 기사님께 실제 인계했나요?'))return;
  try{sent.disabled=true;const n=await call('sent',rows);status.textContent=n+'건 발송 처리 완료';location.reload();}
  catch{status.textContent='송장번호와 주문 상태를 확인하세요. 일괄 처리를 보류했습니다.';sent.disabled=false;}
 };
 put(section,'h3','교환·환불 검토 '+data.claims.length+'건');
 for(const c of data.claims){
  const line=put(section,'p',c.kind+' · '+c.id.slice(-6)+' · '+c.stage+' · '+c.reason);
  const b=put(line,'button','사진 확인');b.className='minor';
  b.onclick=async()=>{const img=put(line,'img','');img.src='data:image/jpeg;base64,'+await call('photo',c.id);b.remove()};
 }
 if(data.jobs.length)put(section,'p','알림·인쇄 상태 확인 필요 '+data.jobs.length+'건');
})();
