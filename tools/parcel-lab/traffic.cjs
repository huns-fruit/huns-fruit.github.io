'use strict';
// Local server adapter. No public roles, outbound requests or changes to the checkout RPC.
const sku='7c1ba280-6048-4a13-a797-f2d9314dc13f';
const channels=['threads','navercafe','instagram','direct'];
const product='gyeongsan-fuji-3kg';
const dbOrders='hoonie_parcel_private.orders_v3';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
const day="(now() at time zone 'Asia/Seoul')::date";
const live="seq is not null and oid is null and expires>now()";
async function install(db){
 await db.query(`create schema trial;
 revoke all on schema trial from public,anon,authenticated;
 create sequence trial.position;
 create table trial.sessions(
   sid uuid primary key, source text not null, visited date not null default ${day},
   seq bigint unique, expires timestamptz, oid uuid unique references ${dbOrders}(id), request uuid unique,
   check(source in ('threads','navercafe','instagram','direct')));
 create index on trial.sessions(visited,source);
 create index on trial.sessions(seq) where oid is null and seq is not null;`);
}
function traffic(db,zone){
 async function visit(sid,source){
  if(!uuid(sid))throw Error('session');
  const channel=channels.includes(source)?source:'direct';
  await db.query('insert into trial.sessions(sid,source) values ($1,$2) on conflict do nothing',[sid,channel]);
 }
 async function position(client,sid){
  const result=await client.query(`select
   (select enabled from hoonie_parcel_private.gate_v3) and not hoonie_parcel_private.maintenance_v1()
     and g.enabled and not g.archived as opened,g.stock,
   (select count(*)::int from trial.sessions where ${live} and seq<s.seq) as ahead,
   s.expires>now() as active,s.oid is not null as done,
   least(g.stock,4-(select count(*) from ${dbOrders} where created_at>now()-interval '1 minute'),
     5-(select count(*) from ${dbOrders} where status='received'))::int as slots
   from trial.sessions s cross join hoonie_parcel_private.goods_v3 g where s.sid=$1 and g.sku=$2`,[sid,sku]);
  const r=result.rows[0];
  if(!r?.opened)return {code:'closed'};
  if(r.done)return {code:'done'};
  if(!r.stock)return {code:'stock'};
  if(!r.active)return {code:'expired'};
  if(r.ahead<r.slots)return {code:'turn'};
  return {code:'waiting',ahead:r.ahead};
 }
 async function poll(sid){
  if(!uuid(sid))return {code:'invalid'};
  const status=await position(db,sid);
  if(['waiting','turn'].includes(status.code)){
   await db.query(`update trial.sessions set expires=now()+interval '90 seconds'
    where sid=$1 and ${live} and expires<now()+interval '40 seconds'`,[sid]);
  }
  return status;
 }
 async function submit(sid,p){
  if(!uuid(sid)||!uuid(p?.p_request)||p.p_sku!==sku)return {code:'invalid'};
  if(!zone(p.p_postal,p.p_address))return {code:'address'};
  const c=await db.connect();
  try{
   await c.query('begin');
   const finish=async r=>{await c.query('commit');return r;};
   await c.query('select singleton from hoonie_parcel_private.gate_v3 for update');
   const session=(await c.query('select * from trial.sessions where sid=$1 for update',[sid])).rows[0];
   if(!session||session.oid&&session.request!==p.p_request)return await finish({code:'duplicate'});
   const existing=(await c.query('select id from '+dbOrders+' where request_key=$1',[p.p_request])).rows[0];
   if(existing&&existing.id!==session.oid)return await finish({code:'duplicate'});
   if(!session.oid){
    await c.query('select hoonie_parcel_private.expire_cards()');
    await c.query(`update trial.sessions set seq=nextval('trial.position'),expires=now()+interval '90 seconds'
      where sid=$1 and (seq is null or expires<=now())`,[sid]);
    const status=await position(c,sid);
    if(status.code==='waiting')return await finish(status);
    if(status.code!=='turn'){
     await c.query('update trial.sessions set seq=null,expires=null where sid=$1',[sid]);
     return await finish(status);
    }
   }
   const r=(await c.query('select public.retail_parcel_request_v4($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r',
    [sku,p.p_request,p.p_version,p.p_name,p.p_phone,p.p_postal,p.p_address,p.p_mainland,p.p_consented,p.p_total,p.p_card])).rows[0].r;
   if(r.ok&&!session.oid)await c.query('update trial.sessions set oid=$2,request=$3,expires=null where sid=$1',[sid,r.id,p.p_request]);
   else if(!r.ok&&!session.oid)await c.query('update trial.sessions set seq=null,expires=null where sid=$1',[sid]);
   return await finish(r);
  }catch(e){await c.query('rollback');throw e;}finally{c.release();}
 }
 async function report(actor){
  if(actor?.role!=='admin')throw Error('owner only');
  // First visit per session. Payments and cancellations come from current order state.
  const rows=(await db.query(`with visits as (
   select s.source,o.id,o.price,o.freight,o.status,
    (o.status in ('packing','sent') and o.pay_state in ('paid','bank')) as paid
   from trial.sessions s left join ${dbOrders} o on o.id=s.oid where s.visited=${day})
   select source,count(*)::int visits,count(id)::int orders,count(*) filter(where paid)::int paid,
   count(*) filter(where status='canceled')::int canceled,
   coalesce(sum(price) filter(where paid),0)::int sales,
   coalesce(sum(freight) filter(where paid),0)::int shipping
   from visits group by source`)).rows;
  return channels.map(source=>{
   const r=rows.find(x=>x.source===source)||{source,visits:0,orders:0,paid:0,canceled:0,sales:0,shipping:0};
   return {...r,rate:r.visits?Math.round(1000*r.paid/r.visits)/10:0};
  });
 }
 return {visit,submit,poll,report};
}
module.exports={install,traffic,sku,channels,product};
