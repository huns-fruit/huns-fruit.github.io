// No retail order or inventory RPCs are used by this endpoint.
export function handler(env, http = fetch) {
  const project = env('SUPABASE_URL'), service = env('SUPABASE_SERVICE_ROLE_KEY');
  return async req => {
    const origin = req.headers.get('Origin') || '';
    const headers = {'Cache-Control':'no-store','Content-Type':'application/json',
      'Access-Control-Allow-Headers':'authorization, apikey, content-type',
      'Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'};
    if (['https://wonjuhunine.com','https://www.wonjuhunine.com','https://wonjuhunine-maintenance.pages.dev'].includes(origin))
      headers['Access-Control-Allow-Origin']=origin;
    const respond = (v,status=200)=>new Response(JSON.stringify(v),{headers,status});
    if(req.method==='OPTIONS')return respond({});
    if(req.method!=='POST')return respond({},405);
    try{
      const {action,id,request,key,total,ticket}=await req.json();
      const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
      const staff=['refund','review'].includes(action);
      const auto=action==="reconcile";
      if(!uuid(id)||(auto?!uuid(ticket):!staff&&(!uuid(request)||!['confirm','abandon'].includes(action))))return respond({code:'invalid'},400);
      const rpc=async(name,data,user=false)=>{
        const res=await http(project+'/rest/v1/rpc/'+name,{method:'POST',signal:AbortSignal.timeout(7000),
          headers:{apikey:user?env('SUPABASE_ANON_KEY'):service,Authorization:user?(req.headers.get('Authorization')||''):'Bearer '+service,
          'Content-Type':'application/json'},body:JSON.stringify(data)});
        if(!res.ok)throw Error('rpc');
        return res.json();
      };
      const db=(operation,k=null,n=null)=>rpc('parcel_payment_server_v4',
        {p_action:operation,p_id:id,p_key:k,p_amount:n,p_request:staff||auto?null:request});
      if(action==='abandon')return respond({ok:(await db('abandon')).ok===true});
      const secret=env('TOSS_SECRET_KEY');
      if(!secret)return respond({code:'review'});
      let state, paymentKey, amount;
      if(staff||auto){
        const auth=auto?await rpc("parcel_consume_ticket_v5",{p_id:id,p_ticket:ticket}):await rpc('retail_parcel_staff_v4',{p_action:action,p_id:id,p_data:{}},true);
        if(!auth?.ok)return respond({code:'denied'},403);
        const row=await db('read');
        if(!row.ok||!['refunding','confirming'].includes(row.state))return respond({code:'state'});
        state=row.state;paymentKey=row.key;amount=row.total;
      }else{
        if(typeof key!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(key)||!Number.isSafeInteger(total)||total<1)return respond({code:'invalid'});
        const claim=await db('claim',key,total);
        if(!claim.ok)return respond({code:'closed'});
        if(claim.state==='paid')return respond({ok:true,state:'paid'});
        state=claim.state;paymentKey=key;amount=total;
      }
      const orderId='parcel_'+id;
      const toss=async(path,data,op)=>{
        const h={'Authorization':'Basic '+btoa(secret+':'),'Content-Type':'application/json'};
        if(data)h['Idempotency-Key']=orderId+'_'+op;
        const r=await http('https://api.tosspayments.com/v1/payments/'+path,{
          method:data?'POST':'GET',headers:h,body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(12000)});
        if(!r.ok)return null;
        const x=await r.json();
        if(x.paymentKey!==paymentKey||x.orderId!==orderId||x.totalAmount!==amount||x.currency!=='KRW')throw Error('mismatch');
        return x;
      };
      const path=encodeURIComponent(paymentKey);
      let payment;
      if(action==='confirm')payment=await toss('confirm',{orderId,amount,paymentKey},'confirm');
      if(!payment)payment=await toss(path);
      if(state==='refunding'&&action==='refund'&&payment?.status==='DONE'&&payment.balanceAmount===amount)
        payment=await toss(path+'/cancel',{cancelReason:'택배 발송 전 전체 취소'},'refund');
      let op;
      if(state==='confirming'&&payment?.status==='DONE'&&payment.balanceAmount===amount)op='paid';
      if(state==='confirming'&&(['EXPIRED','ABORTED'].includes(payment?.status)||(payment?.status==='CANCELED'&&payment.balanceAmount===0)))op='failed';
      if(state==='refunding'&&payment?.status==='CANCELED'&&payment.balanceAmount===0)op='refunded';
      if(!op)return respond({code:'review'});
      const done=await db(op,paymentKey,amount);
      return respond({ok:!!done.ok,state:done.state});
    }catch{return respond({code:'review'});}
  };
}
