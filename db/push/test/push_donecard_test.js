// 실행: 저장소 폴더에서 python3 -m http.server 8765 --bind 127.0.0.1 을 띄운 뒤 node db/push/test/push_donecard_test.js
// 주문 완료 화면 '🔔 특가 알림 받아 보실래요?' 안내 시험. 푸시 서비스·쓰기 요청은 전부 가짜.
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:8765/index.html';
const UA = {
  galaxy: 'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  kakao: 'Mozilla/5.0 (Linux; Android 14; SM-S918N Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0 Mobile Safari/537.36 KAKAOTALK 10.8.0',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  pc: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
};
const ORDER = `({no:'HN20261202-654321', at:Date.now(), time:'10:00', mode:'pickup', zone:'pickup', slot:'now', slotLabel:'바로', eta:'', sub:10000, pay:'무통장입금', total:10000,
  name:'시험손님', phone:'010-0000-0000', depositor:'', receiptType:'none', receiptNo:'', receiptLabel:'', addr:STORE.addr, gate:'', memo:'',
  items:[{pid:'x', oi:0, name:'딸기', unit:'1팩', opt:'', qty:1, price:10000, sum:10000}], status:'received', statusAt:Date.now()})`;
let fails = 0;
const ok = (c, n, x) => { console.log((c ? '  ✅ ' : '  ❌ ') + n + (c || x === undefined ? '' : ' — ' + JSON.stringify(x))); if (!c) fails++; };

async function open(browser, { ua, ready = true, perm = 'default', subscribed = false, standalone = false, mobile = true }) {
  const ctx = await browser.newContext({ userAgent: ua, viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const log = { rpc: [], writes: [] };
  await page.addInitScript(({ perm, subscribed, standalone }) => {
    if (standalone) Object.defineProperty(navigator, 'standalone', { get: () => true });
    if (window.Notification) {
      window.__permNow = perm;
      Object.defineProperty(Notification, 'permission', { get: () => window.__permNow });
      Notification.requestPermission = () => { window.__permNow = 'granted'; return Promise.resolve('granted'); };
    }
    if (window.PushManager) {
      const mk = () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/fake', toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'B' + 'x'.repeat(86), auth: 'a'.repeat(22) } }; }, unsubscribe() { return Promise.resolve(true); } });
      let cur = subscribed ? mk() : null;
      PushManager.prototype.getSubscription = function () { return Promise.resolve(cur); };
      PushManager.prototype.subscribe = function () { cur = mk(); return Promise.resolve(cur); };
      ServiceWorkerRegistration.prototype.showNotification = function () { return Promise.resolve(); };
      if (subscribed) {
        localStorage.setItem('hoonie_push_v1', JSON.stringify({ on: true, at: new Date().toISOString(), endpoint: 'https://fcm.googleapis.com/fcm/send/fake' }));
        navigator.serviceWorker.register('/sw.js');
      }
    }
  }, { perm, subscribed, standalone });
  await page.route('**/*', route => {
    const r = route.request(), u = r.url();
    if (u.includes('wcs.naver') || u.includes('tosspayments') || u.includes('jsdelivr') || u.includes('ntfy.sh')) return route.fulfill({ status: 200, body: '' });
    if (u.includes('/rpc/push_')) {
      const fn = u.split('/rpc/')[1]; log.rpc.push(fn);
      const body = fn === 'push_public_key' ? (ready ? '"BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM"' : 'null') : JSON.stringify({ ok: true, at: new Date().toISOString() });
      return route.fulfill({ status: 200, contentType: 'application/json', body });
    }
    if (r.method() === 'GET' || r.method() === 'HEAD') return route.continue();
    log.writes.push(r.method() + ' ' + u);
    return route.fulfill({ status: 204, body: '' });
  });
  await page.goto(BASE);
  await page.waitForTimeout(2000);
  return { ctx, page, log };
}
async function done(page) { await page.evaluate(o => showDone(eval(o)), ORDER); await page.waitForTimeout(400); }
const vis = (page, sel) => page.locator(sel).isVisible().catch(() => false);

(async () => {
  const browser = await chromium.launch();
  let o;

  o = await open(browser, { ua: UA.galaxy, ready: false });
  await done(o.page); ok(!(await vis(o.page, '#pushCard')), '서버 준비 전: 안내 없음'); await o.ctx.close();

  // 갤럭시: 안내 → '알림 받기' → 동의 화면(바로 신청 X) → 동의 → 신청 → 안내 사라짐
  o = await open(browser, { ua: UA.galaxy });
  await done(o.page);
  ok(await vis(o.page, '#pushCard'), '갤럭시 주문 완료: ‘🔔 특가 알림 받아 보실래요?’ 안내');
  ok(await o.page.evaluate(() => document.getElementById('pushCard').nextElementSibling === document.getElementById('doneOk')), '‘확인’ 버튼 바로 위');
  ok((await o.page.locator('#pushCard').innerText()).includes('아침 8시~밤 9시'), '보내는 시간 안내');
  await o.page.screenshot({ path: 'done_push_card.png', fullPage: true });
  await o.page.click('#pushCardGo');
  ok(await vis(o.page, '#pushAgreeCk') && !o.log.rpc.includes('push_subscribe'), '‘알림 받기’ → 동의 화면만 열림 (동의 전에는 신청 안 됨)', o.log.rpc);
  await o.page.check('#pushAgreeCk'); await o.page.click('#pushAgreeBtn'); await o.page.waitForTimeout(700);
  ok(o.log.rpc.includes('push_subscribe') && !(await vis(o.page, '#pushCard')), '동의하고 신청하면 안내가 사라짐');
  await o.page.click('.pbtn[data-pclose]');
  await done(o.page); ok(!(await vis(o.page, '#pushCard')), '신청한 손님에게는 다음 주문 완료 때 안 나옴');
  await o.ctx.close();

  // 괜찮아요 → 2주 기억, 확인 버튼 정상
  o = await open(browser, { ua: UA.galaxy });
  await done(o.page); await o.page.click('#pushCardSkip');
  const until = await o.page.evaluate(() => hooniePush.state().pushSkipUntil - Date.now());
  ok(!(await vis(o.page, '#pushCard')) && until > 13.9 * 86400e3 && until <= 14 * 86400e3, '‘괜찮아요’ → 사라지고 2주 동안 안 물음', until);
  await done(o.page); ok(!(await vis(o.page, '#pushCard')), '2주 안 다음 주문: 안 나옴');
  await o.page.click('#doneOk');
  ok(await o.page.evaluate(() => state.view) === 'shop', '주문 완료 ‘확인’ 버튼 정상');
  ok(!o.log.writes.length, '쓰기 요청 없음', o.log.writes);
  await o.ctx.close();

  o = await open(browser, { ua: UA.galaxy, subscribed: true });
  await done(o.page); ok(!(await vis(o.page, '#pushCard')), '이미 신청한 기기: 안 나옴'); await o.ctx.close();
  o = await open(browser, { ua: UA.galaxy, perm: 'denied' });
  await done(o.page); ok(!(await vis(o.page, '#pushCard')), '알림을 막아 둔 기기: 안 나옴 (괜히 귀찮게 안 함)'); await o.ctx.close();
  o = await open(browser, { ua: UA.kakao });
  await done(o.page); ok(!(await vis(o.page, '#pushCard')), '카카오톡 안: 안 나옴 (알림 못 받음)'); await o.ctx.close();
  o = await open(browser, { ua: UA.iphone });
  await done(o.page); ok(!(await vis(o.page, '#pushCard')) && await vis(o.page, '#a2hsCard'), '아이폰 Safari: 이 안내 대신 ‘홈 화면에 추가’ 안내'); await o.ctx.close();
  o = await open(browser, { ua: UA.iphone, standalone: true });
  await done(o.page); ok(await vis(o.page, '#pushCard') && !(await vis(o.page, '#a2hsCard')), '아이폰 홈 화면 앱: ‘🔔 특가 알림’ 안내'); await o.ctx.close();
  o = await open(browser, { ua: UA.pc, mobile: false });
  await done(o.page); ok(await vis(o.page, '#pushCard'), 'PC Chrome: 안내 나옴'); await o.ctx.close();

  await browser.close();
  console.log(fails ? `\n${fails}개 실패` : '\n주문 완료 화면 알림 안내 시험 모두 통과');
  process.exit(fails ? 1 : 0);
})();
