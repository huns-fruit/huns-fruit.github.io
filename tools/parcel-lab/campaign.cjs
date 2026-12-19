'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium}=require('playwright');
const {install,traffic,sku,channels,product}=require('./traffic.cjs');
const table='hoonie_parcel_private.orders_v3',goods='hoonie_parcel_private.goods_v3';
const owner={role:'admin'};
const out=path.resolve(__dirname,'../../../parcel-campaign-preview');
function visitor(i){
 return {sid:crypto.randomUUID(),source:channels[i%4],p:{p_request:crypto.randomUUID(),p_sku:sku,p_version:1,p_name:'모의고객',
 p_phone:'010'+String(i).padStart(8,'0'),p_postal:'12345',p_address:'가상시 시험로 20',p_mainland:true,p_consented:true,p_total:12800,p_card:true}};
}
module.exports=async db=>{
 await install(db);
 const api=traffic(db,(postal,addr)=>postal==='12345'&&addr==='가상시 시험로 20');
 const reset=async()=>db.query('truncate trial.sessions,'+table+';update '+goods+' set stock=30,enabled=true');
 const rpc=async(q,...params)=>(await db.query('select '+q+' result',params)).rows[0].result;
 const pay=async (id,key,act)=>rpc("parcel_payment_server_v4($1,$2,$3,12800,$4)",act,id,'test'+id,key);
 const enter=async x=>{await api.visit(x.sid,x.source);return api.submit(x.sid,x.p)};
 const advance=async()=>db.query("update "+table+" set created_at=now()-interval '65 seconds'");
 const people=Array.from({length:50},(_,i)=>visitor(i+1));
 await Promise.all(people.map(x=>api.visit(x.sid,x.source)));
 const gate=await db.connect();
 let results;
 try{
  await gate.query('begin');await gate.query('select * from hoonie_parcel_private.gate_v3 for update');
  const pending=Promise.all(people.map(x=>api.submit(x.sid,x.p)));
  let waits=0;
  for(let i=0;i<200&&waits<50;i++){
   waits=Number((await db.query("select count(*) n from pg_stat_activity where wait_event_type='Lock' and query like 'select singleton from hoonie_parcel_private.gate_v3%'")).rows[0].n);
   if(waits!==50)await new Promise(r=>setTimeout(r,25));
  }
  await gate.query('commit');results=await pending;assert.equal(waits,50);
 }finally{await gate.query('rollback');gate.release();}
 assert.equal(results.filter(r=>r.ok).length,4);assert.equal(results.filter(r=>r.code==='waiting').length,46);
 const queue=(await db.query('select sid,oid from trial.sessions order by seq')).rows.map(r=>({...r,...people.find(p=>p.sid===r.sid)}));
 assert(queue.slice(0,4).every(x=>x.oid));assert.equal((await api.poll(queue[49].sid)).ahead,45);
 const first=queue[0];assert((await enter(first)).retry);
 const paid=async x=>{for(const a of ['claim','paid'])assert((await pay(x.oid,x.p.p_request,a)).ok)};
 for(const x of queue.slice(0,4))await paid(x);
 console.log('PASS queue: 50 simultaneous, 4 orders + 46 queued, idempotent retry');
 await screens(db,api,rpc,queue[12],owner,'waiting');
 for(let start=4;start<30;start+=4){
  await advance();
  assert.equal((await api.poll(queue[start].sid)).code,'turn');
  assert.equal((await enter(queue[49])).code,'waiting');
  for(const x of queue.slice(start,Math.min(start+4,30))){
   const r=await enter(x);assert(r.ok);x.oid=r.id;await paid(x);
  }
 }
 for(const x of queue.slice(30))assert.equal((await api.poll(x.sid)).code,'stock');
 const sum=(rows,k)=>rows.reduce((a,r)=>a+r[k],0);
 const sales=await api.report(owner);
 assert.equal(sum(sales,'visits'),50);assert.equal(sum(sales,'orders'),30);
 assert.equal(sum(sales,'paid'),30);assert.equal(sum(sales,'sales'),384000);
 await assert.rejects(api.report({role:'staff'}));
 await screens(db,api,rpc,null,owner,'sold');
 console.log('PASS 8 simulated admission rounds, 30 paid, 20 sold out, total 384000, no overtaking');
 assert((await rpc("retail_parcel_staff_v4('refund',$1,'{}')",first.oid)).ok);
 assert((await pay(first.oid,first.p.p_request,'refunded')).ok);
 const adjusted=await api.report(owner);assert.equal(sum(adjusted,'sales'),371200);assert.equal(sum(adjusted,'canceled'),1);
 await reset();
 const one=visitor(80);one.source='threads';one.p.p_card=false;
 await api.visit(one.sid,one.source);await api.visit(one.sid,'instagram');
 const bank=await enter(one);assert(bank.ok);
 assert.equal((await api.report(owner))[0].paid,0);
 assert((await rpc("retail_parcel_staff_v4('ready',$1,'{}')",bank.id)).ok);
 assert.equal((await api.report(owner))[0].paid,1);
 await api.visit(crypto.randomUUID(),'unknown?phone=hidden');
 assert.equal((await api.report(owner))[3].visits,1);
 console.log('PASS refund excluded, bank confirmation, first channel retained, unknown classified direct');
 await reset();
 for(let i=0;i<4;i++)assert((await enter(visitor(i))).ok);
 await advance();assert((await enter(visitor(5))).ok);
 const next=visitor(6);assert.equal((await enter(next)).code,'waiting');
 await db.query("update trial.sessions set expires=now()-interval '1 second' where oid is null");
 assert.equal((await api.poll(next.sid)).code,'expired');
 await db.query("update "+table+" set created_at=now()-interval '16 minutes'");
 const later=visitor(7);assert((await enter(later)).ok);
 await reset();
 await screens(db,api,rpc,null,owner,'link');
 await reset();
 console.log('PASS pending cap, abandoned ticket expiry and card expiry, direct links, screen order, locked gate');
};
async function screens(db,api,rpc,waiting,owner,stage){
 fs.mkdirSync(out,{recursive:true});
 const b=await chromium.launch({channel:'chrome',headless:true});
 try{
  const ctx=await b.newContext({viewport:{width:390,height:850},serviceWorkers:'block',locale:'ko-KR'});
  const errors=[];
  await ctx.route('**/*',route=>{
   const url=new URL(route.request().url()),f=url.pathname.slice(1);
   if(url.origin!=='https://campaign.test'||route.request().method()!=='GET')return route.abort();
   // This historical fixture exercises v4. The production bridge has its own release-ui test.
   if(f==='js/parcel-ops.mjs')return route.fulfill({contentType:'application/javascript',body:'export function updateDesk(){}'});
   if(f==='js/parcel-checkout.js')return route.fulfill({contentType:'application/javascript',body:"window.ParcelCheckout={list:()=>sbRpc('retail_parcel_catalog_v4',{}),submit:p=>sbRpc('retail_parcel_request_v4',p)}"});
   if(f==='js/core.js')return route.fulfill({contentType:'application/javascript',body:"var sbRpc=window.localRPC,authReadSession=()=>({}),authExpired=()=>false,sbSetToken=()=>{},BANK={bank:'모의',no:'시험',holder:'시험'};"});
   if(f==='landing.js')return route.fulfill({path:__dirname+'/landing.js',contentType:'application/javascript'});
   if(['parcel','parcel-admin'].includes(f)){
    const html=fs.readFileSync(f+'.html','utf8').replace('<script src="/js/parcel-tools','<script src="/landing.js"></script><script src="/js/parcel-tools');
    return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
   }
   if(!/^(css\/parcel\.css|js\/parcel-[a-z]+\.m?js|assets\/img\/gyeongsan-fuji-1219\.jpg)$/.test(f))return route.abort();
   return route.fulfill({path:f,contentType:f.endsWith('jpg')?'image/jpeg':f.endsWith('js')?'application/javascript':'text/css'});
  });
  const p=await ctx.newPage();p.setDefaultTimeout(4500);p.on('pageerror',e=>errors.push(e.message));
  await p.clock.setFixedTime(new Date('2026-12-20T03:00Z'));
  if(waiting)await p.addInitScript(sid=>sessionStorage.setItem('parcel-session-2026-12-20',sid),waiting.sid);
  await p.exposeFunction('localRPC',(f,x)=>{
   if(f==='retail_parcel_catalog_v4')return rpc('retail_parcel_catalog_v4()');
   if(stage==='sold'&&f==='retail_parcel_staff_v4'&&x.p_action==='list')return rpc("retail_parcel_staff_v4('list')");
   throw Error('not allowed');
  });
  await p.exposeFunction('trafficLab',(op,x)=>{
   if(op==='report'&&stage==='sold')return api.report(owner);
   if(op==='visit')return api.visit(x.sid,x.source);
   if(op==='poll')return api.poll(x);
   if(op==='submit')return api.submit(x.sid,x.p);
   throw Error('unsupported');
  });
  const link='https://campaign.test/parcel?product='+product+'&utm_source=';
  if(stage==='sold'){
   await p.goto('https://campaign.test/parcel-admin');await p.waitForSelector('#sales table');
   await p.locator('#sales').screenshot({path:out+'/sales.png'});
   await p.goto(link+'instagram');await p.waitForSelector('.parcel-off');assert.equal(await p.locator('#offer button').count(),0);
  }else{
   for(const channel of (waiting?[waiting.source]:channels.slice(0,3))){
    await p.goto(link+channel);await p.waitForSelector('.fuji img');assert.equal(await p.locator('.parcel-sku').count(),1);
    assert.match(await p.innerText('h1'),/경산 부사사과/);
   }
   await p.click('#offer button');
   for(const [k,v] of Object.entries({name:'모의고객',phone:waiting?.p.p_phone||'01000000099',postal:'12345',addr:'가상시 시험로 20'}))await p.fill('#'+k,v);
   await p.check('#mainland');await p.check('#agree');await p.click('#submit');
   if(waiting){
    await p.waitForSelector('#queue:visible');assert.match(await p.innerText('#queue'),/8팀/);
    await p.locator('#queue').screenshot({path:out+'/waiting.png'});
   }else{
    await p.waitForSelector('#bankInfo:visible');const rows=await api.report(owner);
    assert.equal(rows[0].orders,1);assert.equal(rows[0].paid,0);
    await db.query('update hoonie_parcel_private.gate_v3 set enabled=false');
    await p.goto(link+'threads');await p.waitForSelector('#reply:visible');assert.equal(await p.locator('#offer button').count(),0);
    assert.equal((await enterClosed(api)).code,'closed');
    await db.query('update hoonie_parcel_private.gate_v3 set enabled=true');
   }
  }
  assert.deepEqual(errors,[]);
 }finally{await b.close();}
}
async function enterClosed(api){const x=visitor(600);await api.visit(x.sid,x.source);return api.submit(x.sid,x.p);}
