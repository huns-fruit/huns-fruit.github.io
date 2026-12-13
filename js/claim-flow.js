/* Shared, dependency-free customer receipt protocol. No credentials or DB keys. */
(function(root, factory){
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ClaimFlow = api;
})(typeof globalThis === "object" ? globalThis : this, function(){
  "use strict";
  var statuses = ["checking","done","rejected"];
  function hex(bytes){ return Array.from(bytes, function(b){ return b.toString(16).padStart(2,"0"); }).join(""); }
  function newTicket(rng){
    rng = rng || globalThis.crypto;
    return { id:"CL-" + hex(rng.getRandomValues(new Uint8Array(16))),
             proof:hex(rng.getRandomValues(new Uint8Array(32))), at:Date.now() };
  }
  function saved(ticket, r){
    return !!r && r.v === 2 && r.result === "saved" && r.id === ticket.id
      && typeof r.saved_at === "string" && Number.isFinite(Date.parse(r.saved_at))
      && statuses.indexOf(r.status) !== -1;
  }
  function isTicket(t){ return !!t && /^CL-[0-9a-f]{32}$/.test(t.id) && /^[0-9a-f]{64}$/.test(t.proof); }
  function photoSrc(src){
    return typeof src === "string" && src.length <= 600023 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(src) ? src : "";
  }
  function isTransient(e){ return !e || !e.status || [408,425,429].includes(e.status) || e.status >= 500; }
  function timed(rpc,name,args,ms){
    var ctr = new AbortController(), timer;
    return Promise.race([
      Promise.resolve().then(function(){ return rpc(name,args,ctr.signal); }),
      new Promise(function(_,reject){ timer=setTimeout(function(){ ctr.abort(); reject(new Error("claim timeout")); },ms); })
    ]).finally(function(){ clearTimeout(timer); });
  }
  async function status(rpc,ticket,ms){
    return timed(rpc,"retail_claim_receipt_v2",{p_id:ticket.id,p_proof:ticket.proof},ms || 8000);
  }
  async function send(rpc,ticket,payload,opts){
    opts=opts || {};
    var delays=opts.delays || [0,800,2200], ms=opts.timeout || 8000, last, uncertain=false;
    var args={p_id:ticket.id,p_proof:ticket.proof,p_payload:payload};
    for (var i=0;i<delays.length;i++){
      if(delays[i]) await new Promise(function(resolve){ setTimeout(resolve,delays[i]); });
      try {
        var r=await timed(rpc,"retail_claim_submit_v2",args,ms);
        if(saved(ticket,r)) return r;
        throw new Error("claim receipt not verified");
      } catch(e){
        last=e;
        if(isTransient(e) || e.status===409){
          uncertain=true;
          try {
            var found=await status(rpc,ticket,ms);
            if(saved(ticket,found)) return found; // including lost response after committed write
          } catch(ignore) {}
          if(e.status===409) break;
        } else break;
      }
    }
    var fail=new Error(uncertain ? "receipt_unconfirmed" : "claim_rejected");
    fail.uncertain=uncertain; fail.status=last && last.status;
    throw fail;
  }
  return {newTicket:newTicket,isTicket:isTicket,saved:saved,send:send,status:status,photoSrc:photoSrc};
});
