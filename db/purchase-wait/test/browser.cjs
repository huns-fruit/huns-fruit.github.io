const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname,'../../..');
const contentTypes = {'.js':'text/javascript','.html':'text/html','.css':'text/css','.webmanifest':'application/json'};
(async()=>{
  const origin='https://retail-wait.test';
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium',args:['--no-sandbox']});
  try {
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const errors=[], calls=[];
    const catalog={items:{daepa:{stock:20},mu:{stock:0,soldout:true}},updatedAt:2000000000000};
    let rejectCapacity=true;
    let config={enabled:true,delivery:true,pickup:false}, saved=[], failPublish=false;
    const requestId='00000000-0000-4000-8000-000000000001';
    await context.route('**/*',async route=>{
      const url = new URL(route.request().url());
      if (url.origin===origin) {
        const file=url.pathname==='/'?'/index.html':url.pathname;
        try {return route.fulfill({body:await fs.readFile(path.join(root,file)),
          contentType:contentTypes[path.extname(file)] || 'application/octet-stream'});}
        catch {return route.fulfill({status:404});}
      }
      if (!url.pathname.startsWith('/rest/v1/')) return route.abort();
      const fn=url.pathname.split('/').at(-1);
      const body=route.request().postDataJSON();
      if (route.request().method()!=='GET') calls.push([fn,body]);
      let data=null,status=200;
      if (fn==='purchase_wait_status') data=config;
      else if (fn==='app_state') data=url.searchParams.get('select')==='u:value->updatedAt'?[{u:catalog.updatedAt}]:[{value:catalog}];
      else if (fn==='purchase_wait_save'){
        const existing=saved.find(r=>r.mode===body.p_mode && r.state==='pending');
        if (existing) {existing.lines=body.p_lines; data=existing.id;}
        else {data=saved.length? '00000000-0000-4000-8000-000000000002':requestId;
          saved.unshift({id:data,day:'2026-12-14',mode:body.p_mode,state:'pending',lines:body.p_lines});}
      } else if (fn==='purchase_wait_list') data=saved;
      else if (fn==='purchase_wait_cancel'){saved.find(r=>r.id===body.p_id).state='cancelled'; data=true;}
      else if (fn==='purchase_wait_admin') data={active:2,modes:{delivery:1,pickup:1},hours:{18:1,20:1},
        confirmed:4,converted:1,sales:22500,unconverted:3,demand:[{pid:'daepa',wanted:4,restock:1,stock:8,received:10}],
        trends:[{pid:'daepa',demand_day:'2026-12-14',qty:4}],outbox:{failed:1}};
      else if (fn==='purchase_wait_publish'){
        if(failPublish){status=500; data={};}
        else data={day:'2026-12-14',confirmed:2};
      } else if (fn==='place_order') {
        data=rejectCapacity ? {ok:false,code:'delivery_capacity',msg:'해당 날짜 배달이 마감됐어요'}
          : {ok:true,code:'ok',no:body.p_order.no,notified:true};
      }
      else if (fn==='get_customer_order_statuses' || fn==='retail_orders') data=[];
      return route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
    });
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',dialog=>dialog.accept());
    await page.clock.setFixedTime(new Date('2026-12-14T09:00:00Z'));
    await page.goto(origin);
    await page.locator('#waitHistory').waitFor();
    assert.match(await page.locator('#modeBanner').innerText(),/내일 판매할 신선한 상품/);
    assert.match(await page.locator('.mrow[data-id="daepa"] .mprice').innerText(),/가격 확정 전/);
    await page.locator('.mrow[data-id="daepa"] [data-add]').click();
    await page.locator('#cartbar').click();
    await page.locator('#toCheckout').click();
    if (process.env.WAIT_SCREENSHOTS) await page.screenshot({path:process.env.WAIT_SCREENSHOTS+'/purchase-wait-shop.png'});
    await page.getByRole('button',{name:'구매 대기 신청 저장'}).click();
    await page.getByText('가격·재고 확정 전',{exact:true}).waitFor();
    assert.equal(calls.filter(([fn])=>fn==='place_order').length,0);
    assert.equal(calls.filter(([fn])=>fn==='decrement_catalog_stock').length,0);
    await page.getByRole('button',{name:'수량 변경'}).click();
    await page.locator('#waitForm input[type=number]').fill('3');
    await page.getByRole('button',{name:'구매 대기 신청 저장'}).click();
    await page.getByText(/대파.*× 3/).waitFor();
    assert.equal(saved.length,1);
    await page.getByRole('button',{name:'구매 대기 창 닫기'}).click();
    await page.locator('#cartBody [data-mode=pickup]').click();
    assert.notEqual(await page.locator('#toCheckout').textContent(),'구매 대기 신청');
    assert.match(await page.locator('#toCheckout').textContent(),/포장/);
    config={enabled:true,delivery:true,pickup:true};
    await page.clock.setFixedTime(new Date('2026-12-14T11:00:00Z'));
    await page.evaluate(()=>PurchaseWait.refresh());
    assert.equal(await page.locator('#toCheckout').textContent(),'구매 대기 신청');
    await page.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'));
    assert.equal(await page.locator('#toCheckout').textContent(),'구매 대기 신청');
    await page.locator('#cartBack').click();
    await page.locator('.mrow[data-id="mu"] [data-wait-restock]').click();
    await page.getByRole('button',{name:'구매 대기 신청 저장'}).click();
    await page.getByRole('button',{name:'신청 취소'}).first().click();
    await page.getByText('취소',{exact:true}).waitFor();
    await page.getByRole('button',{name:'구매 대기 창 닫기'}).click();
    const accepted=saved.find(r=>r.id===requestId);
    config={enabled:true,delivery:false,pickup:false};
    accepted.state='ready';
    accepted.can_load=true;
    accepted.offer=[{pid:'daepa',oi:0,qty:3,price:3000,stock:2,available:true}];
    accepted.current=[{pid:'daepa',oi:0,qty:3,price:2000,stock:2,available:true}];
    await page.evaluate(()=>PurchaseWait.refresh());
    await page.evaluate(()=>{location.hash='purchase-wait';});
    await page.getByText(/판매 확정 이후 가격 변경/).waitFor();
    await page.getByRole('button',{name:'가격 확인하고 장바구니에 담기'}).click();
    await page.locator('#cartBody .crow').waitFor();
    assert.equal(await page.locator('#cartBody .stp b').textContent(),'2');
    assert.match(await page.locator('#cartBody').innerText(),/무료배달|더 담아/);
    assert.equal(calls.filter(([fn])=>fn==='place_order').length,0);

    await page.clock.setFixedTime(new Date('2026-12-13T08:59:00Z'));
    assert.match(await page.evaluate(()=>blockReason()),/일요일|밤 9시/);
    await page.clock.setFixedTime(new Date('2026-12-14T08:59:00Z'));
    assert.equal(await page.evaluate(()=>PurchaseWait.waiting()),false);
    await page.clock.setFixedTime(new Date('2026-12-14T12:05:00Z'));
    await page.evaluate(()=>{
      PurchaseWait.clearOrder();
      state.cart=[{pid:"daepa",oi:0,qty:20}];
      state.mode="pickup";
      openCart();
    });
    await page.locator('#toCheckout').click();
    await page.locator('#ckName').fill('가상 고객');
    await page.locator('#ckPhone').fill('01000000001');
    await page.locator('#agreeCk').check();
    const [capacityDialog]=await Promise.all([page.waitForEvent('dialog'),page.locator('#payBtn').click()]);
    assert.match(capacityDialog.message(),/^해당 날짜 배달이 마감됐어요/);
    assert.equal(calls.filter(([fn])=>fn==='place_order').length,1);
    assert.equal(await page.locator('#viewDone').isVisible(),false);
    rejectCapacity=false;
    await page.locator('#payBtn').click();
    try { await page.locator('#viewDone').waitFor({timeout:5000}); } catch(e){ console.log({toast:await page.locator('#toast').textContent(),errors,calls:calls.map(c=>c[0])}); throw e; }
    const ordinary=calls.filter(([fn])=>fn==='place_order');
    assert.equal(ordinary.length,2);
    assert.equal(ordinary[0][1].p_order.mode,'pickup');
    assert.equal(ordinary[0][1].p_order.purchaseWaitId,undefined);
    console.log('PASS Sunday delivery restriction and 17:59 existing path; simulated ordinary order RPC');
    const admin=await context.newPage();
    admin.on('pageerror',e=>errors.push(e.message));
    admin.on('dialog',dialog=>dialog.accept());
    await admin.addInitScript(()=>{
      const payload=btoa(JSON.stringify({app_metadata:{role:'admin'},exp:2000000000}));
      localStorage.setItem('hoonie_retail_admin_auth_v1',JSON.stringify({access_token:'mock.'+payload+'.mock',refresh_token:'mock',expires_at:2000000000}));
    });
    await admin.goto(origin+'/admin.html');
    await admin.getByRole('button',{name:'구매 대기 관리'}).click();
    await admin.getByText('매입 참고 · 입고 요청 순').waitFor();
    assert.match(await admin.locator('#waitAdminData').innerText(),/25.0%/);
    if (process.env.WAIT_SCREENSHOTS) await admin.screenshot({path:process.env.WAIT_SCREENSHOTS+'/purchase-wait-admin.png'});
    await admin.locator('[data-wait-received=daepa]').fill('16');
    failPublish=true;
    await admin.locator('#waitPublish').click();
    await admin.getByText(/판매 확정 실패/).waitFor();
    failPublish=false;
    await admin.locator('#waitPublish').click();
    await admin.getByText(/2건의 판매 정보를 확정/).waitFor();
    assert.deepEqual(calls.filter(([name])=>name==='purchase_wait_publish').at(-1)[1],{p_received:{daepa:16}});
    assert.deepEqual(errors,[]);
    console.log('PASS mobile shop: 18:00 delivery wait/pickup regular, 20:00 both wait, 21:00 unconfirmed wait, restock/cancel, edit, price change, rehydrate, minimum guidance');
    console.log('PASS mobile admin: demand and conversion, failed publication, receipt quantity and retry');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
