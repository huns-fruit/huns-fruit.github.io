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

// The shared parcel pages now use v4. Run the current offline UI suite.
async function ui(){
  require("node:child_process").execFileSync(process.execPath,["tools/test-parcel-v4.cjs","--ui"],{stdio:"inherit"});
}
