// 실행: 저장소 폴더에서 python3 -m http.server 8765 --bind 127.0.0.1 을 띄운 뒤 node db/push/test/push_shop_test.js
// 손님 화면 '🔔 특가 알림' 시험. Supabase 쓰기 요청과 푸시 서비스는 모두 가짜. 운영 DB·사장님 폰에 아무것도 안 감.
const { chromium, devices } = require('playwright');
const BASE = 'http://127.0.0.1:8765/index.html';
const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  ios15: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0 Mobile/15E148 Safari/604.1',
  kakao: 'Mozilla/5.0 (Linux; Android 14; SM-S918N Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0 Mobile Safari/537.36 KAKAOTALK 10.8.0',
  galaxy: 'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
};
let fails = 0;
const ok = (c, name, extra) => { console.log((c ? '  ✅ ' : '  ❌ ') + name + (c || extra === undefined ? '' : ' — ' + JSON.stringify(extra))); if (!c) fails++; };

async function open(browser, { ua, touch, perm = 'granted', standalone = false, hash = '', viewport = { width: 390, height: 844 } }) {
  const ctx = await browser.newContext({ userAgent: ua, viewport, hasTouch: !!touch, isMobile: !!touch, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const log = { rpc: [], writes: [], ntfy: 0 };
  await page.addInitScript(({ perm, standalone }) => {
    // 가짜 푸시 서비스 (헤드리스 브라우저는 구글·애플 푸시 서버에 못 붙으므로)
    window.__perm = perm;
    if (standalone) { Object.defineProperty(navigator, 'standalone', { get: () => true }); }
    if (/Macintosh/.test(navigator.userAgent)) Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });   // 실제 아이패드 값
    if (window.Notification) {
      Object.defineProperty(Notification, 'permission', { get: () => window.__permNow || 'default' });
      Notification.requestPermission = () => { window.__permAsked = (window.__permAsked || 0) + 1; window.__permNow = window.__perm; return Promise.resolve(window.__perm); };
    }
    if (window.PushManager) {
      let cur = null;
      PushManager.prototype.getSubscription = function () { return Promise.resolve(cur); };
      PushManager.prototype.subscribe = function (opts) {
        window.__subOpts = { userVisibleOnly: opts.userVisibleOnly, keyLen: opts.applicationServerKey && opts.applicationServerKey.length };
        cur = { endpoint: 'https://fcm.googleapis.com/fcm/send/fake-galaxy', toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'B' + 'x'.repeat(86), auth: 'a'.repeat(22) } }; },
                unsubscribe() { cur = null; window.__unsub = 1; return Promise.resolve(true); } };
        return Promise.resolve(cur);
      };
      ServiceWorkerRegistration.prototype.showNotification = function (t, o) { (window.__shown = window.__shown || []).push({ t, b: o && o.body }); return Promise.resolve(); };
    }
  }, { perm, standalone });
  await page.route('**/*', async (route) => {
    const r = route.request(), u = r.url(), m = r.method();
    if (u.includes('ntfy.sh')) { log.ntfy++; return route.fulfill({ status: 200, body: '{}' }); }
    if (u.includes('wcs.naver') || u.includes('tosspayments') || u.includes('jsdelivr')) return route.fulfill({ status: 200, body: '' });
    if (u.includes('/rpc/push_')) {
      const fn = u.split('/rpc/')[1]; log.rpc.push({ fn, body: JSON.parse(r.postData() || '{}') });
      const body = fn === 'push_public_key' ? JSON.stringify('BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM')
                 : JSON.stringify({ ok: true, at: '2026-12-02T01:23:00Z' });
      return route.fulfill({ status: 200, contentType: 'application/json', body });
    }
    if (m === 'GET' || m === 'HEAD') return route.continue();
    log.writes.push(m + ' ' + u);
    return route.fulfill({ status: 204, body: '' });
  });
  await page.goto(BASE + hash);
  await page.waitForFunction(() => document.getElementById('pushBtn'));
  await page.waitForTimeout(1800);   // 서버 준비 확인(1.2초 뒤) 기다림
  return { ctx, page, log };
}
const sheetText = (page) => page.locator('#pushSheet').innerText();

