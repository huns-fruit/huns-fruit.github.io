// Offline only. Run from repo root with PGlite and Playwright available on NODE_PATH.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const sql=fs.readFileSync('supabase/migrations/20261219112500_parcel_v3.sql','utf8');
const db=new PGlite();
const one=async(q,...args)=>(await db.query('select '+q+' as result',args)).rows[0].result;
const api=(action,id=null,data={})=>one('retail_parcel_staff_v4($1,$2,$3)',action,id,JSON.stringify(data));
const goods=async()=> (await api('list')).goods;
const catalog=()=>one('retail_parcel_catalog_v4()');
const req=(g,key=crypto.randomUUID(),sum=g.price+g.freight,phone='01000000000')=>one("retail_parcel_request_v4($1,$2,$3,'모의 주문',$4,'12345','가상시 시험로 123',true,true,$5,true)",g.sku,key,g.quote_version,phone,sum);
async function test(){
await db.exec(`create role service_role;create role anon;create role authenticated;create schema auth;create schema hoonie_parcel_private;
create function auth.uid() returns uuid language sql as 'select gen_random_uuid()';
create function public.app_role() returns text language sql as $$select current_setting('test.role')$$;
set test.role='admin';
create table hoonie_parcel_private.settings(id boolean,enabled boolean);insert into hoonie_parcel_private.settings values(true,false);
create table hoonie_parcel_private.orders(status text);
create function hoonie_parcel_private.maintenance_v1() returns boolean language sql as 'select false';`);
await db.exec(sql);await db.exec(fs.readFileSync('supabase/migrations/20261219113000_parcel_card_tracking.sql','utf8'));
await db.exec(`create schema cron; create schema net;
create function cron.schedule(text,text,text) returns int language sql as 'select 1';
create table queue(body jsonb);
create function net.http_post(url text,body jsonb,timeout_milliseconds int) returns bigint language sql as
$$insert into public.queue values($2) returning 1::bigint$$;`);
await db.exec(fs.readFileSync('supabase/migrations/20261219115500_parcel_check.sql','utf8'));
const listeners={},entry={},ctx={window:{addEventListener(){}},document:{getElementById:()=>entry,addEventListener:(k,f)=>listeners[k]=f},
 sbRpc:name=>{assert.equal(name,'retail_parcel_catalog_v4');return catalog()}};
require('node:vm').runInNewContext(fs.readFileSync('js/parcel.js','utf8'),ctx);
await listeners.visibilitychange();assert(entry.hidden);
const {handler}=await import('../supabase/functions/parcel-payment/handler.mjs');
const product={item:'시험 사과',spec:'3kg',price:12800,freight:4500,stock:5,enabled:true};
assert((await api('save',null,product)).ok);const [g]=await goods();
let orderKey=crypto.randomUUID(),paid=0,refunds=0,lost=false,seen;
const h=handler(k=>k==='SUPABASE_URL'?'https://mock.test':'test',async(url,opt)=>{
 let body=opt.body?JSON.parse(opt.body):{};
 if(url.startsWith('https://mock.test/')){
  let r=url.endsWith('ticket_v5')?await one('parcel_consume_ticket_v5($1,$2)',body.p_id,body.p_ticket):url.endsWith('staff_v4')?await api(body.p_action,body.p_id,body.p_data):
    await one('parcel_payment_server_v4($1,$2,$3,$4,$5)',body.p_action,body.p_id,body.p_key,body.p_amount,body.p_request);
  return Response.json(r);
 }
 if(url.endsWith('/confirm')){
   paid++;seen={orderId:body.orderId,totalAmount:body.amount,balanceAmount:body.amount,paymentKey:body.paymentKey,currency:'KRW',status:'DONE'};
   if(lost)throw Error('simulated network loss');
 }else if(url.endsWith('/cancel')){refunds++;seen={...seen,status:'CANCELED',balanceAmount:0};}
 return Response.json(seen);
});
const call=async data=>(await h(new Request('https://edge.test/',{method:'POST',body:JSON.stringify(data)}))).json();
assert.equal((await req(g)).code,'closed');assert.equal((await catalog()).card,false);
await db.exec('update hoonie_parcel_private.gate_v3 set enabled=true');assert.equal((await req(g)).code,'closed');
await db.exec('update hoonie_parcel_private.gate_v3 set card_enabled=true');
await listeners.visibilitychange();assert(!entry.hidden);
let r=await req(g,orderKey);assert(r.card);const id=r.id;
let confirm={action:'confirm',request:orderKey,id,total:17300,key:'mock_payment'};
assert(!(await call({...confirm,total:1})).ok);assert(!(await call({...confirm,request:crypto.randomUUID()})).ok);
assert(!(await api('ready',id)).ok);assert(!(await api('sent',id)).ok);assert.equal(paid,0);
assert((await call(confirm)).ok);assert((await call(confirm)).ok);assert.equal(paid,1);
assert(!(await api('cancel',id,{refund_checked:true})).ok);
await db.exec("set test.role='staff'");assert(!(await call({action:'refund',id})).ok);assert.equal(refunds,0);
await db.exec("set test.role='admin'");assert((await call({action:'refund',id})).ok);assert(!(await call({action:'refund',id})).ok);assert.equal(refunds,1);assert.equal((await goods())[0].stock,5);
let request=crypto.randomUUID(),second=await req(g,request);
lost=true;assert.equal((await call({...confirm,id:second.id,request,key:'mock_2'})).code,'review');
assert(!(await api('slip',second.id)).ok);assert((await call({id:second.id,action:'review'})).ok);
const way={carrier:'logen',waybill:'01112223333'};
assert(!(await api('sent',second.id)).ok);assert(!(await api('sent',second.id,{carrier:'logen',waybill:'123456789012'})).ok);assert(!(await api('sent',second.id,{...way,carrier:'post'})).ok);
assert((await api('sent',second.id,way)).ok);
assert(!(await call({action:'refund',id:second.id})).ok);
const track=phone=>one('retail_parcel_track_v4($1,$2)',second.id,phone);
assert(!(await track('01000000001')).ok);assert.equal((await track('01000000000')).waybill,way.waybill);
const fix={previous:way.waybill,previous_carrier:'logen',carrier:'post',waybill:'1234567890123'};
assert((await api('correct',second.id,fix)).ok);assert(!(await api('correct',second.id,fix)).ok);
assert((await api('delivered',second.id,{previous:fix.waybill,previous_carrier:fix.carrier})).ok);
assert((await track('01000000000')).delivered_at);
let abandon=crypto.randomUUID(),third=await req(g,abandon,17300,'01000000003');
assert((await call({action:'abandon',id:third.id,request:abandon})).ok);assert.equal((await goods())[0].stock,4);
await req(g,crypto.randomUUID(),17300,'01000000004');await db.exec("update hoonie_parcel_private.orders_v3 set created_at=now()-interval '16 minutes' where pay_state='reserved'");
const tick=()=>one('hoonie_parcel_private.parcel_tick_v5()');
const age=()=>db.exec("update hoonie_parcel_private.orders_v3 set created_at=now()-interval '16 minutes' where pay_state='reserved'");
const stock=()=>one('(select stock from hoonie_parcel_private.goods_v3)');
await tick();assert.equal(await stock(),4);
const stale=await req(g,crypto.randomUUID(),17300,'01000000006');await age();
assert.equal((await one("retail_parcel_track_v4($1,'01000000006')",stale.id)).payment,'void');
assert.equal(await stock(),4);await tick();assert.equal(await stock(),4);
assert.equal(await one('(select count(*)::int from queue)'),0);
const dispatch=async()=>{
 await db.exec("update hoonie_parcel_private.orders_v3 set due_at=now() where pay_state in ('confirming','refunding')");
 await tick();return (await db.query('delete from queue returning body')).rows[0].body;
};
await db.exec("update hoonie_parcel_private.orders_v3 set created_at=created_at-interval '2 minutes'");
for(const [i,status] of ['DONE','EXPIRED'].entries()){
 const k=crypto.randomUUID(),o=await req(g,k,17300,'0100000001'+i);
 assert(o.card,JSON.stringify(o));
 assert.equal((await call({...confirm,id:o.id,request:k,key:'test'+i})).code,'review');
 assert.equal((await api('list')).pending.length,1);
 await db.exec("set test.role='staff'");assert.equal((await api('list')).pending.length,0);
 await db.exec("set test.role='admin'");
 const ticket=await dispatch(),p=paid;
 assert.equal((await call({...ticket,ticket:k})).code,'denied');
 const success=seen;seen=null;assert.equal((await call(ticket)).code,'review');
 assert.equal((await call(ticket)).code,'denied');
 assert.equal(await stock(),3-i);
 seen={...success,status};assert((await call(await dispatch())).ok);
 assert.equal(paid,p);assert.equal((await api('list')).pending.length,0);
 assert.equal(await stock(),3);
}
assert.equal(refunds,1);
console.log('PASS homepage, scheduled/lookup expiry, idle, admin queue, ticket, outage, paid and failed reconciliation');
console.log('PASS lock, amount, owner, duplicate, refund, lost response, shipment, lookup, correction, delivered, abandon, expiry');
await db.exec("truncate hoonie_parcel_private.orders_v3,hoonie_parcel_private.goods_v3");
}
test().then(async()=>{if(process.argv.includes('--ui'))await ui()}).catch(e=>{console.error(e.message,e.where||'',e.stack.split('\n').slice(1,4));process.exitCode=1}).finally(()=>db.close());

