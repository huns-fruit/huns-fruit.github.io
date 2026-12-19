// Run locally in PGlite only. Virtual clock, no real cron, orders or network.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const db=new PGlite();
const file=f=>fs.readFileSync('supabase/migrations/'+f,'utf8');
const row=async sql=>(await db.query(sql)).rows[0];
const migration=file('20261219145500_parcel_fuji.sql');
const check=file('checks/20261219_parcel_fuji.sql');
const at=(sql,t)=>sql.replaceAll('now()',"(timestamptz '2026-12-"+t+"+09')");
const registerAt=t=>{const parts=migration.split('$job$');parts[0]=at(parts[0],t);return parts.join('$job$')};
const request=async (v,total)=> (await row(`select public.retail_parcel_request_v4(
'7c1ba280-6048-4a13-a797-f2d9314dc13f',gen_random_uuid(),${v},'시험','01000000000',
'12345','가상시 시험로 123',true,true,${total},false) as r`)).r;
(async()=>{
 await db.exec(`create role service_role;create role anon;create role authenticated;create schema auth;create schema hoonie_parcel_private;
 create function auth.uid() returns uuid language sql as 'select gen_random_uuid()';
 create function public.app_role() returns text language sql as $$select 'admin'::text$$;
 create table hoonie_parcel_private.settings(id boolean,enabled boolean);insert into hoonie_parcel_private.settings values(true,false);
 create table hoonie_parcel_private.orders(status text);
 create function hoonie_parcel_private.maintenance_v1() returns boolean language sql as 'select false';
 create schema cron;create table cron.job(jobid bigserial,jobname text unique,schedule text,command text,active boolean default true);
 create function cron.schedule(text,text,text) returns bigint language sql as $$insert into cron.job(jobname,schedule,command) values($1,$2,$3) returning jobid$$;
 create function cron.unschedule(bigint) returns boolean language sql as $$delete from cron.job where jobid=$1 returning true$$;`);
 for(const f of ['20261219112500_parcel_v3.sql','20261219113000_parcel_card_tracking.sql','20261219115500_parcel_check.sql'])await db.exec(file(f));
 await db.exec(registerAt('19 23:55'));
 await db.exec(registerAt('20 01:00'));
 const job=(await row("select command from cron.job where jobname='dangu-parcel-fuji-20261223'")).command;
 await db.exec(at(job,'22 23:59:59'));
 const initial=await row(check);
 assert.equal(initial.price,12800);assert.equal(initial.freight,0);assert.equal(Number(initial.scheduled),1);
 assert(!initial.on_sale&&!initial.stock&&!initial.accepting&&!initial.card&&!initial.legacy&&!initial.visible.offers.length);
 assert.equal((await request(1,12800)).code,'closed');
 await db.exec('begin');
 await db.exec(at(job,'23 00:00'));
 const after=await row(check);
 assert.equal(after.freight,3500);assert(!after.on_sale&&!after.stock&&!after.accepting&&!after.card&&!after.legacy&&!after.visible.offers.length);
 assert.equal(Number(after.scheduled),0);assert.equal((await request(2,16300)).code,'closed');
 assert.equal((await row('select count(*)::int n from cron.job')).n,1);
 await db.exec('rollback');
 await db.exec('update hoonie_parcel_private.gate_v3 set enabled=true;update hoonie_parcel_private.goods_v3 set stock=3,enabled=true');
 assert.equal((await request(1,12800)).total,12800);
 await db.exec(at(job,'23 00:00'));
 assert.equal((await request(1,12800)).code,'changed');
 assert.equal((await row('select freight from hoonie_parcel_private.orders_v3')).freight,0);
 assert.equal((await row('select public.retail_parcel_catalog_v4() c')).c.offers[0].total,16300);
 await db.exec(at(job,'23 00:05'));
 assert.equal((await row('select quote_version from hoonie_parcel_private.goods_v3')).quote_version,2);
 console.log('PASS locked, no duplicate, free until 22 23:59:59, 23 00:00 total 16300, old quote rejected, earlier order preserved, job removed');
})().catch(e=>{console.error(e.message,e.where);process.exitCode=1}).finally(()=>db.close());
