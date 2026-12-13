import {css,packSlip} from './parcel-pack.mjs?v=20261211-parcel-v1';
const $=id=>document.getElementById(id);
const statusText={received:'입금 확인 대기',packing:'포장 준비',sent:'발송 완료',canceled:'접수 취소'};
const labels={ready:'입금 확인 · 포장 준비',cancel:'접수 취소 · 재고 복원',sent:'택배사 접수 완료'};
let active=false,owner=false,working=false;
const say=m=>{$('notice').textContent=m;$('notice').hidden=!m;};
const api=(p_action,p_order=null,p_enabled=null)=>sbRpc('retail_parcel_staff_v2',{p_action,p_order,p_enabled},8500);
const make=(tag,text,cls)=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;};
function closeSlip(){$('preview').hidden=true;$('preview').replaceChildren();$('desk').hidden=false;}
async function action(k,id,details){
  if(working)return;
  if(labels[k]&&!window.confirm(labels[k]+'로 표시할까요?'))return;
  working=true;
  try{
    const r=await api(k,id);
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
    if(!x?.ok){say('기존 사장님 페이지에서 로그인해 주세요.');return;}
    owner=x.owner===true;active=x.enabled===true;
    $('orders').hidden=false;$('settings').hidden=!owner;
    $('switch-label').textContent=active?'택배 접수 켜짐':'택배 접수 꺼짐';
    $('toggle').textContent=active?'택배 접수 끄기':'택배 접수 켜기';
    $('rows').replaceChildren();
    if(!x.orders.length)$('rows').append(make('p','현재 표시할 택배 주문이 없어요.'));
    for(const o of x.orders){
      const row=make('article','','row'), item=make('div',o.sku==='goldkiwi-9kg-parcel-1211'?'골드키위 9kg × 1박스':'국내산 골드키위 3kg × 1박스');
      const time=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short'}).format(new Date(o.at));
      row.append(make('small',o.id.slice(0,8).toUpperCase()+' · '+time,'row-id'),make('b',o.name+' · '+(statusText[o.status]||'확인 필요')),item);
      const controls=make('div','','controls'), details=make('div','','detail');
      const add=(k,label)=>{const b=make('button',label,'minor');b.type='button';b.onclick=()=>action(k,o.id,details);controls.append(b);};
      if(owner&&o.status==='received'){add('contact','연락처 확인');add('ready',labels.ready);add('cancel',labels.cancel);}
      if(o.status==='packing'){add('slip','포장표 보기');if(owner)add('sent',labels.sent);}
      row.append(controls,details);$('rows').append(row);
    }
    say('');
  }catch{say('목록에 연결하지 못했어요. 기존 관리자에서 로그인 상태를 확인해 주세요.');}
}
$('reload').onclick=showList;
$('toggle').onclick=async()=>{
  if(working||!owner)return;
  working=true;$('toggle').disabled=true;
  try{
    const r=await api('toggle',null,!active);
    if(!r?.ok){say(r?.code==='stock'?'골드키위 재고 또는 8,500원 상품가를 확인해 주세요.':'택배 접수 설정을 바꾸지 못했어요.');return;}
    await showList();
  }catch{say('택배 접수 설정을 바꾸지 못했어요.');}
  finally{working=false;$('toggle').disabled=false;}
};
const session=authReadSession();
if(session&&!authExpired(session)){sbSetToken(session.access_token);showList();}
else say('기존 사장님 페이지에서 로그인한 다음 이 메뉴를 열어 주세요.');
