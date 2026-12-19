'use strict';
// Server-side protocol only. No network client, credentials, timers or production entry point.
const FUJI='7c1ba280-6048-4a13-a797-f2d9314dc13f';
const REGISTER='/lrm02b-edi/edi/registerOrderData';
const LOOKUP='/lrm02b-edi/edi/inquirySlipNoMulti';
function check(ok,field){
  if(!ok) throw new Error('Invalid '+field);
}
function field(value,limit,name){
  check(typeof value==='string' && value.trim() && value.length<=limit && !/[\x00-\x1f]/.test(value),name);
  return value.trim();
}
function phone(v){
  const n=field(v,50,'phone').replace(/[ -]/g,'');
  check(/^0\d{8,11}$/.test(n),'phone');
  return n;
}
function eligible(o){
  return o?.mode==='parcel' && o.sku===FUJI && o.status==='packing' &&
    ['bank','paid'].includes(o.pay_state) && !o.waybill && !o.delivered_at &&
    o.item==='경산 부사사과' && o.spec==='3kg · 국내산(경북 경산)' && o.price===12800;
}
function request(path,o,c,clock){
  check(eligible(o),'parcel state');
  const code=v=>typeof v==='string' && /^\d{8}$/.test(v);
  check(code(c.custCd)&&code(c.userId),'contract');
  check(typeof o.id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(o.id),'order');
  const line={custCd:c.custCd,fixTakeNo:o.id};
  if(path===REGISTER){
    check(['010','020','030','040'].includes(c.fareTy),'fare type');
    check(Number.isInteger(c.dlvFare)&&c.dlvFare>0&&c.dlvFare<=9999999,'contract fare');
    check(/^\d{5}$/.test(o.postal),'postal');
    const takeDt=new Date(clock.getTime()+9*3600000).toISOString().slice(0,10).replaceAll('-','');
    Object.assign(line,{takeDt,slipNo:'',sndCustNm:field(c.name,50,'sender'),
      sndCustAddr:field(c.address,1000,'sender address'),sndTelNo:phone(c.phone),
      rcvCustNm:field(o.receiver,50,'receiver'),rcvCustAddr:field(o.address,1000,'address'),
      rcvTelNo:phone(o.phone),fareTy:c.fareTy,qty:1,dlvFare:c.dlvFare,
      goodsNm:o.item,goodsOpt:o.spec,goodsAmt:o.price,inQty:1,mrgYn:'N'});
    if(c.boxTyCd!=null)line.boxTyCd=field(c.boxTyCd,5,'box type');
  }else check(path===LOOKUP,'operation');
  return {method:'POST',path,headers:{'Content-Type':'application/json'},body:{userId:c.userId,data:[line]}};
}
function interpret(path,id,response){
  const review={state:'review'};
  const r=response?.body;
  if(response?.status!==200 || r?.sttsCd!=='SUCCESS'||!Array.isArray(r.data)||r.data.length!==1)return review;
  const row=r.data[0];
  if(row?.fixTakeNo!==id)return review;
  if(path===REGISTER)return row.resultCd==='TRUE'?{state:'registered'}:
    row.resultCd==='FALSE'?{state:'rejected'}:review;
  if(path!==LOOKUP || !Array.isArray(row.data1))return review;
  if(row.resultCd!==undefined && row.resultCd!=='TRUE')return review;
  if(!row.data1.length)return {state:'waiting'};
  if(row.data1.some(s=>!s||!['Y','N'].includes(s.delYn)))return review;
  const active=row.data1.filter(s=>s.delYn==='N');
  if(active.length!==1)return review;
  const s=active[0];
  if((s.resultCd??row.resultCd)!=='TRUE'||typeof s.slipNo!=='string'||!/^\d{11}$/.test(s.slipNo))return review;
  return {state:'printed',carrier:'logen',waybill:s.slipNo};
}
// Claim before dispatch. A lost response must never cause automatic re-registration.
function adapter({store,contract,exchange,now=()=>new Date()}){
  const send=async(req,id)=>{
    try{return interpret(req.path,id,await exchange(req));}
    catch{return {state:'review'};}
  };
  return {
    async register(id){
      const o=await store.read(id);
      if(!eligible(o))return {state:'blocked'};
      const req=request(REGISTER,o,contract,now());
      if(!await store.claim(id,contract.custCd))return {state:'duplicate'};
      const result=await send(req,id);
      await store.finish(id,result.state);
      return result;
    },
    async lookup(id){
      const o=await store.read(id);
      if(!eligible(o)||o.contract!==contract.custCd||!['registered','review'].includes(o.phase))
        return {state:'blocked'};
      const result=await send(request(LOOKUP,o,contract,now()),id);
      if(result.state!=='printed')return result;
      return await store.record(id,result.waybill)?result:{state:'review'};
    }
  };
}
// Construct only. Credentials belong in the server's secret store, never in a log.
function testRequest(req,secret){
  check(typeof secret==='string' && secret.trim() && !/[\r\n]/.test(secret),'secret');
  check(req.method==='POST' && [REGISTER,LOOKUP].includes(req.path),'route');
  return new Request('https://topenapi.ilogen.com'+req.path,{
    method:'POST',redirect:'error',headers:{'Content-Type':'application/json',secretKey:secret},
    body:JSON.stringify(req.body)
  });
}
module.exports={adapter,interpret,eligible,request,testRequest,FUJI,REGISTER,LOOKUP};
