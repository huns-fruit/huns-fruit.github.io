'use strict';
const assert=require('node:assert/strict');
const {sku}=require('./traffic.cjs');
module.exports=async db=>{
 const rpc=async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as result',args)).rows[0].result;
 const buyer=(op,x={})=>rpc('retail_parcel_checkout_v6',op,JSON.stringify(x));
 const owner=(op,x={})=>rpc('retail_parcel_owner_v6',op,JSON.stringify(x));
 const staff=(op,id,x={})=>rpc('retail_parcel_staff_v4',op,id,JSON.stringify(x));
 const check=async()=>{
  assert.equal((await buyer('visit')).code,'closed');
  assert.equal((await rpc('retail_parcel_catalog_v4')).enabled,false);
 };
 await check();
 assert((await buyer('info')).ship);
 assert.equal((await buyer('zone',{postal:'26400',addr:'강원특별자치도 원주시 시험로 20'})).zone,process.argv.includes('--national')?'ok':'review');
 if(process.argv.includes('--national')){
  for(const [postal,addr,zone] of [['26400','서울 중구 시험로 1','review'],['23120','인천 옹진군 시험로 1','ok'],['24200','강원 춘천시 백령로 1','ok'],['04524','서울 중구 세종대로 110','ok'],['58826','전남 신안군 시험로 1','blocked'],['40200','경북 울릉군 시험로 1','blocked'],['46768','부산 강서구 시험로 1','blocked'],['26400','제주 제주시 시험로 1','blocked']])assert.equal((await buyer('zone',{postal,addr})).zone,zone,postal);
 }
 assert.equal((await owner('dashboard')).zones,0);
 const privileges=(await db.query("select has_function_privilege('anon','public.retail_parcel_owner_v6(text,jsonb)','execute') a,has_function_privilege('anon','public.retail_parcel_request_v4(uuid,uuid,int,text,text,text,text,boolean,boolean,int,boolean)','execute') b")).rows[0];
 assert.deepEqual(privileges,{a:false,b:false});
 await db.query("create or replace function public.app_role() returns text language sql as $$select 'staff'::text$$");
 assert.equal((await owner('dashboard')).code,'denied');
 await db.query("create or replace function public.app_role() returns text language sql as $$select 'admin'::text$$");
 assert((await owner('zone_set',{zip:'26400',prefix:'강원특별자치도 원주시 시험로',confirmed:true})).ok);
 await db.query('update hoonie_parcel_private.gate_v3 set enabled=true,card_enabled=true;update hoonie_parcel_private.goods_v3 set enabled=true');
 const make=async i=>({sid:(await buyer('visit',{source:['instagram','navercafe','threads'][i%3]})).sid,
 p:{p_sku:sku,p_version:1,p_name:'가상',p_phone:'010'+String(i).padStart(8,'0'),p_address:'강원특별자치도 원주시 시험로 20',p_postal:'26400',
 p_total:12800,p_consented:true,p_mainland:true,p_card:true,p_request:crypto.randomUUID()}});
 const bad=await make(99);
 assert.equal((await buyer('submit',{...bad,p:{...bad.p,p_total:100}})).code,'changed');
 assert.equal((await buyer('submit',{...bad,p:{...bad.p,p_postal:'63010'}})).code,'address');
 await db.query('truncate hoonie_parcel_private.visit6');
 const people=await Promise.all(Array.from({length:50},(_,i)=>make(i)));
 const results=await Promise.all(people.map(x=>buyer('submit',x)));
 assert.equal(results.filter(r=>r.ok).length,4);
 assert.equal(results.filter(r=>r.code==='waiting').length,46);
 const paid=async(id,request)=>{
   for(const op of ['claim','paid'])assert((await rpc('parcel_payment_server_v4',op,id,'mock'+id,12800,request)).ok);
 };
 const ids=[];
 for(const [i,r] of results.entries())if(r.ok){ids.push(r.id);assert((await buyer('submit',people[i])).retry);await paid(r.id,people[i].p.p_request);}
 const next=people[results.findIndex(r=>r.ahead===0)];
 assert.equal((await buyer('poll',next)).code,'waiting');
 await db.query("update hoonie_parcel_private.orders_v3 set created_at=now()-interval '61 seconds'");
 assert.equal((await buyer('poll',next)).code,'turn');
 assert.equal((await owner('dashboard')).report.reduce((a,r)=>a+r.sales,0),51200);
 assert.equal((await owner('export',ids.map(id=>({id})))).rows.length,4);
 assert((await owner('print',{id:ids[0]})).ok);
 assert.equal((await owner('print',{id:ids[0]})).code,'skip');
 const batch=ids.map((id,i)=>({id,waybill:'0123456789'+i}));
 assert.equal((await owner('batch',[batch[0],{...batch[1],waybill:'3'}])).code,'hold');
 assert.equal((await owner('dashboard')).orders.length,4);
 assert.equal((await owner('batch',batch)).count,4);
 assert.equal((await owner('batch',batch)).code,'hold');
 const payload={id:ids[0],phone:people[results.findIndex(r=>r.ok)].p.p_phone,kind:'환불',reason:'모의사진',photo:require('fs').readFileSync('assets/img/gyeongsan-fuji-1219.jpg').toString('base64')};
 assert.equal((await buyer('claim',{...payload,phone:'01077777777'})).code,'invalid');
 assert((await buyer('claim',payload)).created);
 assert(!(await buyer('claim',payload)).created);
 assert((await owner('photo',{id:ids[0]})).photo);
 console.log('PASS release SQL locked/admin roles/area, payment amount, 50 -> 4+46, retry/turn, sales, print, XLSX rows, rollback and claim');
 const reset=()=>db.query('truncate hoonie_parcel_private.orders_v3,hoonie_parcel_private.visit6,hoonie_parcel_private.claim6,hoonie_parcel_private.print6,hoonie_parcel_private.box_labels7;update hoonie_parcel_private.goods_v3 set stock=30');
 await reset();
 if(process.argv.includes('--national'))await require('./multi-box.cjs')({db,buyer,owner,staff,rpc,make,reset});
 if(require('fs').existsSync(__dirname+'/release-ui.cjs'))await require('./release-ui.cjs')({db,buyer,owner,staff,rpc});
};
