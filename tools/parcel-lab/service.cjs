'use strict';
const {zone,margin}=require('./policy.cjs');
const ExcelJS=require('exceljs');
const table='hoonie_parcel_private.orders_v3';
const ready=o=>o?.status==='packing'&&['bank','paid'].includes(o.pay_state)&&!o.waybill;
const unique=xs=>[...new Set(xs)];
const check=(v,code)=>{if(!v)throw Error(code);};
// Only installed inside the single-use local database by run.cjs.
async function install(db){
 await db.query(`create schema lab;
 create table lab.jobs(id uuid,kind text,state text default 'waiting',primary key(id,kind));
 create table lab.claims(id uuid primary key,kind text,reason text,photo bytea,stage text default '확인 대기');
 create function lab.events() returns trigger language plpgsql as $$
 begin
  if TG_OP='INSERT' then insert into lab.jobs(id,kind) values(new.id,'received') on conflict do nothing; end if;
  if new.status='packing' and new.pay_state in ('paid','bank') then
    insert into lab.jobs(id,kind) values(new.id,'paid'),(new.id,'print') on conflict do nothing;
  end if;
  return new;
 end $$;
 create trigger parcel_jobs after insert or update on ${table} for each row execute function lab.events();`);
}
function service(db,{rules,staff,print,notify,decode}){
 const read=async id=>(await db.query('select * from '+table+' where id=$1',[id])).rows[0];
 const valid=o=>ready(o)&&zone(o.postal,o.address,rules)==='ok';
 const admin=actor=>check(actor?.role==='admin','owner only');
 async function drain(){
  const jobs=(await db.query(`update lab.jobs set state='checking' where (id,kind) in
   (select id,kind from lab.jobs where state='waiting' order by id,kind limit 100 for update skip locked)
   returning id,kind`)).rows;
  for(const {id,kind} of jobs){
   let state='skipped';
   try{
    const o=await read(id);
    if(kind==='claim'||(kind==='received'&&o.status==='received'&&o.pay_state==='bank')||
       (kind==='paid'&&ready(o))){
     await notify({kind,ref:id.slice(-6),item:o.item,total:o.price+o.freight});
     state='done';
    }else if(kind==='print'&&valid(o)){
     const slip=await staff('slip',id);
     check(slip.ok,'stale');
     const {doc}=await import('../../js/parcel-pack.mjs');
     await print(id,doc(slip));state='done';
    }
   }catch{state='review';}
   await db.query('update lab.jobs set state=$3 where id=$1 and kind=$2',[id,kind,state]);
  }
 }
 async function claim({id,phone,kind,reason,photo}){
   const o=await read(id);
   check(o?.status==='sent'&&o.phone===String(phone).replace(/[ -]/g,''),'lookup');
   check(['교환','환불'].includes(kind)&&typeof reason==='string'&&reason.trim()&&reason.length<=300,'claim');
   check(Buffer.isBuffer(photo)&&photo.length>0&&photo.length<=3000000,'size');
   const image=await decode(photo);
   check(Buffer.isBuffer(image)&&image.length<=3000000,'image');
   const r=await db.query(`with c as (insert into lab.claims(id,kind,reason,photo)
   select id,$2,$3,$4 from ${table} where id=$1 and status='sent' on conflict do nothing returning id)
   insert into lab.jobs(id,kind) select id,'claim' from c`,[id,kind,reason.trim(),image]);
   return r.rowCount?'확인 대기':'기존 접수 확인';
 }
 async function excel(actor,ids){
  admin(actor);check(ids.length>0&&ids.length<=100,'selection');
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('택배 포장 대기');
  sheet.addRow(['주문번호','받는 분','연락처','우편번호','주소','상품','규격','박스','상품가','고객 배송비']);
  for(const id of unique(ids)){
   const o=await read(id);check(valid(o),'not ready');
   sheet.addRow([id,o.receiver,o.phone,o.postal,o.address,o.item,o.spec,1,o.price,o.freight]);
  }
  sheet.columns.forEach((c,i)=>{c.width=[40,16,18,12,38,22,26,8,12,14][i]});
  sheet.getRow(1).font={bold:true};sheet.views=[{state:'frozen',ySplit:1}];
  return book.xlsx.writeBuffer();
 }
 async function batch(actor,items,handover){
  admin(actor);check(handover===true&&items.length&&items.length<=100,'handover');
  check(unique(items.map(i=>i.id)).length===items.length&&unique(items.map(i=>i.waybill)).length===items.length,'duplicate');
  const client=await db.connect();
  try{
   await client.query('begin');
   await client.query('lock table '+table+' in share row exclusive mode');
   for(const {id,waybill} of items){
    check(typeof waybill==='string'&&/^\d{11}$/.test(waybill),'waybill');
    const o=(await client.query('select * from '+table+' where id=$1',[id])).rows[0];
    check(valid(o),'not ready');
    check(!(await client.query("select 1 from "+table+" where carrier='logen' and waybill=$1",[waybill])).rowCount,'duplicate');
    const r=await client.query("select retail_parcel_staff_v4('sent',$1,$2) result",[id,{carrier:'logen',waybill}]);
    check(r.rows[0].result.ok,'denied');
   }
   await client.query('commit');return items.length;
  }catch(e){await client.query('rollback');throw e;}finally{client.release();}
 }
 async function dashboard(actor,cost){
  admin(actor);
  const rows=(await db.query(`select id,item,spec,postal,address,price,freight,pay_state,status,waybill from ${table} order by created_at`)).rows;
  return {orders:rows.map(o=>({id:o.id,item:o.item,ready:valid(o),margin:margin(o,cost?.[o.id])})),
    claims:(await db.query('select id,kind,stage,reason from lab.claims')).rows,
    jobs:(await db.query("select id,kind,state from lab.jobs where state in ('review','checking')")).rows};
 }
 async function photo(actor,id){admin(actor);return (await db.query('select photo from lab.claims where id=$1',[id])).rows[0]?.photo;}
 // Wake a worker without querying the entire catalog. Periodic drain covers missed events.
 function worker(interval=60000){
  let active=false,stopped=false,lastError=null;
  const pump=async()=>{
   if(active||stopped)return;
   active=true;
   try{await drain();lastError=null;}catch{lastError='queue unavailable';}finally{active=false;}
  };
  const timer=setInterval(pump,interval);pump();
  return {wake:pump,stop(){stopped=true;clearInterval(timer);},error:()=>lastError};
 }
 return {drain,worker,claim,excel,batch,dashboard,photo};
}
module.exports={install,service};
