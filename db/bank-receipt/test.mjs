// Fresh cluster for this invocation only. The launcher never reads a connection string.
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,unlinkSync,rmSync,readFileSync,existsSync,cpSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomBytes,randomInt} from 'node:crypto';

import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),pg=require('pg');
const read=f=>readFileSync(path.resolve(import.meta.dirname,'../..',f),'utf8').replaceAll('\r','');
const native=path.resolve(path.dirname(require.resolve('@embedded-postgres/windows-x64')),'../native');
const root=path.resolve(os.tmpdir());
const temp=mkdtempSync(path.join(root,'receipt-pg-'));
const data=path.join(temp,'data'), file=path.join(temp,'role.txt'), log=path.join(temp,'pg.log');
const port=randomInt(49152,63000),password=randomBytes(32).toString('hex');
const clients=[];
const bin=path.join(temp,'native/bin');
function run(name,args){
 const proc=spawnSync(path.join(bin,name+'.exe'),args,{cwd:temp,windowsHide:true,encoding:'utf8',timeout:35000,
    env:{SystemRoot:process.env.SystemRoot,PATH:bin+';'+process.env.SystemRoot+'\\system32',TEMP:temp,TMP:temp,LANG:'C'}});
 if(proc.status!==0)throw Error(name+' '+(proc.error?.message||proc.stderr?.slice(-380)||'failed'));
}
async function open(database){
 const c=new pg.Client({host:'127.0.0.1',port,user:'mockrunner',password,database,ssl:false,connectionTimeoutMillis:3500,
   statement_timeout:9000,application_name:'offline-cash-lab',options:'-c timezone=UTC'});
 await c.connect();clients.push(c);return c;
}
let started=false;
try{
 cpSync(native,path.dirname(bin),{recursive:true});
 writeFileSync(file,password+'\n',{flag:'wx'});
 run('initdb',['-D',data,'-U','mockrunner','--no-locale','-E','UTF8','--no-sync','--auth=scram-sha-256','--pwfile='+file]);
 unlinkSync(file);
 writeFileSync(path.join(data,'postgresql.auto.conf'),"listen_addresses='127.0.0.1'\nport="+port+"\nmax_connections=10\nshared_buffers='16MB'\n");
 run('pg_ctl',['-D',data,'-l',log,'-w','-t','15','start']);started=true;
 const rootClient=await open('postgres');
 await rootClient.query('create database receipt_mock');
const admin = {sub:'11111111-1111-4111-8111-111111111111',role:'authenticated',app_metadata:{role:'admin'}};
function session(db) {
  const exec = q => db.exec ? db.exec(q) : db.query(q);
  const rows = async (q,...params) => (await db.query(q,params)).rows;
  const one = async (...args) => (await rows(...args))[0];
  async function change(id,paid=true,by='manual',role='admin'){
    const claims={...admin,app_metadata:{role}};
    await one("select set_config('request.jwt.claims',$1,false)",JSON.stringify(claims));
    await exec("set role authenticated");
    try {
      return (await one("select public.retail_order_change($1,'paid',null,$2,$3) result",id,String(paid),JSON.stringify({paidBy:by}))).result;
    } finally {await exec("reset role; reset request.jwt.claims");}
  }

  async function order(no,extra={},old=false){
    const d={no,serverAt:new Date().toISOString(),mode:'delivery',pay:'무통장입금',status:'received',paid:false,
      receiptType:'income',receiptNo:'010-0000-0000',total:15000,sub:15000,
      items:[{pid:'A',name:'상품',unit:'개',opt:'',price:5000,sum:15000,qty:3}],...extra};
    return one("insert into retail_orders(id,data,status,created_at) values ($1,$2,$3,now()-($4::int*interval '1 day'))",no,d,d.status,old?1:0);
  }
  return {db,exec,one,rows,order,change};
}
const a=session(await open('receipt_mock')),b=session(await open('receipt_mock')),s=a;
  const base=read('db/security/test/00_mock_supabase.sql')
    .replace("create extension pgcrypto schema extensions;",()=>"create function extensions.digest(text,text) returns bytea language sql immutable as $$ select sha256(convert_to($1,'UTF8')) $$;");
  await s.exec(base);
  const dump=read('supabase/schema-20261213.sql');
  function table(name){
    const start=dump.indexOf('CREATE TABLE IF NOT EXISTS '+name);
    if(start===-1) throw Error('fixture schema drift');
    return dump.slice(start,dump.indexOf(');\n',start)+3);
  }
  await s.exec('create schema retail_private; create schema claim_guardian;'+
    table('"retail_private"."business_invoices"')+table('"claim_guardian"."reviews"')+
    'alter table retail_private.business_invoices add primary key(order_id);alter table claim_guardian.reviews add primary key(claim_id);');
  await s.exec(read('supabase/migrations/20261225090000_retail_order_change.sql'));
  const guard=read('supabase/migrations/20261225220000_admin_domain_and_card_guard.sql');
  await s.exec('begin; '+guard.slice(guard.indexOf('create or replace function public.app_role')));
  const shape=read('supabase/migrations/20261231223000_order_guards.sql');
  await s.exec(shape.slice(0,shape.indexOf('create or replace function retail_private.bulk_order_guard'))+'commit;');

await a.exec("create schema net; create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int) returns bigint language sql as 'select 1::bigint'");
await a.exec('begin;'+read('supabase/migrations/20270101105455_retail_bank_receipt.sql')+'commit;');
await a.exec('begin;'+read('supabase/migrations/20270101113611_retail_receipt_singleton_guard.sql')+'commit;');
await a.exec("select public.bank_receipt_health('OK')");
// Exercise the activation predicate in a throwaway cluster without wall-clock dependence.
await a.exec("create schema cron; create table cron.planned(job text,schedule text,command text); create function cron.schedule(text,text,text) returns void language sql as 'insert into cron.planned values ($1,$2,$3)'");
const arm=read('supabase/migrations/20270101114426_retail_bank_receipt_activation.sql').replace("'2027-01-09 00:00:00+09'","now()+interval '8 days'");
await a.exec("select public.bank_receipt_health('GET_FORBIDDEN_REQUEST')");
await assert.rejects(a.exec(arm),/Check receipt gateway/);
assert.equal((await a.one("select enabled from bank_receipt.control")).enabled,false);
await a.exec("select public.bank_receipt_health('OK')");
await assert.rejects(a.exec(arm.replace("8 days","1 day")),/notice period/);
await a.exec('begin');await a.exec(arm);
assert.equal((await a.one("select command from cron.planned")).command,'select bank_receipt.tick()');
await a.order('EARLY');await a.change('EARLY');
assert.equal((await a.one("select count(*)::int n from bank_receipt.jobs")).n,0);
await a.exec('rollback');
console.log('PASS disabled on refused API / activation gate / no early backfill');

const state=async id=>(await a.one("select state from bank_receipt.jobs where oid=$1 and event=''",id))?.state;
const take=async (x=a)=>(await x.one('select public.bank_receipt_take() j')).j;
const result=async (j,state='DONE',key='test-key')=>(await a.one('select public.bank_receipt_finish($1,$2,$3,$4,null) ok',j.ref,j.lease,state,key)).ok;
// Exercise the real cutover in an isolated transaction. Freeze the scheduled
// date relative to this transaction so this test also runs after Jan 9.
const instant=read('supabase/migrations/20270101120940_retail_bank_receipt_new_only.sql').replaceAll("'2027-01-09 00:00:00+09'","(now()+interval '8 days')");
await a.exec("create table cron.job(active boolean,jobname text,schedule text,command text)");
await a.exec('begin');
await a.exec(instant);
assert.equal((await a.one('select starts_at from bank_receipt.control')).starts_at,null);
await a.exec(arm);
await a.exec('savepoint offline');
await assert.rejects(a.exec(instant),/scheduler before cutover/);
await a.exec('rollback to offline');
await a.exec("insert into cron.job select true,* from cron.planned");
await a.exec("update bank_receipt.control set checked_at=now()-interval '2 hours'");
await a.exec('savepoint stale');
await assert.rejects(a.exec(instant),/gateway/);
await a.exec('rollback to stale');
await a.exec("select public.bank_receipt_health('OK')");
const requested={receiptRoute:'toss_optin_v1'};
await a.order('PREVIOUS',requested,true);
await a.order('PREVIOUS2',{},true);
await a.exec(instant);
assert.equal((await a.one("select starts_at between now() and clock_timestamp() as ok from bank_receipt.control")).ok,true);
const firstCut=(await a.one("select starts_at::text as cut from bank_receipt.control")).cut;
await a.exec(instant);
assert.equal((await a.one("select starts_at::text as cut from bank_receipt.control")).cut,firstCut);
// now() is fixed at transaction start. Simulate subsequent new checkouts.
await a.exec("update bank_receipt.control set starts_at=now()-interval '1 minute'");
for(const id of ['PREVIOUS','PREVIOUS2']){
 await a.change(id);assert.equal(await state(id),undefined);
}
for(const [id,opts,wanted] of [
 ['FRESH',{...requested},'READY'],['PICK',{...requested,mode:'pickup',receiptType:'expense',receiptNo:'1234567890'},'READY'],
 ['STALE',{},'REVIEW'],['OLDSERVER',{...requested,serverAt:'2000-01-01T00:00:00Z'},'REVIEW'],
 ['NO',{receiptType:'none'}],['PLASTIC',{...requested,pay:'카드(토스페이먼츠)'}],['PACK',{...requested,mode:'parcel'}]
]){
 await a.order(id,opts);assert.equal(await state(id),undefined);
 await a.change(id);assert.equal(await state(id),wanted,id);
}
assert.equal((await a.one("select reason from bank_receipt.jobs where oid='STALE'")).reason,'MANUAL');
assert.equal((await a.one("select count(*)::int n from bank_receipt.jobs where state='READY'")).n,2);
await a.exec('rollback');
console.log('PASS instant activation, stale client manual, earlier orders excluded, new opt-ins only');
await a.order('OFF');await a.change('OFF');assert.equal(await state('OFF'),undefined);
await a.exec("update bank_receipt.control set starts_at=now()-interval '1 minute', enabled=true, health='OK',checked_at=now()");
await a.order('OLD',{},true);await a.change('OLD');assert.equal(await state('OLD'),undefined);
await a.order('ROLL');await a.exec('begin');await a.change('ROLL');await a.exec('rollback');assert.equal(await state('ROLL'),undefined);
for(const [id,opts,wanted] of [
 ['UNSOLICITED',{receiptType:'none'}],['CARD',{pay:'카드(토스페이먼츠)'}],['PG',{pg:{}}],['PARCEL',{mode:'parcel'}],
 ['WHOLESALE',{businessPricing:true}],['MISSING',{pay:''}],['WRONG',{total:1},'REVIEW'],['BAD',{receiptNo:'00abc'},'REVIEW'],
 ['ZERO',{receiptType:'expense',receiptNo:'0000000000'},'REVIEW'],['CANCELLED',{status:'canceled'},'REVIEW']
]){
 await a.order(id,opts);await a.change(id);assert.equal(await state(id),wanted,id);
}
console.log('PASS gate / historical / rollback / non-target / invalid');
await a.order('MOCK-ONE');
await Promise.all([a.change('MOCK-ONE'),b.change('MOCK-ONE',true,'auto')]);
assert.equal(await state('MOCK-ONE'),'READY');
await a.exec('begin');let j=await take();assert.equal(j.op,'ISSUE');assert.equal(j.amount,15000);assert.equal(await take(b),null);await a.exec('commit');
await a.exec("update bank_receipt.jobs set due=now() where oid='MOCK-ONE'");
const k=await take();assert.equal(k.op,'LOOKUP');assert.equal(k.ref,j.ref);assert.equal(await result(j),false);
assert.equal(await result(k,'IN_PROGRESS'),true);assert.equal(await take(),null);
await a.exec("update bank_receipt.jobs set due=now() where oid='MOCK-ONE'");
j=await take();assert.equal(j.op,'LOOKUP');assert.equal(await result(j),true);
await a.change('MOCK-ONE',false);await a.change('MOCK-ONE');assert.equal(await take(),null);
console.log('PASS manual+automatic / row lock / expired lease / pending / duplicate');
await a.order('CHECK',{mode:'pickup',receiptType:'expense',receiptNo:'123-45-67890'});await a.change('CHECK',true,'auto');
j=await take();assert.equal(j.kind,'expense');assert.equal(j.number,'1234567890');await result(j);
await a.order('CHANGED');await a.change('CHANGED');await a.change('CHANGED',false);assert.equal(await take(),null);assert.equal(await state('CHANGED'),'REVIEW');
await a.order('LEGACY');await a.exec("update retail_orders set data=data||'{\"paid\":true}' where id='LEGACY'");assert.notEqual(await state('LEGACY'),'READY');
console.log('PASS business receipt / unmark / legacy');
const tick='select bank_receipt.tick()';
await a.exec("insert into claim_guardian.reviews(claim_id,order_id,product_id,amount,outcome,changed_at) values('x1','MOCK-ONE','A',6000,'transfer_approved',now())");
await a.exec(tick);assert.equal(await take(),null);
await a.exec("update claim_guardian.reviews set outcome='transfer_recorded';"+tick);
j=await take();assert.equal(j.op,'CANCEL');assert.equal(j.full,false);assert.equal(j.amount,6000);
await result(j,'DONE','cx1');await a.exec(tick);assert.equal(await take(),null);
for(const id of ['x2','x3']){
 await a.exec("insert into claim_guardian.reviews(claim_id,order_id,product_id,amount,outcome,changed_at) values('"+id+"','MOCK-ONE','A',6000,'transfer_recorded',now())");
}
await a.exec(tick);j=await take();assert.equal(j.op,'CANCEL');assert.deepEqual(j.previous,['cx1']);assert.equal(await take(b),null);
await result(j,'DONE','cx2');await a.exec("update bank_receipt.jobs set due=now() where state='READY'");assert.equal(await take(),null);
console.log('PASS recorded refunds only / repeated amount / cap / no double');
for(const role of ['anon','authenticated']){
 await a.exec('set role '+role);
 for(const q of ['select public.bank_receipt_take()', 'select * from bank_receipt.jobs','select public.bank_receipt_report()', 'select bank_receipt.wake(true)']){
  await assert.rejects(a.exec(q),e=>e.code==='42501');
 }
 await a.exec('reset role');
}
await a.one("select set_config('request.jwt.claims',$1,false)",JSON.stringify(admin));await a.exec('set role authenticated');
const report=await a.one('select public.bank_receipt_report() as r');assert.ok(report.r.ready&&report.r.rows.length);assert.ok(!JSON.stringify(report).includes('test-key'));await a.exec('reset role; reset request.jwt.claims');
await a.exec('select bank_receipt.wake(true)');const sig=await a.one("select id from bank_receipt.signal where probe limit 1");
await a.exec('set role service_role');
for(const mode of ['probe',null])assert.equal((await a.one('select public.bank_receipt_open($1) v',sig.id)).v,mode);
await a.exec('reset role');
await a.order('SAFE');await a.exec('alter table bank_receipt.jobs rename to broken');
assert.ok((await a.change('SAFE')).ok);assert.ok((await a.one("select data from retail_orders where id='SAFE'")).data.paid);
console.log('PASS permissions / one-time signal / order survives receipt failure');

}catch(e){
 console.error(String(e.message).replaceAll(password,'[private]').slice(0,600),e.where||'');
 if(existsSync(log)&&!started)console.error(readFileSync(log,'utf8').slice(-340));
 process.exitCode=1;
}finally{
 await Promise.allSettled(clients.map(c=>c.end()));
 if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
 if(path.dirname(temp)===root&&path.basename(temp).startsWith('receipt-pg-')&&!existsSync(path.join(data,'postmaster.pid')))
   rmSync(temp,{recursive:true,force:true,maxRetries:3});
}
