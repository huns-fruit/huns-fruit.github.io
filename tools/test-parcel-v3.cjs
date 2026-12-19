// Offline only. Run from repo root with PGlite and Playwright available on NODE_PATH.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const sql=fs.readFileSync('supabase/migrations/20261219112500_parcel_v3.sql','utf8');
const db=new PGlite();
const one=async(q,...args)=>(await db.query('select '+q+' as result',args)).rows[0].result;
const api=(action,id=null,data={})=>one('retail_parcel_staff_v3($1,$2,$3)',action,id,JSON.stringify(data));
const goods=async()=> (await api('list')).goods;
const catalog=()=>one('retail_parcel_catalog_v3()');
const req=(g,key=crypto.randomUUID(),sum=g.price+g.freight,phone='01000000000')=>one("retail_parcel_request_v3($1,$2,$3,'모의 주문',$4,'12345','가상시 시험로 123',true,true,$5)",g.sku,key,g.quote_version,phone,sum);
async function test(){
await db.exec(`create role anon;create role authenticated;create schema auth;create schema hoonie_parcel_private;
create function auth.uid() returns uuid language sql as 'select gen_random_uuid()';
create function public.app_role() returns text language sql as $$select current_setting('test.role')$$;
set test.role='admin';
create table hoonie_parcel_private.settings(id boolean,enabled boolean);insert into hoonie_parcel_private.settings values(true,false);
create table hoonie_parcel_private.orders(status text);
create function hoonie_parcel_private.maintenance_v1() returns boolean language sql as 'select false';`);
await db.exec(sql);
assert.deepEqual(await catalog(),{enabled:false,offers:[]});
await assert.rejects(db.exec('update hoonie_parcel_private.settings set enabled=true'));
assert.equal((await api('toggle')).ok,undefined);
const product={item:'시험 사과',spec:'3kg',price:12800,freight:4500,stock:2,enabled:true};
assert((await api('save',null,product)).ok);
assert.equal((await api('save',null,product)).code,'duplicate');
let [g]=await goods();assert.equal((await req(g)).code,'closed');
await db.exec("set test.role='staff'");assert.equal((await api('save',null,product)).code,'denied');assert.deepEqual(await goods(),[]);
await db.exec("set test.role='admin';update hoonie_parcel_private.gate_v3 set enabled=true");
assert.equal((await catalog()).offers[0].total,17300);
assert.equal((await req(g,undefined,12800)).code,'changed');
let key=crypto.randomUUID(),o=await req(g,key);assert(o.ok);assert((await req(g,key)).retry);
assert.equal((await goods())[0].stock,1);assert.equal((await api('save',g.sku,g)).code,'stale');
assert.equal((await api('slip',o.id)).code,'not_ready');assert((await api('ready',o.id)).ok);
assert.equal((await api('slip',o.id)).items[0].name,product.item);
assert.equal((await api('cancel',o.id)).code,'refund');assert((await api('cancel',o.id,{refund_checked:true})).ok);
assert.equal((await api('cancel',o.id)).code,'state');assert.equal((await goods())[0].stock,2);
assert.equal((await req(g,key)).code,'canceled');
let save=async changes=>{let [x]=await goods();assert((await api('save',g.sku,{...x,...changes})).ok);return (await goods())[0]};
let zero=await save({stock:0});assert.equal((await req(zero)).code,'stock');
let off=await save({enabled:false,stock:1});assert.equal((await req(off)).code,'closed');
let free=await save({enabled:true,freight:0});assert.equal((await catalog()).offers[0].total,12800);
assert.equal((await req(g)).code,'changed');
let sold=await req(free);assert(sold.ok);assert.equal((await req(free)).code,'stock');
assert.equal((await api('archive',g.sku,(await goods())[0])).code,'in_use');
assert((await api('ready',sold.id)).ok);assert((await api('sent',sold.id)).ok);assert.equal((await api('cancel',sold.id)).code,'state');
assert((await api('archive',g.sku,(await goods())[0])).ok);assert.equal((await catalog()).offers.length,0);
assert.equal((await api('list')).orders.find(x=>x.id===sold.id).item,product.item);
console.log('PASS DB: locks, access, duplicate, prices, free shipping, stock, stale edit, refund, slips, archive, history');
}
test().then(async()=>{if(process.argv.includes('--ui'))await ui()}).catch(e=>{console.error(e.message,e.where||'',e.stack.split('\n').slice(1,4));process.exitCode=1}).finally(()=>db.close());

async function ui(){
 const {chromium}=require('playwright');
 const b=await chromium.launch({channel:'chrome',headless:true});
 try{
 const ctx=await b.newContext({viewport:{width:375,height:810},serviceWorkers:'block'});
 let timeout=true;
 await ctx.exposeFunction('localRPC',async(f,p)=>{
   if(f==='retail_parcel_staff_v3')return api(p.p_action,p.p_id,p.p_data);
   if(f==='retail_parcel_catalog_v3')return catalog();
   if(f!=='retail_parcel_request_v3')throw Error('Unexpected RPC');
   const r=await one('retail_parcel_request_v3($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',p.p_sku,p.p_request,p.p_version,p.p_name,p.p_phone,p.p_postal,p.p_address,p.p_mainland,p.p_consented,p.p_total);
   if(timeout){timeout=false;throw Error('mock timeout')}
   return r;
 });
 await ctx.route('**/*',route=>{
   let url=new URL(route.request().url()),path=url.pathname.slice(1);
   if(url.origin!=='https://parcel.test')return route.abort();
   if(path==='js/core.js')return route.fulfill({contentType:'application/javascript',body:"var sbRpc=window.localRPC,authReadSession=()=>({}),authExpired=()=>false,sbSetToken=()=>{},BANK={bank:'시험',no:'가상',holder:'테스트'};"});
   if(!/^(parcel(-admin)?\.html|css\/parcel\.css|js\/parcel-[a-z]+\.m?js)$/.test(path))return route.abort();
   return route.fulfill({path,contentType:path.endsWith('js')?'application/javascript':path.endsWith('css')?'text/css':'text/html; charset=utf-8'});
 });
 const a=await ctx.newPage(),c=await ctx.newPage();let errors=[];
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
 await a.click('#goods button:text("삭제")');await a.waitForSelector('#goods :text("등록된 택배 상품이 없습니다.")');
 for(let p of [a,c])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.deepEqual(errors,[]);console.log('PASS mobile UI: locked, edit, free, retry, slip, cancel, restore, delete');
 }finally{await b.close()}
}
