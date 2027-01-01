// A single DB reservation permits one POST. Every subsequent attempt is a GET.
const API = 'https://api.tosspayments.com/v1/cash-receipts';
const day = ms => new Date(ms + 32400000).toISOString().slice(0,10);
const type = j => j.kind === 'income' ? '소득공제' : '지출증빙';
const safe = x => typeof x === 'string' && /^[A-Z][A-Z_0-9]{1,63}$/.test(x) ? x : 'UPSTREAM';
const review = reason => ({state:'REVIEW',reason});
const unknown = reason => ({state:'UNKNOWN',reason});

export function client(secret, send=fetch) {
  return async (path, body, id) => {
    try {
      const resp = await send(API + path,{
        redirect:'error', method:body?'POST':'GET',signal:AbortSignal.timeout(11000),
        headers:{Authorization:'Basic '+btoa(secret+':'),'Content-Type':'application/json',
          ...(body?{'Idempotency-Key':'BR-'+id}:{})},
        body:body?JSON.stringify(body):undefined
      });
      return {status:resp.status,data:await resp.json()};
    } catch { return {status:0}; }
  };
}

export async function probe(call) {
  const {status,data}=await call('?requestDate='+day(Date.now())+'&limit=1');
  if(status===200 && Array.isArray(data?.data) && typeof data.hasNext==='boolean') return 'OK';
  return status ? 'GET_'+safe(data?.code).slice(0,55) : 'CONNECT_FAILED';
}

function inspect(j,x) {
  if(!x || !x.receiptKey || typeof x.receiptKey!=='string' || x.receiptKey.length>200) return unknown('INCOMPLETE');
  if(x.orderId!==j.orderId || x.transactionType!==(j.cancel?'CANCEL':'CONFIRM') ||
     x.type!==type(j) || x.amount!==j.amount || x.taxFreeAmount!==j.amount ||
     (j.key && j.key!==x.receiptKey) || (j.cancel && j.previous.includes(x.receiptKey)))
    return review('MISMATCH');
  if(x.issueStatus==='FAILED') return review('TOSS_FAILED');
  if(!['IN_PROGRESS','COMPLETED'].includes(x.issueStatus)) return unknown('STATE');
  return {state:x.issueStatus==='COMPLETED'?'DONE':'IN_PROGRESS',key:x.receiptKey};
}

async function find(j,call) {
  const start=Date.parse(j.sentAt), stop=Date.now()+24000;
  if(!Number.isFinite(start))return review('TIME');
  const hits=[];
  for(const date of new Set([day(start),day(start+180000)])) {
    let cursor='';
    for(let page=0;;page++) {
      if(page>=25 || Date.now()>stop)return unknown('PAGING');
      const {status,data}=await call('?requestDate='+date+'&limit=500'+cursor);
      if(status!==200 || !Array.isArray(data?.data))return unknown('GET_FAILED');
      for(const x of data.data) {
        if(x?.orderId!==j.orderId || x.transactionType!==(j.cancel?'CANCEL':'CONFIRM'))continue;
        if(j.cancel && (j.previous.includes(x.receiptKey) ||
           (j.key && j.key!==x.receiptKey)))continue;
        if(j.cancel && !j.key && (!Date.parse(x.requestedAt) ||
           Math.abs(Date.parse(x.requestedAt)-start)>180000))return review('REFUND_TIME');
        hits.push(x);
      }
      if(data.hasNext===false)break;
      if(data.hasNext!==true || !Number.isSafeInteger(data.lastCursor))return unknown('BAD_CURSOR');
      cursor='&cursor='+data.lastCursor;
    }
  }
  if(!hits.length)return unknown('NOT_FOUND');
  return hits.length===1 ? inspect(j,hits[0]) : review('MULTIPLE');
}
export async function processJob(j,call) {
  if(!j || !Number.isSafeInteger(j.amount) || j.amount<1 || !['income','expense'].includes(j.kind)
    || !/^BR-[0-9a-f-]{36}$/.test(j.orderId) || !/^[0-9a-f-]{36}$/.test(j.ref))return review('JOB');
  if(j.op==='LOOKUP')return find(j,call);
  let path='', body;
  if(j.op==='ISSUE' && !j.cancel && j.orderId==='BR-'+j.ref &&
    (j.kind==='income'?/^01(0[0-9]{8}|[16789][0-9]{7,8})$/:/^[0-9]{10}$/).test(j.number)) {
    body={orderId:j.orderId,orderName:'훈이네과일야채 면세 농산물',type:type(j),
      customerIdentityNumber:j.number,amount:j.amount,taxFreeAmount:j.amount};
  } else if(j.op==='CANCEL' && j.cancel && j.originalKey && !['.','..'].includes(j.originalKey)){
    path='/'+encodeURIComponent(j.originalKey)+'/cancel';
    body=j.full?{}:{amount:j.amount,taxFreeAmount:j.amount};
  } else return review('PAYLOAD');
  const {status,data}=await call(path,body,j.ref);
  if(status>=200 && status<300)return inspect(j,data);
  const code=safe(data?.code);
  if([400,401,403,404,422].includes(status) && code!=='UPSTREAM' &&
     !/ALREADY|DUPLICAT|IDEMPOT|PROCESSING|UNKNOWN|TEMPORAR|TIMEOUT|INTERNAL/.test(code))
    return review(code);
  return unknown(status?code:'NETWORK');
}

export async function dispatch(req,rpc,key,send=fetch) {
  const ticket=req.headers.get('X-Receipt-Signal');
  if(req.method!=='POST'||!ticket||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(ticket))return 401;
  const mode=await rpc('open',{p_signal:ticket});
  if(!['probe','work'].includes(mode))return 401;
  if(!/^live_(?:gsk|sk)_/.test(key)){
    await rpc('health',{p_code:'NO_LIVE_KEY'});return 503;
  }
  const call=client(key,send);
  if(mode==='probe'){
    const code=await probe(call);
    await rpc('health',{p_code:code});return code==='OK'?204:502;
  }
  const until=Date.now()+27000;
  for(let i=0;i<20 && Date.now()<until;i++){
    const j=await rpc('take',{});
    if(!j)break;
    const r=await processJob(j,call);
    if(!await rpc('finish',{p_ref:j.ref,p_lease:j.lease,p_state:r.state,p_key:r.key??null,p_reason:r.reason??null}))break;
    if(['UNAUTHORIZED_KEY','INVALID_API_KEY','FORBIDDEN_REQUEST'].includes(r.reason)){
      await rpc('health',{p_code:'AUTH_FAILED'});break;
    }
  }
  return 204;
}
