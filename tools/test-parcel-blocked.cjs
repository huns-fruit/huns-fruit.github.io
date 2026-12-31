// Offline only. Run from repo root with PGlite on NODE_PATH. 번호는 모두 가짜.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const m=f=>fs.readFileSync('supabase/migrations/'+f,'utf8');
const db=new PGlite(),K='7c1ba280-6048-4a13-a797-f2d9314dc13f';
const one=async(q,...a)=>(await db.query('select '+q+' as r',a)).rows[0].r;
(async()=>{
await db.exec(`create role service_role;create role anon;create role authenticated;create schema auth;create schema hoonie_parcel_private;
create function auth.uid() returns uuid language sql as 'select gen_random_uuid()';
create function public.app_role() returns text language sql as $$select 'admin'::text$$;
create table hoonie_parcel_private.settings(id boolean,enabled boolean);insert into hoonie_parcel_private.settings values(true,false);
create table hoonie_parcel_private.orders(status text);
create function hoonie_parcel_private.maintenance_v1() returns boolean language sql as 'select false';
create schema cron;create schema net;create table cron.job(jobid int,jobname text);
create function cron.schedule(text,text,text) returns int language sql as 'select 1';
create function cron.unschedule(int) returns boolean language sql as 'select true';
create function net.http_post(url text,body jsonb,timeout_milliseconds int) returns bigint language sql as 'select 1::bigint';
create table public.sec_blocked_phones(phone text primary key,reason text);
create function public.sec_digits(v text) returns text language sql immutable as $$select case when d like '82%' and length(d)>=11 then '0'||substr(d,3) else d end from (select regexp_replace(coalesce(v,''),'[^0-9]','','g') d) x$$;
create function public.sec_phone_blocked(p text) returns text language sql stable security definer as $$select coalesce(reason,'차단된 번호') from public.sec_blocked_phones where phone=p$$;`);
for(const f of ['20261219112500_parcel_v3.sql','20261219113000_parcel_card_tracking.sql','20261219115500_parcel_check.sql','20261219152000_parcel_stock_display.sql','20261219162000_parcel_checkout_v6.sql','20261219211000_parcel_national.sql','20261220012628_parcel_multi_box.sql']) {
 // 전국 배송 시작 SQL 이 확인하는 '등록만 된 상품' 상태를 만들어 둔다
 if(f.includes('national')) await db.exec(`insert into hoonie_parcel_private.goods_v3(sku,item,spec,price,freight,stock,enabled) values('${K}','경산 부사사과','3kg · 국내산(경북 경산)',12800,0,30,false)`);
 await db.exec(m(f));
}
await db.exec(`update hoonie_parcel_private.goods_v3 set freight=3500 where sku='${K}';
insert into public.sec_blocked_phones values('01000000009','시험');`);
const submit=async(phone,card)=>{const sid=(await one("retail_parcel_checkout_v6('visit','{}')")).sid;
 return one("retail_parcel_checkout_v6('submit',$1)",JSON.stringify({sid,p:{p_sku:K,p_request:crypto.randomUUID(),p_version:1,p_name:'모의',p_phone:phone,p_postal:'04524',p_address:'서울 중구 세종대로 110',p_mainland:true,p_consented:true,p_total:16300,p_card:card,p_qty:1}}));};
const left=()=>one(`(select stock from hoonie_parcel_private.goods_v3 where sku='${K}')`);
assert((await submit('01000000009',false)).ok,'고치기 전에는 막은 번호도 접수된다(구멍 확인)');
await db.exec(m('20261231171000_parcel_blocked_phone.sql'));await db.exec(m('20261231171000_parcel_blocked_phone.sql'));
const n=await left();
for(const [p,c] of [['01000000009',false],['010-0000-0009',false],['01000000009',true]]) assert.deepEqual(await submit(p,c),{code:'invalid'});
assert.equal(await left(),n,'거절한 주문은 재고를 줄이지 않는다');
assert((await submit('01000000008',false)).ok);assert((await submit('01000000007',true)).ok);
assert.equal(await left(),n-2);
await db.exec("delete from public.sec_blocked_phones");assert((await submit('01000000009',false)).ok,'풀면 다시 접수');
console.log('택배 차단 시험 통과');
})().catch(e=>{console.error(e);process.exit(1)});
