/* 훈이네 단구점 · 문의만 처리. 기존 주문·결제 로직과 분리. */
(function(){
"use strict";
const LABEL = {delivery:"배달·도착",change:"주문 변경·취소",pickup:"포장",item:"상품",other:"기타"};
const FAQ = {
  delivery:["배달은 얼마부터?","원주 시내는 3만 원, 기업도시·태장·우산동·흥업면은 5만 원부터 배달돼요. 계란 금액은 최소주문금액에 포함되지 않아요. 가능한 배달일은 주문 화면에서 확인해 주세요."],
  pickup:["포장은 어떻게 해요?","소매몰에서 ‘포장’을 선택한 후 주문해 주세요. 온라인 포장은 2만 원부터 가능하고, 수령 날짜와 시간은 주문 화면에서 고를 수 있어요."],
  find:["매장 위치는?","훈이네과일야채 단구점은 원주 단구로 398, 단관청솔3차아파트 상가에 있어요."]
};
function automatic(q) {
  const s=q.trim().replace(/[?!.~\s]+/g,"");
  if (/^(원주시내|시내|기업도시|태장|우산동?|흥업면?)?(무료)?배달(은|이|하려면)?(최소(주문)?금액(은|이)?|얼마(?:부터)?|얼마부터(가능해요|되나요|돼요|해요|인가요)?)(인가요|가얼마인가요|예요|이에요)?$/.test(s)) return "delivery";
  if (/^(매장)?(포장|픽업)(은|이|을|하려면)?(어떻게(해요|하나요|하죠|하면되나요|하죠)?|방법|최소(주문)?금액(은|이)?|얼마부터(가능해요|되나요|돼요)?)$/.test(s)) return "pickup";
  if (/^(가게|매장|단구점)(주소|위치)(는|가)?(어디(예요|인가요|에요|죠)|알려주세요)?$/.test(s)) return "find";
  return "";
}
if (typeof module!=="undefined" && module.exports) {module.exports={automatic,FAQ};return;}
const $=id=>document.getElementById(id);
function node(tag,txt,cls){const e=document.createElement(tag);if(txt)e.textContent=txt;if(cls)e.className=cls;return e;}
function button(label,action,cls){const b=node("button",label,cls);b.type="button";b.addEventListener("click",action);return b;}
function put(parent,...items){parent.append(...items);}
function dialog(title){
  const d=node("dialog",null,"hq-dialog");const wrap=node("div",null,"hq-wrap");
  const h=node("header",null,"hq-head");const t=node("h2",title);const x=button("닫기",()=>d.close(),"hq-alt");
  d.setAttribute("aria-label",title);const c=node("div",null,"hq-content");
  put(h,t,x);put(wrap,h,c);put(d,wrap);put(document.body,d);return {d,c};
}
function label(name,field){const n=node("label",name,"hq-label");put(n,field);return n;}
function date(t){return new Date(t).toLocaleString("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});}
async function rpc(name,args={},token=null){
  const headers={apikey:SB_KEY,"Content-Type":"application/json"};
  if(token)headers.Authorization="Bearer "+token;
  const r=await fetch(SB_URL+"/rest/v1/rpc/retail_inquiry_"+name,{method:"POST",headers,body:JSON.stringify(args),cache:"no-store",signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error(String(r.status));return r.json();
}
function secret(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");}
const hashMatch=()=>location.hash.match(/^#문의=([a-f0-9]{64})$/)||location.hash.match(/^#inquiry=([a-f0-9]{64})$/);
const KEY="hoonie_saved_inquiry_v1";
function remember(t){try{localStorage.setItem(KEY,t);}catch(_){}}
function last(){try{return localStorage.getItem(KEY)||"";}catch(_){return "";}}
function publicUI(){
  const trigger=$("hq-entry");if(!trigger)return;
  const {d,c}=dialog("소매몰 문의");
  let token="",candidate="",attemptKey="",version=0;
  function opener(){if(!d.open)d.showModal();}
  function head(title,info){c.replaceChildren(node("h3",title),node("p",info,"hq-hint"));}
  function terms(){
    put(c,node("p","이름, 주소, 계좌번호나 인증번호는 적지 마세요. 문의 내용과 선택 입력한 주문번호는 매장 답변에만 사용돼요.","hq-small"));
  }
  function auto(k,continueForm){
    version++;
    head("자동 안내",FAQ[k][1]);
    put(c,button("그래도 문의 남기기",continueForm,"hq-main"),button("다른 질문 보기",home,"hq-alt"));
  }
  function home(){
    version++;
    head("무엇을 도와드릴까요?","자주 묻는 질문은 바로 확인할 수 있어요.");
    const box=node("div",null,"hq-options");
    for(const k of Object.keys(FAQ))put(box,button(FAQ[k][0],()=>auto(k,()=>form()),"hq-alt"));
    put(c,box,button("직접 문의 남기기",()=>form(),"hq-main"));
    if(/^[a-f0-9]{64}$/.test(last()))put(c,button("최근 문의 답변 보기",()=>ticket(last()),"hq-alt"));
    put(c,button("상품 이상·환불 사진 접수",()=>{d.close();if(typeof openClaim==="function")openClaim("");},"hq-alt"));
    put(c,node("p","매장이 확인하는 문의는 실시간 채팅이 아니에요. 영업시간에 순서대로 답변합니다.","hq-small"));
  }
  function form(initial={}){
    version++;
    head("매장에 문의 남기기","답변은 소매몰의 문의 전용 링크에서 확인할 수 있어요.");
    const f=node("form",null,"hq-form");
    const sel=node("select");for(const [k,v] of Object.entries(LABEL)){const opt=node("option",v);opt.value=k;put(sel,opt);}
    sel.value=initial.category||"other";
    const o=node("input");o.type="text";o.maxLength=17;o.placeholder="예: HN20261208-123456";o.autocomplete="off";o.value=initial.order||"";
    const q=node("textarea");q.required=true;q.minLength=3;q.maxLength=600;q.rows=4;q.placeholder="예: 오늘 포장 주문 시간을 바꿀 수 있을까요?";q.value=initial.message||"";
    const err=node("p",null,"hq-error");err.setAttribute("role","status");
    const send=node("button","문의 접수","hq-main");send.type="submit";
    put(f,label("문의 유형",sel),label("주문번호 (아는 경우만)",o),label("문의 내용",q),err,send);
    put(c,f,button("이전",home,"hq-alt"));terms();
    f.addEventListener("submit",async e=>{
      e.preventDefault();
      const message=q.value.trim(),order=o.value.trim().toUpperCase();
      if(message.length<3){err.textContent="내용을 세 글자 이상 적어 주세요.";return;}
      if(order&&!/^HN[0-9]{8}-[0-9]{6}$/.test(order)){err.textContent="주문번호 형식을 확인하거나, 모르면 비워 두세요.";return;}
      const k=!order&&!['delivery','change'].includes(sel.value)?automatic(message):(!order&&sel.value==='delivery'&&automatic(message)==='delivery'?'delivery':'');
      if(k&&!initial.force){auto(k,()=>form({category:sel.value,order,message,force:true}));return;}
      const key=JSON.stringify([message,order,sel.value]);
      if(attemptKey!==key||!candidate){candidate=secret();attemptKey=key;}
      const t=candidate, v=version;
      send.disabled=true;err.textContent="접수 중이에요.";
      try{
        await rpc("create",{p_token:t,p_category:sel.value,p_message:message,p_order:order||null});
        remember(t);if(v===version){candidate="";attemptKey="";await ticket(t);}
      }catch(e){if(v===version)err.textContent="지금 접수하지 못했어요. 잠시 뒤 다시 눌러 주세요. 입력한 내용은 그대로예요.";}
      finally{send.disabled=false;}
    });
  }
  async function ticket(t){
    if(!/^[a-f0-9]{64}$/.test(t)){home();return;}
    const v=++version;token=t;opener();head("내 문의","답변을 확인하는 중이에요.");
    let r;
    try{r=await rpc("read",{p_token:t});}
    catch{if(v===version){head("내 문의","잠시 연결되지 않았어요.");put(c,button("다시 확인",()=>ticket(t),"hq-main"),button("처음으로",home,"hq-alt"));}return;}
    if(v!==version)return;
    if(!r){head("문의를 찾을 수 없어요","접수 링크를 확인해 주세요. 답변 조회는 접수일로부터 30일 동안 가능해요.");put(c,button("처음으로",home,"hq-alt"));return;}
    remember(t);
    head(r.reply?"매장 답변이 도착했어요":"매장에 접수됐어요",r.reply?"아래 답변을 확인해 주세요.":"영업시간에 매장이 확인합니다. 이 링크를 보관하면 답변을 다시 볼 수 있어요.");
    put(c,node("p",LABEL[r.category]+" · "+date(r.createdAt),"hq-small"),node("div",r.message,"hq-box"),r.reply?node("div",r.reply,"hq-response"):node("p","아직 답변이 없어요.","hq-hint"));
    const link=node("input");link.readOnly=true;link.value=location.origin+"/#inquiry="+token;link.setAttribute("aria-label","내 문의 답변 링크");
    const copied=node("p",null,"hq-small");copied.setAttribute("role","status");
    put(c,label("내 문의 전용 링크 · 다른 사람과 공유하지 마세요",link),
      button("링크 복사",async()=>{try{await navigator.clipboard.writeText(link.value);copied.textContent="링크를 복사했어요.";}catch{link.select();copied.textContent="선택된 링크를 복사해 주세요.";}},"hq-alt"),
      button("답변 새로고침",()=>ticket(t),"hq-alt"),button("처음으로",home,"hq-alt"),copied);
  }
  trigger.addEventListener("click",()=>{home();opener();});
  document.querySelectorAll("[data-hq-open]").forEach(b=>b.addEventListener("click",()=>{home();opener();}));
  const fromLink=()=>{
    const m=hashMatch();if(!m)return;
    history.replaceState(history.state,"",location.pathname+location.search);
    ticket(m[1]);
  };
  window.addEventListener("hashchange",fromLink);fromLink();
}
function adminUI(){
  const trigger=$("hq-admin");if(!trigger)return;
  const {d,c}=dialog("고객 문의");
  const allowed=()=>!document.body.classList.contains("locked")&&!!sbToken&&(typeof isStaff!=="function"||!isStaff());
  let busyBadge=false,openVersion=0;
  async function badge(){
    if(!allowed()){trigger.hidden=true;if(d.open)d.close();return;}
    trigger.hidden=false;
    if(document.hidden||busyBadge)return;
    busyBadge=true;
    try{const r=await rpc("admin_list",{p_include_messages:false},sbToken);if(allowed())trigger.textContent="고객 문의"+(r.pending?" ("+r.pending+")":"");}
    catch(e){if(e.message==="401"||e.message==="403")trigger.hidden=true;}
    finally{busyBadge=false;}
  }
  async function list(){
    const v=++openVersion;
    c.replaceChildren(node("p","문의함을 확인하는 중이에요.","hq-hint"));
    try{
      const r=await rpc("admin_list",{p_include_messages:true},sbToken);
      if(!allowed()||v!==openVersion)return;
      c.replaceChildren(node("h3","미답변 "+r.pending+"건"),button("새로고침",list,"hq-alt"));
      if(!r.items.length)put(c,node("p","접수된 문의가 없어요.","hq-hint"));
      for(const x of r.items){
        const card=node("article",null,"hq-ticket");
        put(card,node("h4",LABEL[x.category]+(x.reply?" · 답변 완료":" · 답변 대기")),
          node("p",date(x.createdAt)+(x.orderNo?" · "+x.orderNo:""),"hq-small"),node("p",x.message,"hq-box"));
        if(x.reply){put(card,node("p",x.reply,"hq-response"));}
        else{
          const f=node("form",null,"hq-form");const a=node("textarea");a.rows=3;a.required=true;a.minLength=3;a.maxLength=1000;
          const send=node("button","답변 보내기","hq-main");send.type="submit";
          const e=node("p",null,"hq-error");e.setAttribute("role","status");
          put(f,label("매장 답변",a),e,send);put(card,f);
          f.addEventListener("submit",async ev=>{
            ev.preventDefault();if(!allowed()||a.value.trim().length<3)return;
            send.disabled=true;
            try{
              const ok=await rpc("admin_reply",{p_id:x.id,p_reply:a.value.trim()},sbToken);
              if(ok===false){e.textContent="다른 곳에서 먼저 답변했거나 조회 기간이 지났어요. 문의함을 새로고침해 주세요.";}
              else{await list();await badge();}
            }catch{e.textContent="답변을 저장하지 못했어요. 입력한 내용을 확인하고 다시 눌러 주세요.";}
            finally{send.disabled=false;}
          });
        }
        put(c,card);
      }
    }catch{if(v===openVersion)c.replaceChildren(node("p","문의함을 열지 못했어요. 사장님 계정이나 연결 상태를 확인해 주세요.","hq-hint"),button("다시 확인",list,"hq-alt"));}
  }
  trigger.addEventListener("click",()=>{if(allowed()&&!d.open){d.showModal();list();}});
  d.addEventListener("close",()=>{openVersion++;c.replaceChildren();});
  new MutationObserver(badge).observe(document.body,{attributes:true,attributeFilter:["class"]});
  document.addEventListener("visibilitychange",badge);
  setInterval(badge,30000);badge();
}
if($("hq-entry"))publicUI();if($("hq-admin"))adminUI();
})();
