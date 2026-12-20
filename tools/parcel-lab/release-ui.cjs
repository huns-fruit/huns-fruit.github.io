'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),Excel=require('exceljs');
module.exports=async({db,buyer,owner,staff,rpc})=>{
 const {handler}=await import('../../supabase/functions/parcel-payment/handler.mjs');
 let approvals=0,amount;
 const edge=handler(k=>k==='SUPABASE_URL'?'https://db.test':'mock',async(url,opt)=>{
  const d=JSON.parse(opt.body);
  if(url==='https://db.test/rest/v1/rpc/parcel_payment_server_v4')
   return Response.json(await rpc('parcel_payment_server_v4',d.p_action,d.p_id,d.p_key,d.p_amount,d.p_request));
  assert.equal(url,'https://api.tosspayments.com/v1/payments/confirm');
  approvals++;amount=d.amount;
  return Response.json({...d,currency:'KRW',totalAmount:d.amount,balanceAmount:d.amount,status:'DONE'});
 });
 const b=await chromium.launch({channel:'chrome',headless:true});
 try{
  const ctx=await b.newContext({viewport:{width:390,height:850},locale:'ko-KR',serviceWorkers:'block',acceptDownloads:true});
  const errors=[];
  await ctx.exposeFunction('localRPC',(name,p)=>{
   if(name==='retail_parcel_catalog_v4')return rpc(name);
   if(name==='retail_parcel_checkout_v6')return buyer(p.op,p.x);
   if(name==='retail_parcel_owner_v6')return owner(p.op,p.x);
   if(name==='retail_parcel_staff_v4')return staff(p.p_action,p.p_id,p.p_data);
   if(name==='retail_parcel_track_v4')return rpc(name,p.p_id,p.p_phone);
   throw Error(name);
  });
  await ctx.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),f=url.pathname==='/parcel'?'parcel.html':url.pathname.slice(1);
   if(url.origin!=='https://parcel.test')return route.abort();
   if(f==='functions/v1/parcel-payment'){
    const res=await edge(new Request(req.url(),{method:'POST',body:req.postData()}));
    return route.fulfill({json:await res.json(),status:res.status});
   }
   if(f==='js/core.js')return route.fulfill({contentType:'application/javascript',body:"var SB_URL=location.origin,sbHead=()=>({}),sbRpc=window.localRPC,authReadSession=()=>({}),authExpired=()=>false,sbSetToken=()=>{},BANK={bank:'시험',no:'가상',holder:'시험'};"});
   if(!/^(parcel(-admin)?\.html|css\/parcel\.css|js\/parcel-[a-z]+\.m?js|assets\/img\/gyeongsan-fuji-1219\.jpg)$/.test(f))return route.abort();
   return route.fulfill({path:f,contentType:f.endsWith('jpg')?'image/jpeg':f.endsWith('js')?'application/javascript':f.endsWith('css')?'text/css':'text/html; charset=utf-8'});
  });
  const a=await ctx.newPage(),c=await ctx.newPage();
  for(const p of [a,c]){
   p.setDefaultTimeout(8000);p.on('dialog',d=>d.accept());p.on('pageerror',e=>errors.push(e.message));
  }
  await c.addInitScript(()=>{
   window.TossPayments=()=>({widgets:()=>({
    setAmount:async x=>{if(x.value!==38400)throw Error('amount')},
    renderPaymentWindow:async()=>({on:(event,cb)=>{if(event==='paymentRequest')setTimeout(cb,50)}}),
    requestPayment:async x=>{location.href=x.successUrl+'&orderId='+x.orderId+'&amount=38400&paymentKey=simulated'}
   })});
  });
  const link='https://parcel.test/parcel.html?product=gyeongsan-fuji-3kg&utm_source=threads';
  await c.goto(link);
  assert.equal(await c.innerText('h1'),'가정용 경산 부사사과 3kg');
  assert.equal(await c.innerText('#offer .fuji h2'),'가정용 경산 부사사과');
  assert.match(await c.innerText('#offer'),/크기와 개수는 사진과 다를 수 있어요/);
  await c.click('#offer button');await c.waitForSelector('#ship6:visible');
  assert.match(await c.innerText('#selItem'),/^가정용 경산 부사사과 · 3kg/);
  assert.equal(await c.innerText('#total'),'12,800원');
  await c.click('#boxMore');await c.click('#boxMore');
  assert.equal(await c.innerText('#total'),'38,400원');
  await c.fill('#boxQty','31');
  assert(await c.isDisabled('#submit'));assert.equal(await c.innerText('#total'),'—');
  await c.fill('#boxQty','3');
  assert.equal(await c.innerText('#freight'),'무료배송');
  for(const width of [320,390]){
   await c.setViewportSize({width,height:850});
   assert.equal(await c.evaluate(()=>document.documentElement.scrollWidth),width);
  }
  if(process.env.PARCEL_FORM_PREVIEW)await c.locator('#order').screenshot({path:process.env.PARCEL_FORM_PREVIEW});
  for(const [k,v] of Object.entries({name:'모의',phone:'01000000040',postal:'63001',addr:'제주시 시험로 20'}))await c.fill('#'+k,v);
  await c.check('#mainland');await c.check('#agree');await c.check('#byCard');await c.click('#submit');
  await c.waitForSelector('#reply:text("주소가 정확한지")');assert.equal(approvals,0);
  await c.fill('#postal','26400');await c.fill('#addr','강원특별자치도 원주시 시험로 20');await c.click('#submit');
  await c.waitForSelector('#reply:text("카드 결제 완료")');
  assert.equal(approvals,1);assert.equal(amount,38400);assert(await c.isVisible('#another'));
  await a.goto('https://parcel.test/parcel-admin.html');await a.waitForSelector('#ops6 .line');
  assert.match(await a.innerText('#ops6 table'),/38,400/);
  await a.check('#ops6 .line input[type=checkbox]');
  const dl=a.waitForEvent('download');await a.click('#ops6 button:text("엑셀")');
  const book=new Excel.Workbook();await book.xlsx.readFile(await (await dl).path());
  assert.equal(book.worksheets[0].getCell('C2').value,'01000000040');
  assert.equal(book.worksheets[0].rowCount,4);
  assert.equal(book.worksheets[0].getCell('L4').value,3);
  assert.match(await a.innerText('#rows'),/3박스/);
  await a.click('button:text("포장표 보기")');
  await a.waitForSelector('#preview .qty');
  assert.equal(await a.innerText('#preview .qty'),'3박스');
  await a.click('button:text("주문 목록")');
  const inputs=a.locator('#ops6 .line input[placeholder]');
  assert.equal(await inputs.count(),3);
  for(let i=0;i<3;i++)await inputs.nth(i).fill('0123456789'+i);
  await a.click('#ops6 button:text("일괄")');
  await a.waitForSelector('#rows .waybill b');
  await c.click('#lookup summary');await c.fill('#findPhone','01000000040');await c.click('#track button');
  await c.waitForSelector('#claim6:visible');
  await c.fill('#why6','모의 파손');await c.setInputFiles('#photo6','assets/img/gyeongsan-fuji-1219.jpg');
  await c.click('#claim6 button');await c.waitForSelector('#claim6 output:text("접수했어요")');
  assert.equal(await c.locator('#tracking .waybill b').count(),3);
  assert.match(await c.innerText('#tracking'),/3번 박스/);
  await a.reload();await a.click('#ops6 button:text("사진 확인")');await a.waitForSelector('#ops6 img');
  // User returns to the same tab and buys for the same receiver, this time with paid freight.
  await db.query('update hoonie_parcel_private.goods_v3 set freight=3500,quote_version=quote_version+1');
  await c.click('#another');await c.click('#offer button');await c.click('#boxMore');
  assert.equal(await c.innerText('#price'),'25,600원');
  assert.equal(await c.innerText('#freight'),'7,000원');
  assert.equal(await c.innerText('#total'),'32,600원');
  for(const [k,v] of Object.entries({name:'모의',phone:'01000000040',postal:'26400',addr:'강원특별자치도 원주시 시험로 20'}))await c.fill('#'+k,v);
  await c.check('#mainland');await c.check('#agree');await c.click('#submit');
  await c.waitForSelector('#bankInfo:visible');
  assert.match(await c.innerText('#reply'),/2박스.*32,600/);
  assert.equal((await rpc('retail_parcel_catalog_v4')).offers[0].remaining,25);
  await db.query('update hoonie_parcel_private.gate_v3 set enabled=false,card_enabled=false');
  await c.goto(link);await c.waitForSelector('#reply:text("지금은 택배")');
  assert.equal(await c.locator('#offer button').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS real release pages, local payment handler mock approval x1, address, attribution, XLSX, shipment, claim and shut gate');
 }finally{await b.close();}
};
