import {css,packSlip} from './parcel-pack.mjs?v=20261211-parcel-v1';
const $=id=>document.getElementById(id);
const statusText={received:'입금 확인 대기',packing:'포장 준비',sent:'발송 완료',canceled:'접수 취소'};
const labels={ready:'입금 확인 · 포장 준비',cancel:'접수 취소 · 재고 복원',sent:'택배사 접수 완료'};
let owner=false,working=false;
const say=m=>{$('notice').textContent=m;$('notice').hidden=!m;};
const api=(p_action,p_id=null,p_data={})=>sbRpc('retail_parcel_staff_v3',{p_action,p_id,p_data},8500);
const make=(tag,text,cls)=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;};
function closeSlip(){$('preview').hidden=true;$('preview').replaceChildren();$('desk').hidden=false;}
async function action(k,id,details,order){
  if(working)return;
  const refunded=k==='cancel'&&order.status==='packing';
  if(labels[k]&&!window.confirm(order.item+' · '+order.spec+' · '+order.name+'\n'+(refunded?'자동 환불되지 않습니다. 직접 환불을 완료했고 취소 및 재고 복원을 진행할까요?':labels[k]+'로 표시할까요?')))return;
  working=true;
  try{
    const r=await api(k,id,{refund_checked:refunded});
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
async function showList(){
  try{
    const x=await api('list');
    if(!x?.ok){owner=false;$('orders').hidden=$('settings').hidden=true;say('기존 사장님 페이지에서 로그인해 주세요.');return;}
    owner=x.owner===true;
    $('orders').hidden=false;$('settings').hidden=!owner;
    $('switch-label').textContent=x.enabled?'택배 접수 중':'전체 접수 잠금 · 상품을 저장해도 주문은 열리지 않습니다.';
    if(owner)drawGoods(x.goods);
    $('rows').replaceChildren();
    if(!x.orders.length)$('rows').append(make('p','현재 표시할 택배 주문이 없어요.'));
    for(const o of x.orders){
      const row=make('article','','row'), item=make('div',o.item+' · '+o.spec+' × 1박스 · '+cost(o));
      const time=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short'}).format(new Date(o.at));
      row.append(make('small',o.id.slice(0,8).toUpperCase()+' · '+time,'row-id'),make('b',o.name+' · '+(statusText[o.status]||'확인 필요')),item);
      const controls=make('div','','controls'), details=make('div','','detail');
      const add=(k,label)=>{const b=make('button',label,'minor');b.type='button';b.onclick=()=>action(k,o.id,details,o);controls.append(b);};
      if(owner&&o.status==='received'){add('contact','연락처 확인');add('ready',labels.ready);add('cancel',labels.cancel);}
      if(o.status==='packing'){add('slip','포장표 보기');if(owner){add('contact','연락처 확인');add('cancel','환불 확인 후 취소');add('sent',labels.sent);}}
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
