/* Dedicated no-analytics account input. No local/session writes and no URL parameters. */
(function(){
  "use strict";
  var form=document.getElementById("accountForm"), button=document.getElementById("accountSend");
  var status=document.getElementById("accountStatus"), busy=false;
  var read=function(id){return document.getElementById(id).value.trim();};
  var safeOrigin=location.protocol==="https:" || (location.protocol==="http:" && ["127.0.0.1","localhost"].includes(location.hostname));
  if(!safeOrigin || !sbOn()){status.textContent="보안 연결이 필요해요.";return;}
  button.disabled=false;
  form.addEventListener("submit",async function(e){
    e.preventDefault();
    if(busy || form.hidden) return;
    var no=read("caseNo"),code=read("oneCode").toLowerCase(),bank=read("accountBank");
    var number=read("accountNo").replace(/[ -]/g,""), holder=read("accountHolder");
    if(!/^CL(?:-[0-9a-f]{32}|[0-9]{8}-[0-9]{6})$/.test(no) || !/^[0-9a-f]{32}$/.test(code)
       || !/^[0-9]{8,22}$/.test(number) || bank.length<2 || !holder){
      status.textContent="접수번호, 입력 코드와 계좌 내용을 다시 확인해 주세요.";return;
    }
    busy=true;button.disabled=true;status.textContent="서버 저장 확인 중…";
    var ctl=new AbortController(), timer=setTimeout(function(){ctl.abort();},10000);
    try{
      var r=await sbCall("rpc/retail_claim_account_v2",{method:"POST",cache:"no-store",signal:ctl.signal,
        body:JSON.stringify({p_id:no,p_code:code,p_bank:bank,p_account:number,p_holder:holder})});
      if(r && r.v===2 && ["saved","already_received"].includes(r.result)){
        form.reset();form.hidden=true;
        status.textContent=r.result==="saved" ? "계좌가 접수됐어요. 아직 환불된 것은 아니에요."
          : "이미 접수된 계좌가 있어요. 입력한 내용으로 바뀌지 않았어요.";
      }else if(r && r.v===2 && r.result==="not_available"){
        status.textContent="입력할 수 없는 코드예요. 접수번호와 코드 또는 유효기간을 확인해 주세요.";
      }else throw new Error("account receipt not verified");
    }catch(ignore){
      status.textContent="저장을 확인하지 못했어요. 같은 입력 코드로 다시 시도해 주세요.";
    }finally{clearTimeout(timer);busy=false;button.disabled=form.hidden;}
  });
  window.addEventListener("pagehide",function(){form.reset();});
  window.addEventListener("pageshow",function(e){if(e.persisted) form.reset();});
})();
