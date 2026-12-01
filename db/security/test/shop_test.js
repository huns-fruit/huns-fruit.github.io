// 실행: 저장소 폴더에서 python3 -m http.server 8765 --bind 127.0.0.1 을 띄운 뒤 node db/security/test/<이 파일>
// 손님 주문 흐름 시험 — 로컬 서버 + 쓰기 요청(POST 등) 전부 가로채기. 운영 DB·사장님 폰에는 아무것도 가지 않는다.
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:8765/index.html';
const scenarios = [
  { name: 'A 정상 접수 → 완료 화면, 손님 화면이 ntfy 보냄(서버 미발송), 재고 RPC 안 부름', rpc: [{ status: 200, body: { ok: true, code: 'ok', notified: false } }],
    expect: { done: true, ntfy: 1, decrement: 0, legacy: 0 } },
  { name: 'B 서버가 연속 주문 차단 → 안내 창, 주문 화면 유지, 알림 없음', rpc: [{ status: 200, body: { ok: false, code: 'too_fast', msg: '방금 이 번호로 주문이 접수됐어요. 30초 뒤에 다시 주문해 주세요.' } }],
    expect: { done: false, ntfy: 0, alert: '30초 뒤에', decrement: 0 } },
  { name: 'C 통신 끊김 2번 뒤 성공 → 같은 주문번호로 재전송, 완료', rpc: ['abort', 'abort', { status: 200, body: { ok: true, code: 'ok', notified: true } }],
    expect: { done: true, ntfy: 0, sameNo: true, calls: 3 } },
  { name: 'D 서버 함수 없음(404, DB 반영 전) → 예전 방식으로 접수 + 재고 RPC', rpc: [{ status: 404, body: { code: 'PGRST202' } }],
    expect: { done: true, legacy: 1, decrement: 1, ntfy: 1 } },
  { name: 'E 서버 명단 차단 번호 → 차단 안내 창', rpc: [{ status: 200, body: { ok: false, code: 'blocked_phone', msg: '죄송해요, 이 번호로는 온라인 주문을 받을 수 없어요. 가게(033-765-1531)로 문의해 주세요.' } }],
    expect: { done: false, alert: '이 번호로는', ntfy: 0 } },
  { name: 'G 첫 응답만 끊기고 재시도로 끝남(서버 알림 없음) → 손님 화면이 사장님 알림을 보냄', rpc: ['abort', { status: 200, body: { ok: true, code: 'retry', notified: false } }],
    expect: { done: true, ntfy: 1, decrement: 0, sameNo: true } },
  { name: 'F 통신이 끝내 안 됨 → 다시 눌러 달라는 안내, 접수 안 된 것으로 표시', rpc: ['abort', 'abort', 'abort'],
    expect: { done: false, alert: '아직 가게로 전달되지 않았어요', calls: 3 } },
];
(async () => {
  const browser = await chromium.launch();
  let fail = 0;
  for (const sc of scenarios) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    const log = { rpc: [], ntfy: 0, decrement: 0, legacy: 0, otherWrites: [] , alerts: [] };
    let i = 0;
    await page.route('**/*', async (route) => {
      const req = route.request(), url = req.url(), m = req.method();
      if (url.includes('ntfy.sh')) { log.ntfy++; return route.fulfill({ status: 200, body: '{}' }); }
      if (url.includes('wcs.naver') || url.includes('tosspayments')) return route.fulfill({ status: 200, body: '' });
      if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return route.continue();
      if (url.includes('/rpc/place_order')) {
        log.rpc.push(JSON.parse(req.postData()));
        const r = sc.rpc[Math.min(i++, sc.rpc.length - 1)];
        if (r === 'abort') return route.abort('connectionreset');
        return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) });
      }
      if (url.includes('/rpc/push_public_key')) return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });   // 읽기 전용 (특가 알림 준비 확인)
      if (url.includes('/rpc/decrement_catalog_stock')) { log.decrement++; return route.fulfill({ status: 204, body: '' }); }
      if (url.includes('/rest/v1/retail_orders')) { log.legacy++; return route.fulfill({ status: 201, body: '' }); }
      log.otherWrites.push(m + ' ' + url);
      return route.fulfill({ status: 204, body: '' });
    });
    page.on('dialog', d => { log.alerts.push(d.message()); d.accept(); });
    await page.goto(BASE);
    await page.waitForFunction(() => typeof goCheckout === 'function' && Array.isArray(PRODUCTS));
    await page.waitForTimeout(2500);   // 공용 DB 상품표(읽기) 반영 기다림
    await page.evaluate(() => {
      // ORDER_RETRY_WAIT 를 줄여 시험을 빠르게
      ORDER_RETRY_WAIT = [0, 50, 50];
      state.mode = 'pickup'; state.zone = 'pickup';
      const ok = (p) => { state.cart = [{ pid: p.id, oi: 0, qty: 1 }]; return !cartStockIssue() && meetMin() && !blockReason(); };
      const cands = PRODUCTS.filter(p => !p.opts && !isSold(p) && !String(p.id).includes('apple-10kg'));
      // 재고 숫자가 있는 상품을 먼저 (재고 차감 경로까지 확인)
      if (!cands.some(p => stockOf(p) !== null && stockOf(p) > 1 && ok(p))) cands.some(ok);
      window.__pickedStock = stockOf(byId(state.cart[0].pid));
      goCheckout();
    });
    await page.fill('#ckName', '시험손님');
    await page.fill('#ckPhone', '010-0000-0000');
    await page.check('#agreeCk').catch(async () => { await page.click('#agreeBox'); });
    await page.click('#payBtn');
    await page.waitForTimeout(1500);
    const view = await page.evaluate(() => state.view);
    const picked = await page.evaluate(() => window.__pickedStock);
    if (sc.name.startsWith('A')) console.log('     (시험 상품 재고 숫자: ' + picked + ')');
    const e = sc.expect, errs = [];
    if (e.done !== undefined && (view === 'done') !== e.done) errs.push('화면=' + view);
    if (e.ntfy !== undefined && log.ntfy !== e.ntfy) errs.push('ntfy=' + log.ntfy);
    if (e.decrement !== undefined && log.decrement !== e.decrement) errs.push('decrement=' + log.decrement);
    if (e.legacy !== undefined && log.legacy !== e.legacy) errs.push('legacy=' + log.legacy);
    if (e.calls !== undefined && log.rpc.length !== e.calls) errs.push('rpc호출=' + log.rpc.length);
    if (e.sameNo && new Set(log.rpc.map(b => b.p_order.no)).size !== 1) errs.push('주문번호가 바뀜');
    if (e.alert && !log.alerts.some(a => a.includes(e.alert))) errs.push('안내창=' + JSON.stringify(log.alerts));
    if (log.rpc[0] && (log.rpc[0].p_order.phone !== '010-0000-0000' || !/^HN\d{8}-\d{6}$/.test(log.rpc[0].p_order.no))) errs.push('보낸 주문 형식 이상');
    if (sc.name.startsWith('A')) {
      const hint = log.rpc[0] && log.rpc[0].p_order.stockHint;
      if (!hint || !Object.keys(hint).length) errs.push('stockHint 안 보냄');
      const saved = await page.evaluate(() => JSON.stringify(state.orders[0] || {}));
      if (saved.includes('stockHint')) errs.push('기기 저장 주문에 stockHint 남음');
    }
    if (log.otherWrites.length) errs.push('예상 밖 쓰기 요청: ' + log.otherWrites.join(', '));
    console.log((errs.length ? '  ❌ ' : '  ✅ ') + sc.name + (errs.length ? ' — ' + errs.join(' / ') : ''));
    if (errs.length) fail++;
    if (sc.name.startsWith('A')) await page.screenshot({ path: 'shop_done.png' });
    await ctx.close();
  }
  await browser.close();
  console.log(fail ? `\n${fail}개 실패` : '\n모두 통과');
  process.exit(fail ? 1 : 0);
})();
