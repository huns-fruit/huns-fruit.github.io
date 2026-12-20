'use strict';
// Disposable Windows PostgreSQL, loopback only. No Supabase connection strings.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {Pool}=require('pg');
const bin=path.join(process.env.PARCEL_LAB_DEPS,'node_modules/@embedded-postgres/windows-x64/native/bin');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'parcel-fixture-')),data=path.join(dir,'data');
const port=crypto.randomInt(49152,64000),password=crypto.randomBytes(30).toString('hex');
const cmd=(name,args)=>execFileSync(path.join(bin,name+'.exe'),args,{cwd:dir,windowsHide:true,stdio:['ignore','ignore','inherit']});
async function main(){
 const pw=path.join(dir,'pw');
 fs.writeFileSync(pw,password+'\n');
 try{cmd('initdb',['-D',data,'--no-locale','-E','UTF8','-U','parcel_lab','-A','scram-sha-256','--pwfile='+pw,'-N']);}
 finally{fs.unlinkSync(pw);}
 cmd('pg_ctl',['-D',data,'-l',path.join(dir,'pg.log'),'-o','-h 127.0.0.1 -p '+port+' -c max_connections=80','-w','start']);
 const db=new Pool({host:'127.0.0.1',port,user:'parcel_lab',database:'postgres',password,max:54,ssl:false,connectionTimeoutMillis:15000});
 try{
   const file=f=>fs.readFileSync(path.join(__dirname,'../../supabase/migrations',f+'.sql'),'utf8');
   const setup=fs.readFileSync(path.join(__dirname,'../test-parcel-fuji.cjs'),'utf8').split('await db.exec(`')[1].split('`);')[0];
   if(!setup.startsWith('create role service_role'))throw Error('fixture missing');
   await db.query(setup);
   for(const f of ['20261219112500_parcel_v3','20261219113000_parcel_card_tracking','20261219115500_parcel_check','20261219145500_parcel_fuji','20261219150000_parcel_fuji_stock','20261219152000_parcel_stock_display']){
     let sql=file(f);
     if(f.endsWith('parcel_fuji'))sql=sql.replaceAll('now()',"(timestamptz '2026-12-21 10:00+09')");
     await db.query(sql);
   }
   if(process.argv.includes('--release')){
    await db.query(file('20261219162000_parcel_checkout_v6'));
    if(process.argv.includes('--national')){
     await db.query(file('20261219211000_parcel_national'));
     const cat=(await db.query('select public.retail_parcel_catalog_v4() c')).rows[0].c;
     if(!cat.enabled||cat.offers.length!==1||cat.offers[0].remaining!==30||cat.offers[0].total!==12800)throw Error(JSON.stringify(cat));
     await db.query('update hoonie_parcel_private.gate_v3 set enabled=false,card_enabled=false;update hoonie_parcel_private.goods_v3 set enabled=false');
    }
    const verify=async()=> (await db.query(file('checks/20261220_parcel_multi_box'))).rows[0];
    const before=await verify();
    await db.query(file('20261220012628_parcel_multi_box'));
    const after=await verify();
    if(before.qty||!after.qty||!after.labels||!after.staff_private||!after.checkout_public||
       JSON.stringify(before.offers)!==JSON.stringify(after.offers))throw Error('Migration check failed');
    if(process.argv.includes('--fingerprints'))console.log(JSON.stringify({before:before.bodies,after:after.bodies}));
    await require('./release.cjs')(db);
   }else await require('./suite.cjs')(db);
 }finally{await db.end();cmd('pg_ctl',['-D',data,'-m','fast','-w','stop']);}
}
main().catch(e=>{console.error(e.message,e.stack?.slice(0,700));process.exitCode=1});
