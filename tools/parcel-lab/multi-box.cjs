'use strict';
// Only called by the disposable local Postgres fixture. All contact details and waybills are fictitious.
const assert=require('node:assert/strict');
module.exports=async({db,buyer,owner,staff,rpc,make,reset})=>{
 const goods='hoonie_parcel_private.goods_v3',orders='hoonie_parcel_private.orders_v3';
 const stock=async()=>Number((await db.query('select stock from '+goods)).rows[0].stock);
 const submit=x=>buyer('submit',x);
 const order=async(qty,card=false,unit=12800)=>{
   const a=await make(45);
   Object.assign(a.p,{p_qty:qty,p_total:unit*qty,p_card:card});
   return a;
 };
 const pay=(op,id,a,total=a.p.p_total)=>rpc('parcel_payment_server_v4',op,id,'mock'+id,total,a.p.p_request);
 const age=()=>db.query("update "+orders+" set created_at=now()-interval '62 seconds'");
 const a=await order(3);
 for(const qty of [0,-1,1.5,1000,null,'2',true]){
  assert.equal((await submit({...a,p:{...a.p,p_qty:qty}})).code,'invalid');
 }
 assert.equal((await submit({...a,p:{...a.p,p_total:12800}})).code,'changed');
 assert.equal((await submit(await order(31))).code,'stock');
 assert.equal(await stock(),30);
 const [r,s]=await Promise.all([submit(a),submit(a)]);
 assert(r.ok&&s.ok&&r.id===s.id&&r.qty===3&&r.total===38400);
 assert.equal(await stock(),27);
 assert.equal((await submit({...a,p:{...a.p,p_qty:2,p_total:25600}})).code,'duplicate');
 const again=await buyer('visit',{sid:a.sid,source:'instagram'});
 assert.notEqual(again.sid,a.sid);
 const b=await order(2);b.sid=again.sid;
 const next=await submit(b);assert(next.ok&&next.id!==r.id);
 assert.equal(await stock(),25);
 for(const id of [r.id,next.id])assert((await staff('ready',id)).ok);
 assert.equal((await owner('print',{id:r.id})).items[0].qty,3);
 const rows=(await owner('export',[{id:r.id},{id:next.id}])).rows;
 assert.equal(rows.length,5);
 assert.equal(rows.reduce((n,x)=>n+x[8],0),64000);
 assert.equal((await owner('dashboard')).report.reduce((n,x)=>n+x.boxes,0),5);
 const lines=['00000000001','00000000002','00000000003'];
 const send=(id,waybills)=>staff('sent',id,{waybills,carrier:'logen'});
 assert.equal((await send(r.id,lines.slice(1))).code,'waybill');
 assert.equal((await send(r.id,[...lines.slice(1),lines[2]])).code,'used');
 assert.equal((await owner('batch',[{id:r.id,waybills:lines},{id:next.id,waybills:['00000000004',lines[1]]}])).code,'hold');
 assert.equal((await owner('dashboard')).orders.length,2);
 assert((await send(r.id,lines)).ok);
 assert.equal((await send(next.id,[lines[1],'00000000004'])).code,'used');
 const track=()=>rpc('retail_parcel_track_v4',r.id,a.p.p_phone);
 assert.deepEqual((await track()).waybills,lines);
 const fixed=[lines[0],'00000000005',lines[2]];
 const prior={previous_carrier:'logen',previous_waybills:lines,carrier:'logen',waybills:fixed};
 assert((await staff('correct',r.id,prior)).ok);
 assert.deepEqual((await track()).waybills,fixed);
 assert.equal((await staff('correct',r.id,prior)).code,'stale');
 assert(!(await staff('delivered',r.id,prior)).ok);
 assert((await staff('delivered',r.id,{...prior,previous_waybills:fixed})).ok);
 assert((await staff('cancel',next.id,{refund_checked:true})).ok);
 assert(!(await staff('cancel',next.id,{refund_checked:true})).ok);
 assert.equal(await stock(),27);
 await reset();
 await db.query('update '+goods+' set freight=3500');
 for(const op of ['abandon','expire','failed','refunded']){
  const c=await order(3,true,16300);
  const {id,total}=await submit(c);assert.equal(total,48900);
  assert.equal(await stock(),27);
  if(op==='expire'){
   await db.query("update "+orders+" set created_at=now()-interval '16 minutes' where id=$1",[id]);
   await rpc('retail_parcel_catalog_v4');
  }else{
   if(op!=='abandon'){
    assert(!(await pay('claim',id,c,16300)).ok);
    assert((await pay('claim',id,c)).ok);
    if(op==='refunded'){
     assert((await pay('paid',id,c)).ok);
     assert((await staff('refund',id)).ok);
     assert.equal((await pay('read',id,c)).total,48900);
    }
   }
   assert((await pay(op,id,c)).ok);
   assert(!(await pay(op,id,c)).ok);
  }
  assert.equal(await stock(),30);
  await age();
 }
 await reset();
 await db.query('update '+goods+' set freight=0,stock=5');
 const attempts=await Promise.all([order(3),order(3)]);
 const results=await Promise.all(attempts.map(submit));
 assert.equal(results.filter(r=>r.ok).length,1);
 assert.equal(results.filter(r=>r.code==='stock').length,1);
 assert.equal(await stock(),2);
 assert((await submit(await order(2))).ok);
 assert.equal(await stock(),0);
 await reset();
 console.log('PASS 2+3 boxes same phone, retry, stock race, invalid quantity/price, freight per box, card expiration/failure/refund, bank cancel, print/export and individual waybills');
};
