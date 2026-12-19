'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright'),sharp=require('sharp'),Excel=require('exceljs');
const {install,service}=require('./service.cjs'),{zone,dispatch,margin}=require('./policy.cjs');
const root=path.resolve(__dirname,'../..'),out=path.resolve(root,'../parcel-open-preview');
const rules={approved:{'12345':'가상시 시험로'},blocked:['99999']};
const calendar={cutoff:840,closed:['2026-12-25'],openDays:[1,2,3,4,5]};
const owner={role:'admin'};
module.exports=async(db,buy)=>{
 fs.mkdirSync(out,{recursive:true});
 const rpc=async(sql,...params)=>(await db.query('select '+sql+' result',params)).rows[0].result;
 const staff=(k,id=null,d={})=>rpc('retail_parcel_staff_v4($1,$2,$3)',k,id,d);
 await install(db);
 assert.equal(zone('63001','제주시 시험로 1',rules),'blocked');
 assert.equal(zone('99999','가상시 시험로 1',rules),'blocked');
 assert.equal(zone('12345','다른시 시험로 2',rules),'review');
 assert.equal(zone('12345','가상시 시험로 1',rules),'ok');
 assert.equal((await buy(db,81,false,'63001','제주시 시험로 1')).code,'address');
 assert.equal(dispatch(new Date('2026-12-24T04:59Z'),calendar),'2026-12-24');
 assert.equal(dispatch(new Date('2026-12-24T05:00Z'),calendar),'2026-12-28');
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},locale:'ko-KR',serviceWorkers:'block'});
  const events=[],prints=[],errors=[];
  const decode=async bytes=>{
   const im=sharp(bytes,{limitInputPixels:16000000,failOn:'warning'});
   assert(['png','jpeg','webp'].includes((await im.metadata()).format));
   return im.rotate().resize({width:1300,withoutEnlargement:true}).jpeg().toBuffer();
  };
  const svc=service(db,{rules,staff,decode,notify:async e=>events.push(e),print:async(id,html)=>{
    const page=await ctx.newPage();
    try{await page.setContent(html);assert.match(await page.innerText('.pack-slip'),/경산 부사사과/);
     await page.pdf({path:path.join(out,'slip-'+prints.length+'.pdf'),width:'80mm',height:'150mm'});prints.push(id);
    }finally{await page.close()}
  }});
  const drain=()=>Promise.all([svc.drain(),svc.drain()]);
  const info={ship:dispatch(new Date('2026-12-20T03:00Z'),calendar)};
  const customer=await ctx.newPage(),admin=await ctx.newPage();
  for(const p of [customer,admin]){
   p.setDefaultTimeout(6000);p.on('dialog',x=>x.accept());p.on('pageerror',x=>errors.push(x.message));
   await p.exposeFunction('parcelLab',async(action,x)=>{
    if(action==='info')return info;
    if(action==='zone')return zone(x.postal,x.addr,rules);
    if(action==='claim'){const state=await svc.claim({...x,photo:Buffer.from(x.photo,'base64')});await drain();return state;}
    assert.equal(p,admin);
    if(action==='dashboard')return svc.dashboard(owner,x);
    if(action==='photo')return (await svc.photo(owner,x)).toString('base64');
    if(action==='excel')return Buffer.from(await svc.excel(owner,x)).toString('base64');
    if(action==='sent')return svc.batch(owner,x,true);
    throw Error('not supported');
   });
   await p.exposeFunction('localRPC',async(f,x)=>{
    if(f==='retail_parcel_catalog_v4')return rpc('retail_parcel_catalog_v4()');
    if(f==='retail_parcel_staff_v4'&&p===admin)return staff(x.p_action,x.p_id,x.p_data);
    if(f==='retail_parcel_track_v4')return rpc('retail_parcel_track_v4($1,$2)',x.p_id,x.p_phone);
    if(f==='retail_parcel_request_v4'&&p===customer){
     if(zone(x.p_postal,x.p_address,rules)!=='ok')return {code:'address'};
     const r=await rpc('retail_parcel_request_v4($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',x.p_sku,x.p_request,x.p_version,x.p_name,x.p_phone,x.p_postal,x.p_address,x.p_mainland,x.p_consented,x.p_total,x.p_card);
     await drain();return r;
    }
    throw Error('Unexpected RPC');
   });
  }
  await ctx.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url()),f=url.pathname.slice(1);
   if(url.origin!=='https://lab.test'||req.method()!=='GET')return route.abort();
   // This historical fixture exercises v4. The production bridge has its own release-ui test.
   if(f==='js/parcel-ops.mjs')return route.fulfill({contentType:'application/javascript',body:'export function updateDesk(){}'});
   if(f==='js/parcel-checkout.js')return route.fulfill({contentType:'application/javascript',body:"window.ParcelCheckout={list:()=>sbRpc('retail_parcel_catalog_v4',{}),submit:p=>sbRpc('retail_parcel_request_v4',p)}"});
   if(f==='js/core.js')return route.fulfill({contentType:'application/javascript',body:"var sbRpc=window.localRPC,authReadSession=()=>({}),authExpired=()=>false,sbSetToken=()=>{},BANK={bank:'모의은행',no:'시험용',holder:'가상'};"});
   if(!/^(parcel(-admin)?\.html|css\/parcel\.css|js\/parcel-[a-z]+\.m?js|assets\/img\/gyeongsan-fuji-1219\.jpg)$/.test(f))return route.abort();
   return route.fulfill({path:path.join(root,f),contentType:f.endsWith('jpg')?'image/jpeg':f.endsWith('js')?'application/javascript':f.endsWith('css')?'text/css':'text/html; charset=utf-8'});
  });
  async function panel(p){
   await p.addScriptTag({path:__dirname+'/panel.js'});
   await p.waitForSelector(p===admin?'#lab':'.facts');
  }
  await customer.clock.setFixedTime(new Date('2026-12-20T03:00Z'));
  await customer.goto('https://lab.test/parcel.html');await panel(customer);
  await customer.click('.facts summary');await customer.waitForSelector('.fuji img');
  await customer.screenshot({path:out+'/customer.png',fullPage:true,clip:{x:0,y:0,width:390,height:Math.ceil(await customer.locator('#offer').evaluate(e=>e.getBoundingClientRect().bottom+12))}});
  await customer.click('#offer button');
  for(const [k,v] of Object.entries({name:'모의고객',phone:'01000000040',postal:'63000',addr:'제주시 시험로 10'}))await customer.fill('#'+k,v);
  await customer.check('#agree');await customer.check('#mainland');await customer.waitForSelector('text=이 주소는 택배 배송이 어렵습니다.');
  assert(await customer.isDisabled('#submit'));
  await customer.fill('#postal','12345');await customer.fill('#addr','가상시 시험로 20');await customer.press('#addr','Tab');
  await customer.click('#submit');await customer.waitForSelector('#bankInfo:visible');
  const id=await customer.innerText('#receiptId');
  assert.equal(prints.length,0);assert.equal(events[0].kind,'received');
  assert((await staff('ready',id)).ok);
  const card=await buy(db,41,true);
  for(const k of ['claim','paid'])assert((await rpc("parcel_payment_server_v4($1,$2,'mock',12800,$3)",k,card.id,card.key)).ok);
  const worker=svc.worker(100);
  try{
   for(let i=0;i<100&&prints.length<2;i++)await new Promise(resolve=>setTimeout(resolve,100));
   assert.equal(worker.error(),null);
  }finally{worker.stop();}
  await drain();await drain();
  assert.equal(prints.length,2);assert.equal(new Set(prints).size,2);
  assert.deepEqual(events.map(x=>x.kind),['received','paid','paid']);
  assert(!JSON.stringify(events).includes('010000000'));
  const ids=[id,card.id];
  const bills=ids.map((id,i)=>({id,waybill:'0123456789'+i}));
  await assert.rejects(svc.batch(owner,bills,false));
  await assert.rejects(svc.batch(owner,[bills[0],{...bills[1],waybill:'123'}],true));
  await assert.rejects(svc.excel({},ids));
  await assert.rejects(svc.dashboard({}));
  const rates={unit:7000,box:500,carrier:3500,cardBps:300};
  assert.equal(margin({status:'canceled',pay_state:'bank'},rates),null);
  const dash=await svc.dashboard(owner,{[id]:rates,[card.id]:rates});
  assert(dash.orders.every(o=>o.ready));assert.deepEqual(dash.orders.map(o=>o.margin.contribution),[1800,1416]);
  console.log('PASS zone + cutoff + holiday, two paid orders, alerts and two PDF jobs, batch rollback, contribution');
  await admin.goto('https://lab.test/parcel-admin.html');await panel(admin);
  await admin.click('#lab summary');
  const inputs=admin.locator('#lab details input');
  for(const [i,v] of [7000,500,3500,3].entries())await inputs.nth(i).fill(String(v));
  await admin.click('#lab details button');await admin.waitForSelector('text=/1,416원/');
  for(let i=0;i<2;i++){
   const row=admin.locator('#lab .line').nth(i);
   await row.locator('input[type=checkbox]').check();await row.locator('input[placeholder]').fill(bills[i].waybill);
  }
  const dl=admin.waitForEvent('download');
  await admin.click('#lab button:text("엑셀")');
  const file=path.join(out,'sample.xlsx');await (await dl).saveAs(file);
  const book=new Excel.Workbook();await book.xlsx.readFile(file);
  assert.equal(book.worksheets[0].rowCount,3);assert.equal(book.worksheets[0].getCell('C2').value,'01000000040');
  await admin.locator('#lab').screenshot({path:out+'/admin.png'});
  await admin.click('#lab button:text("일괄")');await admin.waitForSelector('#rows .waybill b');
  await assert.rejects(svc.batch(owner,bills,true));
  await customer.click('#lookup summary');await customer.fill('#findPhone','01000000040');await customer.click('#track button');
  await customer.waitForSelector('#claims:visible');
  const photo=fs.readFileSync(path.join(root,'assets/img/gyeongsan-fuji-1219.jpg'));
  const claim={id,phone:'01000000040',kind:'교환',reason:'모의 파손',photo};
  await assert.rejects(svc.claim({...claim,phone:'01000000041'}));
  await assert.rejects(svc.claim({...claim,photo:Buffer.from('bad')}));await assert.rejects(svc.claim({...claim,photo:Buffer.alloc(3000001)}));
  await customer.selectOption('#claims select','환불');await customer.fill('#claims input[maxlength]','모의 파손');
  await customer.setInputFiles('#claims input[type=file]',{name:'mock.jpg',mimeType:'image/jpeg',buffer:photo});
  await customer.locator('#lookup').screenshot({path:out+'/claim.png'});
  await customer.click('#claims button');await customer.waitForSelector('#claims output:text("확인 대기")');
  assert.equal(await svc.claim(claim),'기존 접수 확인');
  await assert.rejects(svc.photo({},id));assert.equal(events.at(-1).kind,'claim');
  await admin.reload();await panel(admin);await admin.click('#lab button:text("사진 확인")');await admin.waitForSelector('#lab img');
  assert.equal((await staff('list')).orders.filter(o=>o.status==='sent').length,2);
  assert.equal((await rpc('retail_parcel_catalog_v4()')).offers[0].remaining,28);
  assert.deepEqual(errors,[]);console.log('PASS XLSX round trip, 2 shipments, photo intake and owner preview, duplicates blocked; no actual refund');
 }finally{await browser.close();}
};
