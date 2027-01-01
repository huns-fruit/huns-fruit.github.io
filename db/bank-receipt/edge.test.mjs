// node --test db/bank-receipt/edge.test.mjs. All I/O is injected and fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatch,processJob,client,probe} from '../../supabase/functions/bank-receipt/core.mjs';
import {randomUUID} from 'node:crypto';
const ref=randomUUID(), orderId='BR-'+ref, sentAt='2027-01-01T14:59:50.000Z';
const j={op:'ISSUE',ref,orderId,sentAt,kind:'income',number:'01000000000',cancel:false,amount:11000};
const hit={orderId,receiptKey:'test',amount:j.amount,taxFreeAmount:j.amount,type:'소득공제',transactionType:'CONFIRM',issueStatus:'IN_PROGRESS'};
const send=async x=>({status:200,data:{...hit,...x}});
test('full exemption / beneficiary / no user data beyond requested identity',async()=>{
 for(const [kind,number,type] of [['income',j.number,hit.type],['expense','1234567890','지출증빙']]){
   let sent;
   const call=client('dummy',async(url,opt)=>{
     sent={url,opt};return Response.json({...hit,type});
   });
   assert.equal((await processJob({...j,kind,number},call)).state,'IN_PROGRESS');
   assert.equal(sent.url,'https://api.tosspayments.com/v1/cash-receipts');
   assert.equal(sent.opt.headers['Idempotency-Key'],orderId);
   assert.equal(sent.opt.redirect,'error');
   assert.deepEqual(JSON.parse(sent.opt.body),{type,customerIdentityNumber:number,orderName:'훈이네과일야채 면세 농산물',orderId,amount:11000,taxFreeAmount:11000});
 }
});
test('fail closed on malformed input / tax mismatch / denial / ambiguous success',async()=>{
 for(const data of [{kind:'none'},{amount:0},{number:'invalid'},{op:'OTHER'}]){
  assert.equal((await processJob({...j,...data},()=>assert.fail())).state,'REVIEW');
 }
 for(const data of [{taxFreeAmount:0},{orderId:'other'},{amount:30},{issueStatus:'FAILED'},{transactionType:'CANCEL'}]){
  assert.equal((await processJob(j,()=>send(data))).state,'REVIEW');
 }
 for(const status of [429,500,408,409,0,200]){
  assert.equal((await processJob(j,async()=>({status}))).state,'UNKNOWN');
 }
 assert.equal((await processJob(j,async()=>({status:400,data:{code:'DUPLICATED_ORDER_ID'}}))).state,'UNKNOWN');
 assert.equal((await processJob(j,client('dummy',async()=>{throw Error('private');}))).state,'UNKNOWN');
});
test('lost reply, KST midnight and cursor traversal only read history',async()=>{
 const dates=[];
 const lookup={...j,op:'LOOKUP'};
 const r=await processJob(lookup,async (path,body)=>{
   assert.equal(body,undefined);dates.push(path);
   const last=path.includes('cursor=2');
   return {status:200,data:{hasNext:!last,lastCursor:2,data:last&&path.includes('01-02')?[{...hit,issueStatus:'COMPLETED'}]:[]}};
 });
 assert.equal(r.state,'DONE');assert.equal(dates.length,4);
 for(const [rows,state] of [[[],'UNKNOWN'],[[hit,hit],'REVIEW']]){
   const x=await processJob(lookup,async()=>({status:200,data:{hasNext:false,data:rows}}));assert.equal(x.state,state);
 }
});
test('partial/full refunds with different idempotency keys and same amount reconciliation',async()=>{
 const id=randomUUID(),cancel={...j,ref:id,op:'CANCEL',cancel:true,previous:[],originalKey:'orig/1'};
 for(const full of [true,false]){
   const x=await processJob({...cancel,full},async(path,body,key)=>{
     assert.equal(path,'/orig%2F1/cancel');assert.equal(key,id);assert.notEqual(key,ref);
     assert.deepEqual(body,full?{}:{amount:11000,taxFreeAmount:11000});
     return send({transactionType:'CANCEL'});
   });
   assert.equal(x.state,'IN_PROGRESS');
 }
 const x=await processJob({...cancel,op:'LOOKUP',previous:['previous'],sentAt:'2027-01-01T10:00:00Z'},async()=>({
   status:200,data:{hasNext:false,data:['previous','current'].map(receiptKey=>({...hit,transactionType:'CANCEL',receiptKey,requestedAt:'2027-01-01T10:00:01Z'}))}
 }));
 assert.equal(x.key,'current');
});
test('server wakeup only, no payload authority, probe never sends POST',async()=>{
 const blocked=async()=>assert.fail(), req=new Request('https://localhost/',{method:'POST',headers:{'X-Receipt-Signal':ref}});
 assert.equal(await dispatch(new Request('https://localhost/'),blocked,'',blocked),401);
 assert.equal(await dispatch(req,async()=>null,'',blocked),401);
 const modes=[];
 const rpc=async op=>{modes.push(op);return 'probe'};
 assert.equal(await dispatch(req,rpc,'test_dummy',blocked),503);
 let calls=0;
 assert.equal(await dispatch(req,rpc,['live','sk','dummy'].join('_'),async(url,opt)=>{
   calls++;assert.equal(opt.method,'GET');return Response.json({data:[],hasNext:false});
 }),204);
 assert.equal(calls,1);assert.deepEqual(modes,['open','health','open','health']);
 assert.notEqual(await probe(async()=>({status:403,data:{code:'NO_ACCESS'}})),'OK');
});
test('one reservation drives one POST, result is sanitized',async()=>{
 const req=new Request('https://localhost/',{method:'POST',headers:{'X-Receipt-Signal':ref}}),lease=randomUUID();
 let sent=0,taken=false,record;
 const rpc=async(op,args)=>{
   if(op==='open')return 'work';
   if(op==='take'){if(taken)return null;taken=true;return {...j,lease}}
   assert.equal(op,'finish');record=args;return true;
 };
 assert.equal(await dispatch(req,rpc,['live','sk','dummy'].join('_'),async()=>{sent++;return Response.json({...hit,customerIdentityNumber:j.number});}),204);
 assert.equal(sent,1);assert.deepEqual(record,{p_ref:ref,p_lease:lease,p_state:'IN_PROGRESS',p_key:'test',p_reason:null});
});