async function ui(){
 const {chromium}=require('playwright');
 const b=await chromium.launch({channel:'chrome',headless:true});
 try{
 const ctx=await b.newContext({viewport:{width:375,height:810},serviceWorkers:'block'});
 let timeout=true;
 await ctx.exposeFunction('localRPC',async(f,p)=>{
   if(f==='retail_parcel_staff_v4')return api(p.p_action,p.p_id,p.p_data);
   if(f==='retail_parcel_catalog_v4')return catalog();
   if(f==='retail_parcel_track_v4')return one('retail_parcel_track_v4($1,$2)',p.p_id,p.p_phone);
   if(f!=='retail_parcel_request_v4')throw Error('Unexpected RPC');
   const r=await one('retail_parcel_request_v4($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',p.p_sku,p.p_request,p.p_version,p.p_name,p.p_phone,p.p_postal,p.p_address,p.p_mainland,p.p_consented,p.p_total,p.p_card);
   if(timeout){timeout=false;throw Error('mock timeout')}
   return r;
 });
 await ctx.route('**/*',async route=>{
   let url=new URL(route.request().url()),path=url.pathname.slice(1);
   if(url.origin!=='https://parcel.test')return route.abort();
   if(path==='functions/v1/parcel-payment'){
     const d=route.request().postDataJSON();assert.equal(d.total,12900);
     for(const op of ['claim','paid'])assert((await one('parcel_payment_server_v4($1,$2,$3,$4,$5)',op,d.id,d.key,d.total,d.request)).ok);
     return route.fulfill({json:{ok:true,state:'paid'}});
   }
   // This historical fixture exercises v4. The production bridge has its own release-ui test.
   if(path==='js/parcel-ops.mjs')return route.fulfill({contentType:'application/javascript',body:'export function updateDesk(){}'});
   if(path==='js/parcel-checkout.js')return route.fulfill({contentType:'application/javascript',body:"window.ParcelCheckout={list:()=>sbRpc('retail_parcel_catalog_v4',{}),submit:p=>sbRpc('retail_parcel_request_v4',p)}"});
   if(path==='js/core.js')return route.fulfill({contentType:'application/javascript',body:"var SB_URL=location.origin,sbHead=()=>({'Content-Type':'application/json'}),sbRpc=window.localRPC,authReadSession=()=>({}),authExpired=()=>false,sbSetToken=()=>{},BANK={bank:'시험',no:'가상',holder:'테스트'};"});
   if(!/^(parcel(-admin)?\.html|css\/parcel\.css|js\/parcel-[a-z]+\.m?js)$/.test(path))return route.abort();
   return route.fulfill({path,contentType:path.endsWith('js')?'application/javascript':path.endsWith('css')?'text/css':'text/html; charset=utf-8'});
 });
 const a=await ctx.newPage(),c=await ctx.newPage();let errors=[];
 await c.addInitScript(()=>{
   window.TossPayments=()=>({widgets:()=>({
    setAmount:async x=>{if(x.value!==12900)throw Error('wrong total')},
    renderPaymentWindow:async()=>({on:(event,cb)=>{if(event==='paymentRequest')setTimeout(cb,50)}}),
    requestPayment:async x=>{location.href=x.successUrl+'&orderId='+x.orderId+'&amount=12900&paymentKey=simulated'}
   })});
 });
 for(let p of [a,c]){p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(3500);p.on('dialog',d=>d.accept())}
 await db.exec('update hoonie_parcel_private.gate_v3 set enabled=false');
 await a.goto('https://parcel.test/parcel-admin.html');await a.click('#add');
 for(const [id,v] of Object.entries({item:'테스트 배',spec:'3kg · 국내산',price:'12900',stock:'3',freight:'4000'}))await a.fill('#'+id,v);
 await a.check('#enabled');await a.click('#edit button.primary');await a.waitForSelector('#goods .row');
 assert((await a.innerText('#goods')).includes('16,900원'));
 await c.goto('https://parcel.test/parcel.html');await c.waitForSelector('text=지금은 택배 주문을 받지 않아요.');assert(await c.isHidden('#order'));
 await a.click('#goods button:text("수정")');await a.check('#free');await a.click('#edit button.primary');await a.waitForSelector('#goods :text("무료배송")');
 await db.exec('update hoonie_parcel_private.gate_v3 set enabled=true');
 await c.reload();await c.click('#offer button');assert.equal(await c.innerText('#total'),'12,900원');
 for(const [k,v] of Object.entries({name:'시험',phone:'01000000003',postal:'12345',addr:'가상시 시험로 123'}))await c.fill('#'+k,v);
 await c.check('#mainland');await c.check('#agree');await c.click('#submit');await c.waitForSelector('text=같은 주문 접수 여부 재확인');await c.click('#submit');await c.waitForSelector('#bankInfo:visible');
 assert.equal(await c.locator('#offer button').count(),0);assert.equal((await goods())[0].stock,2);
 await a.click('#reload');await a.click('#rows button:text("입금 확인")');await a.click('#rows button:text("포장표 보기")');await a.waitForSelector('.pack-slip');
 assert((await a.innerText('.pack-slip')).includes('테스트 배'));await a.click('#preview button:text("주문 목록")');
 await a.click('#rows button:text("환불 확인 후 취소")');await a.waitForSelector('#goods :text("재고 3박스")');
 await c.reload();await c.click('#offer button');
 for(const [k,v] of Object.entries({name:'시험',phone:'01000000005',postal:'12345',addr:'가상시 시험로 123'}))await c.fill('#'+k,v);
 await c.check('#mainland');await c.check('#agree');await c.check('#byCard');await c.click('#submit');
 await c.waitForSelector('#reply:text("카드 결제 완료")');
 assert(await c.isHidden('#bankInfo'));
 await a.click('#reload');assert.equal(await a.inputValue('.shipment select'),'logen');await a.fill('.shipment input','012-3456-7890');await a.click('.shipment button');
 await a.waitForSelector('.waybill b');
 await c.click('#lookup summary');await c.fill('#findPhone','01000000005');await c.click('#track button');
 await c.waitForSelector('#tracking .waybill b');assert((await c.innerText('#tracking')).includes('01234567890'));assert.equal(await c.getAttribute('#tracking a','href'),'https://www.ilogen.com/web/personal/trace.pop/01234567890');
 await a.click('#rows button:text("배송 완료 확인")');await a.waitForSelector('#rows b:text("배송 완료")');
 await a.click('#goods button:text("삭제")');await a.waitForSelector('#goods :text("등록된 택배 상품이 없습니다.")');
 for(let p of [a,c])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.deepEqual(errors,[]);console.log('PASS mobile UI: locked, edit, free, retry, slip, cancel, restore, mock card redirect, tracking, delivery, delete');
 }finally{await b.close()}
}