(async () => {
  const browser = await chromium.launch();

  // ── 1. 아이폰 Safari (홈 화면 추가 전) ──
  let { ctx, page, log } = await open(browser, { ua: UA.iphone, touch: true });
  ok(await page.locator('#pushBtn').isVisible(), '아이폰: 위쪽에 🔔 특가 알림 버튼');
  ok(log.rpc.length === 1 && log.rpc[0].fn === 'push_public_key' && !(await page.evaluate(() => navigator.serviceWorker.getRegistration('/').then(r => !!r))),
     '처음 열 때는 준비 확인(읽기) 1번뿐 · 서비스 워커 등록·구독 없음 (기존 화면 그대로)', log.rpc);
  await page.screenshot({ path: 'push_header_iphone.png' });
  await page.click('#pushBtn');
  let t = await sheetText(page);
  ok(t.includes('홈 화면에 추가해드릴까요?') && t.includes('아래쪽 가운데'), '아이폰 Safari: 홈 화면 추가 안내 (자세한 시험은 push_ios_test.js)', t.slice(0, 200));
  await page.screenshot({ path: 'push_ios_guide.png' });
  await page.click('[data-pclose]');
  ok(await page.locator('#pushSheet').isHidden(), '닫기 버튼으로 닫힘');
  await ctx.close();

  // ── 2. 아이패드 · 구형 iOS · 아이폰 Chrome ──
  ({ ctx, page } = await open(browser, { ua: UA.ipad, touch: true }));
  await page.click('#pushBtn'); t = await sheetText(page);
  ok(t.includes('아이패드') && t.includes('위쪽 오른쪽'), '아이패드: 위쪽 오른쪽 공유 버튼 안내', t.slice(0, 120)); await ctx.close();
  ({ ctx, page } = await open(browser, { ua: UA.ios15, touch: true }));
  await page.click('#pushBtn'); t = await sheetText(page);
  ok(t.includes('iOS 16.4 이상') && t.includes('15.7') && t.includes('소프트웨어 업데이트'), 'iOS 15: 업데이트 안내', t.slice(0, 120)); await ctx.close();
  ({ ctx, page } = await open(browser, { ua: UA.iosChrome, touch: true }));
  await page.click('#pushBtn'); t = await sheetText(page);
  ok(t.includes('주소창 오른쪽') && t.includes('홈 화면에 추가') && t.includes('Safari로 열어'), '아이폰 Chrome: 주소창 공유 버튼 + Safari 안내', t.slice(0, 120)); await ctx.close();

  // ── 3. 카카오톡 안에서 연 경우 ──
  ({ ctx, page } = await open(browser, { ua: UA.kakao, touch: true }));
  await page.click('#pushBtn'); t = await sheetText(page);
  const href = await page.locator('#pushSheet a.pbtn').getAttribute('href').catch(() => '');
  ok(t.includes('카카오톡 안에서는') && href.startsWith('kakaotalk://web/openExternal?url='), '카카오톡: 브라우저로 열기 버튼', href); await ctx.close();

  // ── 4. 갤럭시 Chrome: 동의 → 신청 → 해지 ──
  ({ ctx, page, log } = await open(browser, { ua: UA.galaxy, touch: true }));
  await page.click('#pushBtn'); t = await sheetText(page);
  ok(t.includes('광고성 정보 수신 동의') && t.includes('보내는 곳') && t.includes('아침 8시 ~ 밤 9시') && t.includes('해지') && t.includes('동의하지 않아도 주문'),
     '동의 화면: 전송자·내용·시간·해지 방법·선택 동의 안내', t.slice(0, 300));
  ok(await page.locator('#pushAgreeBtn').isDisabled(), '체크 전에는 신청 버튼이 꺼져 있음');
  await page.screenshot({ path: 'push_consent_android.png' });
  await page.check('#pushAgreeCk');
  await page.click('#pushAgreeBtn');
  await page.waitForTimeout(800);
  t = await sheetText(page);
  const sub = log.rpc.find(r => r.fn === 'push_subscribe');
  ok(sub && sub.body.p.consent === true && sub.body.p.platform === 'android' && sub.body.p.endpoint.startsWith('https://fcm.googleapis.com/') && sub.body.p.keys.auth,
     '신청: 동의·기기 종류·구독 정보를 서버로', sub && sub.body);
  ok(await page.evaluate(() => window.__subOpts && window.__subOpts.userVisibleOnly && window.__subOpts.keyLen === 65), 'VAPID 공개키(65바이트)로 구독');
  ok(t.includes('신청 완료') && t.includes('처리 일시') && t.includes('광고성 정보 수신 동의'), '결과 안내: 전송자·처리 내용·일시', t.slice(0, 200));
  const shown = await page.evaluate(() => window.__shown || []);
  ok(shown.length === 1 && shown[0].t.includes('신청 완료') && shown[0].b.includes('동의'), '신청 완료 알림이 휴대폰에 바로 뜸 (동의 결과 통지)', shown);
  ok(await page.evaluate(() => !!navigator.serviceWorker.controller || navigator.serviceWorker.getRegistration('/').then(r => !!r)), '서비스 워커(/sw.js) 등록됨');
  await page.click('.pbtn[data-pclose]');
  ok((await page.locator('#pushBtn').innerText()).includes('알림 켜짐'), '버튼이 ‘알림 켜짐’으로 바뀜');
  await page.click('#pushBtn'); t = await sheetText(page);
  ok(t.includes('받는 중') && t.includes('수신 동의'), '다시 누르면 받는 중 · 동의일 표시');
  await page.click('#pushOffBtn'); await page.waitForTimeout(500);
  t = await sheetText(page);
  const off = log.rpc.find(r => r.fn === 'push_unsubscribe');
  ok(off && off.body.p_endpoint === 'https://fcm.googleapis.com/fcm/send/fake-galaxy' && await page.evaluate(() => window.__unsub === 1) && t.includes('수신 해지'),
     '알림 끄기: 기기 구독 해지 + 서버 해지 + 해지 결과 안내', off);
  await page.click('.pbtn[data-pclose]');
  ok((await page.locator('#pushBtn').innerText()).includes('특가 알림'), '버튼이 다시 ‘특가 알림’으로');
  ok(log.writes.length === 0, '푸시 외 쓰기 요청 없음', log.writes);
  await ctx.close();

  // ── 5. 알림 거부 · 삼성 인터넷 ──
  ({ ctx, page } = await open(browser, { ua: UA.samsung, touch: true, perm: 'denied' }));
  await page.click('#pushBtn'); await page.check('#pushAgreeCk'); await page.click('#pushAgreeBtn'); await page.waitForTimeout(500);
  t = await sheetText(page);
  ok(t.includes('알림이 꺼져 있어요') && t.includes('권한'), '삼성 인터넷 · 알림 거부: 다시 켜는 방법 안내', t.slice(0, 120)); await ctx.close();

  // ── 6. 아이폰 홈 화면 앱으로 열면 신청 화면을 한 번 띄움 ──
  ({ ctx, page } = await open(browser, { ua: UA.iphone, touch: true, standalone: true }));
  await page.waitForTimeout(600);
  t = await page.locator('#pushSheet').isVisible() ? await sheetText(page) : '';
  ok(t.includes('광고성 정보 수신 동의'), '아이폰 홈 화면 앱 첫 실행: 동의 화면 자동 안내(한 번만)'); await ctx.close();

  // ── 7. 알림 눌러 들어온 주소로 이동 ──
  ({ ctx, page } = await open(browser, { ua: UA.galaxy, touch: true, hash: '#cat-fruit' }));
  ok(await page.evaluate(() => state.filter) === 'fruit', '#cat-fruit 주소 → 과일 목록으로'); await ctx.close();

  // ── 8. 좁은 화면(320px) 머리 줄 ──
  ({ ctx, page } = await open(browser, { ua: UA.galaxy, touch: true, viewport: { width: 320, height: 640 } }));
  const fit = await page.evaluate(() => { const r = document.querySelector('.hd-row'); return r.scrollWidth <= r.clientWidth + 1; });
  ok(fit, '320px 화면에서도 머리 줄이 넘치지 않음');
  await page.screenshot({ path: 'push_header_320.png' }); await ctx.close();

  await browser.close();
  console.log(fails ? `\n${fails}개 실패` : '\n손님 화면 알림 시험 모두 통과');
  process.exit(fails ? 1 : 0);
})();
