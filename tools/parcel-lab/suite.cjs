'use strict';
const assert=require('node:assert/strict');
const goods='hoonie_parcel_private.goods_v3',orders='hoonie_parcel_private.orders_v3';
const sku='7c1ba280-6048-4a13-a797-f2d9314dc13f';
async function buy(db,i,card=false,postal='12345',addr='가상시 시험로 20'){
 const key=crypto.randomUUID();
 const r=await db.query("select retail_parcel_request_v4($1,$2,1,'모의고객',$3,$4,$5,true,true,12800,$6) as r",
 [sku,key,'010'+String(i).padStart(8,'0'),postal,addr,card]);
 return {...r.rows[0].r,key};
}
async function burst(db,clients){
 const initial=(await db.query('select stock from '+goods)).rows[0].stock;
 const gate=await db.connect();
 try{
  await gate.query('begin');
  await gate.query('select * from hoonie_parcel_private.gate_v3 for update');
  const pending=Promise.all(clients.map((c,i)=>buy(c,i+100,true)));
  let waiting=0;
  try{
   for(let i=0;i<100&&waiting<50;i++){
    waiting=Number((await db.query("select count(*) n from pg_stat_activity where usename='parcel_lab' and wait_event_type='Lock' and query like 'select retail_parcel_request_v4%'")).rows[0].n);
    if(waiting<50)await new Promise(r=>setTimeout(r,25));
   }
  }finally{await gate.query('commit');}
  const results=await pending;
  const counts={};
  for(const r of results){const k=r.ok?'accepted':r.code;counts[k]=(counts[k]||0)+1;}
  const stock=(await db.query('select stock from '+goods)).rows[0].stock;
  console.log('concurrent sessions',waiting,counts,'remaining',stock);
  assert.equal(waiting,50);assert.equal(stock+counts.accepted,initial);
  return counts;
 }finally{gate.release();}
}
module.exports=async db=>{
 assert.equal((await buy(db,9)).code,'closed');
 await db.query('update hoonie_parcel_private.gate_v3 set enabled=true,card_enabled=true;update '+goods+' set enabled=true');
 const clients=await Promise.all(Array.from({length:50},()=>db.connect()));
 try{
  assert.deepEqual(await burst(db,clients),{accepted:4,busy:46});
  // Stress only the stock guard in a disposable test database. Keep the real rate caps in force.
  await db.query("update "+orders+" set created_at=now()-interval '2 min',status='packing',pay_state='paid'");
  for(let j=0;j<6;j++){
    for(let i=0;i<4;i++)assert((await buy(db,200+j*4+i)).ok);
    await db.query("update "+orders+" set created_at=now()-interval '2 min',status='packing' where status='received'");
  }
  const last=await burst(db,clients.map(c=>({query:(sql,args)=>{args[2]='0109'+args[2].slice(-7);return c.query(sql,args);}})));
  assert.deepEqual(last,{accepted:2,stock:48});
  // What-if fixture only. Raise admission caps temporarily on the disposable server.
  const sql=(await db.query("select pg_get_functiondef(oid) as src from pg_proc where proname='retail_parcel_request_v3'")).rows[0].src;
  const experiment=sql.replace("status='received')>=5","status='received')>=50")
    .replace("interval '1 minute')>=4","interval '1 minute')>=50");
  assert.notEqual(experiment,sql);
  await db.query('truncate '+orders+';update '+goods+' set stock=30');
  try{
   await db.query(experiment);
   console.log('SIMULATION ONLY: relaxed caps, same stock guard');
   assert.deepEqual(await burst(db,clients),{accepted:30,stock:20});
  }finally{await db.query(sql);}
 }finally{clients.forEach(c=>c.release());}
 await db.query('truncate '+orders+';update '+goods+' set stock=30');
 await require('./campaign.cjs')(db);
 await require('./workflow.cjs')(db,buy);
};
