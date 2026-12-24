import {css,packSlip} from './parcel-pack.mjs?v=20261211-parcel-v1';
import {updateDesk} from './parcel-ops.mjs?v=20261224-photos';
const $=id=>document.getElementById(id);

const labels={ready:'입금 확인 · 포장 준비',cancel:'접수 취소 · 재고 복원',refund:'카드 전액 취소 및 재고 복원',delivered:'실제 배송 완료'};
let owner=false,working=false;
const say=m=>{$('notice').textContent=m;$('notice').hidden=!m;};
const api=(p_action,p_id=null,p_data={})=>sbRpc('retail_parcel_staff_v4',{p_action,p_id,p_data},8500);
const make=(tag,text,cls)=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;};
function closeSlip(){$('preview').hidden=true;$('preview').replaceChildren();$('desk').hidden=false;}
async function action(k,id,details,order){
  if(working)return;
  const refunded=k==='cancel'&&order.status==='packing';
  if(labels[k]&&!window.confirm(order.item+' · '+order.spec+' × '+order.qty+'박스 · '+order.name+'\n'+(refunded?'자동 환불되지 않습니다. 직접 환불을 완료했고 취소 및 재고 복원을 진행할까요?':labels[k]+'로 표시할까요?')))return;
  working=true;
  try{
    const r=['refund','review'].includes(k)?await window.ParcelTools.payment({action:k,id}):
      await api(k,id,{refund_checked:refunded,previous:order.waybill,previous_waybills:order.waybills,previous_carrier:order.carrier});
    if(!r?.ok)throw Error(r?.code||'error');
    if(k==='contact'){details.textContent='연락처 '+r.phone;return;}
    if(k==='slip'){
      const pv=$('preview');const style=document.createElement('style');style.textContent=css;
      const bar=make('div','','print-tools'),print=make('button','포장표 인쇄','minor'),back=make('button','주문 목록','minor');
      print.onclick=()=>window.print();back.onclick=closeSlip;
      bar.append(print,back);
      const template=document.createElement('template');template.innerHTML=packSlip(r);
      pv.replaceChildren(style,bar,template.content);
      $('desk').hidden=true;pv.hidden=false;window.scrollTo(0,0);return;
    }
    await showList();
  }catch(e){say(e.message==='not_ready'?'입금 확인 뒤 포장표를 열 수 있어요.':'처리하지 못했어요. 주문 상태를 새로고침해 주세요.');}
  finally{working=false;}
}
function shippingControls(o,row,controls,add){
  const {carriers,tracking}=window.ParcelTools;
  if(o.waybill)row.append(tracking(o));
  if(o.status==='packing'&&['paid','bank'].includes(o.payment))add('slip','포장표 보기');
  if(!owner)return;
  if(['received','packing'].includes(o.status))add('contact','연락처 확인');
  if(o.payment==='bank'&&o.status==='received'){add('ready',labels.ready);add('cancel',labels.cancel);}
  if(['confirming','refunding'].includes(o.payment))add('review','결제 상태 재조회');
  if(o.payment==='refunding')add('refund','카드 취소 재시도');
  if(o.status==='packing'&&o.payment==='paid')add('refund','카드 전액 취소');
  if(o.status==='packing'&&o.payment==='bank')add('cancel','환불 확인 후 취소');
  if(o.delivered_at||!['packing','sent'].includes(o.status)||!['paid','bank'].includes(o.payment))return;
  const form=make('form','','shipment'),carrier=make('select');
  carrier.setAttribute('aria-label','택배사');carrier.required=true;
  carrier.add(new Option('택배사 선택',''));
  for(const [id,[label]] of Object.entries(carriers))carrier.add(new Option(label,id));
  carrier.value=o.carrier||'logen';
  form.append(carrier);
  const fields=Array.from({length:o.qty??1},(_,i)=>{
    const num=make('input');
    num.value=o.waybills?.[i]??(i===0?o.waybill||'':'');
    num.placeholder=o.qty>1?(i+1)+'번 박스 운송장':'운송장 번호';
    num.inputMode='numeric';num.required=true;num.maxLength=20;
    num.setAttribute('aria-label',num.placeholder);form.append(num);return num;
  });
  const b=make('button',o.status==='sent'?'송장 수정':'송장 등록 및 발송 완료','minor');
  form.append(b);row.append(form);
  form.onsubmit=async e=>{
    e.preventDefault();if(working)return;
    const waybills=fields.map(num=>num.value.replace(/[ -]/g,''));
    if(new Set(waybills).size!==fields.length){say('박스마다 다른 송장번호를 입력하세요.');return;}
    if(waybills.some(n=>!/^[0-9]{9,14}$/.test(n)||(carrier.value==='logen'&&n.length!==11)||(carrier.value==='post'&&n.length!==13))){
      say('송장번호를 다시 확인하세요. 로젠은 11자리, 우체국은 13자리입니다.');return;
    }
    if(!confirm(o.name+' · '+o.item+' · '+o.spec+'\n'+carriers[carrier.value][0]+' '+waybills.join(', ')+'\n실제 택배사에 접수한 송장인가요?'))return;
    working=true;
    try{
      const r=await api(o.status==='sent'?'correct':'sent',o.id,{carrier:carrier.value,waybills,previous_waybills:o.waybills,previous:o.waybill,previous_carrier:o.carrier});
      if(r?.ok)await showList();else say(r?.code==='used'?'이미 등록한 운송장입니다.':'주문 상태와 송장번호를 확인하세요.');
    }catch{say('새로고침 후 송장 등록 결과를 확인하세요.');}
    finally{working=false;}
  };
  if(o.status==='sent')add('delivered',o.qty>1?'모든 박스 배송 완료 확인':'배송 완료 확인');
}
async function showList(){
  try{
    const x=await api('list');
    if(!x?.ok){owner=false;updateDesk(false);$('orders').hidden=$('settings').hidden=true;say('기존 사장님 페이지에서 로그인해 주세요.');return;}
    owner=x.owner===true;updateDesk(owner);
    $('orders').hidden=false;$('settings').hidden=!owner;
    $('switch-label').textContent=x.enabled?'택배 접수 중':'전체 접수 잠금 · 상품을 저장해도 주문은 열리지 않습니다.';
    if(owner)drawGoods(x.goods);
    $('rows').replaceChildren();
    if(owner&&x.pending?.length){
      $('rows').append(make('h3','카드 확인 필요 · '+x.pending.length+'건'),
        make('p','토스에서 아래 주문번호와 금액을 대조하세요. 결과가 확정될 때까지 발송과 재고 복원을 보류합니다.'));
      for(const p of x.pending){
        const row=make('article','','row'), details=make('div','','detail');
        const button=make('button','결제 상태 재조회','minor');
        button.type='button';button.onclick=()=>action('review',p.id,details,p);
        row.append(make('b',p.item+' · '+p.spec+' × '+(p.qty??1)+'박스 · '+won(p.total)+' · '+(p.payment==='refunding'?'환불 확인 중':'승인 확인 중')),
          make('small','parcel_'+p.id,'row-id'),
          make('p','자동 조회 요청 '+p.attempts+'회'+(p.attempts>=3?' · 토스 내역 직접 확인 필요':'')),button,details);
        $('rows').append(row);
      }
      $('rows').append(make('h3','최근 주문'));
    }
    if(!x.orders.length)$('rows').append(make('p','현재 표시할 택배 주문이 없어요.'));
    for(const o of x.orders){
      const row=make('article','','row'), item=make('div',o.item+' · '+o.spec+' × '+(o.qty??1)+'박스 · '+cost(o));
      const time=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short'}).format(new Date(o.at));
      row.append(make('small',o.id+' · '+time,'row-id'),make('b',o.name+' · '+window.ParcelTools.status(o)),item);
      const controls=make('div','','controls'), details=make('div','','detail');
      const add=(k,label)=>{const b=make('button',label,'minor');b.type='button';b.onclick=()=>action(k,o.id,details,o);controls.append(b);};
      shippingControls(o,row,controls,add);
      row.append(controls,details);$('rows').append(row);
    }
    say('');
  }catch{say('목록에 연결하지 못했어요. 기존 관리자에서 로그인 상태를 확인해 주세요.');}
}
const won=n=>Number(n).toLocaleString('ko-KR')+'원';
const cost=x=>won(x.price)+' + '+(x.freight? '택배비 '+won(x.freight):'무료배송')+' = '+won(x.price+x.freight);
const errors={duplicate:'같은 상품명과 규격이 있습니다.',stale:'재고 또는 상품이 변경됐어요. 새로고침 후 다시 편집하세요.',invalid:'상품명, 규격, 금액과 재고를 확인하세요.',in_use:'미발송 주문이 있어 이름·규격 변경 및 삭제가 잠겨 있습니다. 진열을 끄세요.'};
let editing=null;
function calc(){
  $('freight').disabled=$('free').checked;
  $('sum').textContent='1박스 합계 '+won(Number($('price').value)+($('free').checked?0:Number($('freight').value)));
}
function openEdit(g){
  if(working||!owner)return;
  editing=g;
  $('editTitle').textContent=g?'상품 수정':'상품 추가';
  for(const k of ['item','spec','price','freight','stock'])$(k).value=g?.[k]??'';
  $('enabled').checked=!!g?.enabled;
  $('free').checked=g?.freight===0;
  $('edit').hidden=false;calc();$('item').focus();
}
function drawGoods(goods){
  $('count').textContent=goods.length+'종';
  $('goods').replaceChildren();
  if(!goods.length)$('goods').append(make('p','등록된 택배 상품이 없습니다.','muted'));
  for(const g of goods){
    const row=make('article','','row'),bar=make('div','','controls');
    const edit=make('button','수정','minor'),remove=make('button','삭제','minor');
    edit.onclick=()=>openEdit(g);
    remove.onclick=()=>{
      if(window.confirm(g.item+' · '+g.spec+'을 목록에서 삭제할까요? 지난 주문 기록은 유지됩니다.'))
        updateGoods('archive',g.sku,{revision:g.revision});
    };
    bar.append(edit,remove);
    row.append(make('b',g.item+' · '+g.spec),make('p',cost(g)),make('small',
      (!g.enabled?'진열 안 함':g.stock?'진열 예정':'품절')+' · 재고 '+g.stock+'박스'),bar);
    $('goods').append(row);
  }
}
async function updateGoods(k,id,data){
  if(working||!owner)return;
  working=true;
  try{
    const r=await api(k,id,data);
    if(!r?.ok){say(errors[r?.code]||'저장하지 못했어요. 새로고침 후 확인해 주세요.');return;}
    $('edit').hidden=true;editing=null;
    await showList();
  }catch{say('저장 여부를 확인하지 못했습니다. 새로고침해 주세요.');}
  finally{working=false;}
}
$('add').onclick=()=>openEdit(null);
$('discard').onclick=()=>{$('edit').hidden=true;editing=null;};
$('edit').oninput=calc;
$('edit').onsubmit=e=>{
  e.preventDefault();
  const data={item:$('item').value.trim(),spec:$('spec').value.trim(),price:+$('price').value,
    stock:+$('stock').value,freight:$('free').checked?0:+$('freight').value,
    enabled:$('enabled').checked,revision:editing?.revision};
  if(!data.item||!data.spec){say(errors.invalid);return;}
  updateGoods('save',editing?.sku??null,data);
};
$('reload').onclick=()=>{if(!working){$('edit').hidden=true;showList();}};
const session=authReadSession();
if(session&&!authExpired(session)){sbSetToken(session.access_token);showList();}
else say('기존 사장님 페이지에서 로그인한 다음 이 메뉴를 열어 주세요.');
