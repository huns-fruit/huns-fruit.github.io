'use strict';
// In-memory PostgreSQL. No production connection or HTTP implementation.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const {adapter,interpret,eligible,request,testRequest,FUJI,REGISTER,LOOKUP}=require('./adapter.cjs');
const db=new PGlite();
const read=f=>fs.readFileSync(path.join(__dirname,'../../supabase/migrations',f+'.sql'),'utf8');
const query=async(sql,...args)=>(await db.query(sql,args)).rows[0];
const rpc=async(sql,...args)=>(await query('select public.'+sql+' as result',...args)).result;
const staff=(action,id,data={})=>rpc('retail_parcel_staff_v4($1,$2,$3)',action,id,JSON.stringify(data));
const catalog=()=>rpc('retail_parcel_catalog_v4()');
const orders='hoonie_parcel_private.orders_v3';
const ready="status='packing' and pay_state in ('paid','bank') and waybill is null and delivered_at is null";
const store={
  read:id=>query("select 'parcel' as mode,id,sku,item,spec,price,freight,receiver,phone,address,postal,status,pay_state,waybill,delivered_at,phase,contract from "+orders+" left join dispatch on oid=id where id=$1",id),
  claim:async(id,code)=>!!await query("insert into dispatch(oid,contract,phase) select id,$2,'review' from "+orders+" where id=$1 and sku=$3 and "+ready+" on conflict do nothing returning oid",id,code,FUJI),
  finish:(id,state)=>query("update dispatch set phase=$2 where oid=$1 and phase='review' and slip is null",id,state),
  record:async(id,slip)=>{
    try{return !!await query("update dispatch set slip=$2,phase='printed' where oid=$1 and slip is null and exists(select 1 from "+orders+" where id=$1 and "+ready+") returning oid",id,slip);}
    catch(e){if(e.code==='23505')return false;throw e;}
  }
};
async function init(){
  await db.exec("create role service_role;create role anon;create role authenticated;create schema auth;create schema hoonie_parcel_private;"+
    "create function auth.uid() returns uuid language sql as 'select gen_random_uuid()';"+
    "create function public.app_role() returns text language sql as $$select 'admin'::text$$;"+
    "create table hoonie_parcel_private.settings(id boolean,enabled boolean);insert into hoonie_parcel_private.settings values(true,false);"+
    "create table hoonie_parcel_private.orders(status text);create function hoonie_parcel_private.maintenance_v1() returns boolean language sql as 'select false';"+
    "create schema cron;create table cron.job(jobid bigserial,jobname text unique,schedule text,command text,active boolean default true);"+
    "create function cron.schedule(text,text,text) returns bigint language sql as $$insert into cron.job(jobname,schedule,command) values($1,$2,$3) returning jobid$$;"+
    "create function cron.unschedule(bigint) returns boolean language sql as $$delete from cron.job where jobid=$1 returning true$$;");
  for(const name of ['20261219112500_parcel_v3','20261219113000_parcel_card_tracking','20261219115500_parcel_check',
    '20261219145500_parcel_fuji','20261219150000_parcel_fuji_stock','20261219152000_parcel_stock_display']){
    const parts=read(name).split('$job$');
    if(name==='20261219145500_parcel_fuji')parts[0]=parts[0].replaceAll('now()',"(timestamptz '2026-12-21 10:00+09')");
    await db.exec(parts.join('$job$'));
  }
  await db.exec('create temp table dispatch(oid uuid primary key,contract text,phase text,slip text unique)');
  assert.deepEqual((await catalog()).offers,[]);
  await db.exec('update hoonie_parcel_private.gate_v3 set enabled=true,card_enabled=true;update hoonie_parcel_private.goods_v3 set enabled=true');
}
const contract={custCd:'00000001',userId:'00000001',fareTy:'030',dlvFare:4321,name:'모의매장',phone:'01000000000',address:'가상시 시험로 1'};
const fixture=(id,line)=>({status:200,body:{sttsCd:'SUCCESS',data:[{fixTakeNo:id,...line}]}});
const printed=slipNo=>({slipNo,delYn:'N',resultCd:'TRUE'});
let calls=0,slips=[],lost=false,expectedDate='20261222',registrations=0;
const exchange=async req=>{
  calls++;
  const dummy=crypto.randomUUID();
  const wire=testRequest(req,dummy);
  assert.equal(wire.headers.get('secretKey'),dummy);
  assert.equal(new URL(wire.url).origin,'https://topenapi.ilogen.com');
  assert.deepEqual(await wire.json(),req.body);
  assert.equal(req.method,'POST');
  const [x]=req.body.data;
  assert.equal(req.body.data.length,1);
  assert.equal(req.body.userId,contract.userId);
  if(req.path===REGISTER){
    registrations++;
    assert.equal(x.takeDt,expectedDate);assert.equal(x.qty,1);assert.equal(x.dlvFare,4321);
    assert.equal(x.slipNo,'');assert.equal(x.goodsAmt,12800);assert.equal(x.goodsNm,'경산 부사사과');
    assert.equal(x.rcvCustAddr,'가상시 시험로 20');assert.equal(x.rcvCustNm,'모의수령인');
    if(lost)throw Error('mock response lost');
    return fixture(x.fixTakeNo,{resultCd:'TRUE'});
  }
  assert.equal(req.path,LOOKUP);
  assert.deepEqual(Object.keys(x).sort(),['custCd','fixTakeNo']);
  return fixture(x.fixTakeNo,{data1:slips});
};
const make=()=>adapter({store,contract,exchange,now:()=>new Date(expectedDate==='20261222'?'2026-12-22T14:59:59Z':'2026-12-22T15:00:00Z')});
const run=make();
async function order(phone,card,total){
  const key=crypto.randomUUID(),g=(await catalog()).offers[0];
  const r=await rpc("retail_parcel_request_v4($1,$2,$3,'모의수령인',$4,'12345','가상시 시험로 20',true,true,$5,$6)",FUJI,key,g.version,phone,total,card);
  assert(r.ok);return {id:r.id,key};
}
async function test(){
  await init();
  const {id,key}=await order('01000000001',true,12800);
  assert.equal((await run.register(id)).state,'blocked');
  for(const action of ['claim','paid']){
    const r=await rpc("parcel_payment_server_v4($1,$2,'dummy',12800,$3)",action,id,key);
    assert(r.ok);
  }
  const o=await store.read(id);
  assert.throws(()=>testRequest(request(REGISTER,o,contract,new Date()),''));
  assert.throws(()=>testRequest({method:'POST',path:'/unexpected'},crypto.randomUUID()));
  for(const mode of ['pickup','delivery'])assert(!eligible({...o,mode}));
  for(const pay_state of ['reserved','refunded','refunding','void'])assert(!eligible({...o,pay_state}));
  for(const k of ['userId','custCd','fareTy','dlvFare','phone','address'])assert.throws(()=>request(REGISTER,o,{...contract,[k]:null},new Date()));
  assert.equal(calls,0);
  const attempts=await Promise.all([run.register(id),make().register(id)]);
  assert.deepEqual(attempts.map(x=>x.state).sort(),['duplicate','registered']);
  assert.equal(registrations,1);
  assert.equal((await run.lookup(id)).state,'waiting');
  console.log('PASS card 12800, free to buyer, separate mock contract cost, one registration, awaiting print');
  const number='01234567890';
  for(const data1 of [[printed('123')],[printed(number),printed('00222222222')],[{...printed(number),delYn:'Y'}],[{...printed(number),resultCd:'FALSE'}]]) {
    assert.equal(interpret(LOOKUP,id,fixture(id,{data1})).state,'review');
  }
  for(const bad of [null,{status:401},fixture('wrong',{resultCd:'TRUE'}),{status:200,body:{sttsCd:'PARTIAL SUCCESS'}}])
    assert.equal(interpret(REGISTER,id,bad).state,'review');
  assert.equal(interpret(REGISTER,id,fixture(id,{resultCd:'FALSE'})).state,'rejected');
  slips=[printed(number)];
  const result=await run.lookup(id);
  assert.equal(result.waybill,number);
  assert.equal((await store.read(id)).status,'packing');
  assert.equal((await staff('sent',id,{carrier:result.carrier,waybill:result.waybill})).ok,true);
  assert.equal((await rpc("retail_parcel_track_v4($1,'01000000001')",id)).waybill,number);
  assert.equal((await run.register(id)).state,'blocked');
  console.log('PASS invalid, deleted, multiple and unmatched slips held; printed -> packing -> simulated handoff -> tracking');
  const job=await query('select command from cron.job where jobname=$1','dangu-parcel-fuji-20261223');
  await db.exec(job.command.replaceAll('now()',"(timestamptz '2026-12-23 00:00+09')"));
  expectedDate='20261223';
  const bank=(await order('01000000002',false,16300)).id;
  assert.equal((await run.register(bank)).state,'blocked');
  assert((await staff('ready',bank)).ok);
  lost=true;
  assert.equal((await run.register(bank)).state,'review');
  assert.equal((await make().register(bank)).state,'duplicate');
  assert.equal(registrations,2);
  assert.equal((await run.lookup(bank)).state,'review'); // same slip already attached to first order
  slips=[printed('01111111111')];
  assert.equal((await run.lookup(bank)).state,'printed');
  assert.equal((await catalog()).offers[0].remaining,28);
  console.log('PASS bank 16300, midnight KST, lost response, restart duplicate blocked, duplicate slip blocked, recovery; stock 28');
  const canceled=(await order('01000000003',false,16300)).id;
  assert((await staff('ready',canceled)).ok);
  assert((await staff('cancel',canceled,{refund_checked:true})).ok);
  const before=calls;
  assert.equal((await run.register(canceled)).state,'blocked');
  assert.equal((await run.lookup(canceled)).state,'blocked');
  assert.equal(calls,before);
  assert.equal((await catalog()).offers[0].remaining,28);
  console.log('PASS canceled before dispatch, stock restored; test request constructed only, no network');
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>db.close());
