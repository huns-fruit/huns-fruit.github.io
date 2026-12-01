// 실행: 저장소 폴더에서 python3 -m http.server 8765 --bind 127.0.0.1 을 띄운 뒤 node db/push/test/push_ios_test.js
// 아이폰 '홈 화면에 추가해드릴까요?' 안내 시험 (Chromium 으로 아이폰 화면·UA 흉내). 쓰기 요청은 전부 가짜.
// ⚠️ 실제 Safari 버튼 위치는 실제 아이폰으로 꼭 다시 확인한다.
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:8765/index.html';
const UA = {
  ios17: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  ios26: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0 Mobile/15E148 Safari/604.1',
  ios15: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1',
  kakaoIOS: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.8.0',
  galaxy: 'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
};
let fails = 0;
const ok = (c, n, x) => { console.log((c ? '  ✅ ' : '  ❌ ') + n + (c || x === undefined ? '' : ' — ' + JSON.stringify(x))); if (!c) fails++; };
const ORDER = `({no:'HN20261202-123456', at:Date.now(), time:'10:00', mode:'pickup', zone:'pickup', slot:'now', slotLabel:'바로', eta:'', sub:10000, pay:'무통장입금', total:10000,
  name:'시험손님', phone:'010-0000-0000', depositor:'', receiptType:'none', receiptNo:'', receiptLabel:'', addr:STORE.addr, gate:'', memo:'',
  items:[{pid:'x', oi:0, name:'딸기', unit:'1팩', opt:'', qty:1, price:10000, sum:10000}], status:'received', statusAt:Date.now()})`;

async function open(browser, { ua, ready = true, standalone = false, reduced = false, viewport, ipad = false }) {
  const ctx = await browser.newContext({ userAgent: ua, viewport: viewport || (ipad ? { width: 820, height: 1180 } : { width: 393, height: 852 }),
    hasTouch: true, isMobile: !ipad, deviceScaleFactor: 2, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  const log = { key: 0, writes: [] };
  await page.addInitScript(({ standalone }) => {
    if (standalone) Object.defineProperty(navigator, 'standalone', { get: () => true });
    if (/Macintosh/.test(navigator.userAgent)) Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
  }, { standalone });
  await page.route('**/*', route => {
    const r = route.request(), u = r.url();
    if (u.includes('wcs.naver') || u.includes('tosspayments') || u.includes('jsdelivr') || u.includes('ntfy.sh')) return route.fulfill({ status: 200, body: '' });
    if (u.includes('/rpc/push_public_key')) { log.key++; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ready ? 'BKEY' : null) }); }
    if (r.method() === 'GET' || r.method() === 'HEAD') return route.continue();
    log.writes.push(r.method() + ' ' + u);
    return route.fulfill({ status: 204, body: '' });
  });
  await page.goto(BASE);
  await page.waitForTimeout(2000);
  return { ctx, page, log };
}
const vis = (page, sel) => page.locator(sel).isVisible().catch(() => false);
async function done(page) { await page.evaluate(o => showDone(eval(o)), ORDER); await page.waitForTimeout(200); }

(async () => {
  const browser = await chromium.launch();
  let o, t;

  // ── 1. 서버 준비 전: 아무것도 안 보임 (사이트를 먼저 배포해도 안전) ──
  o = await open(browser, { ua: UA.ios17, ready: false });
  ok(!(await vis(o.page, '#pushBtn')), '서버 준비 전: 🔔 버튼 숨김');
  await done(o.page);
  ok(!(await vis(o.page, '#a2hsCard')), '서버 준비 전: 주문 완료 화면 안내도 없음');
  ok(o.log.key === 1 && o.log.writes.length === 0, '첫 화면에서 준비 확인(읽기) 1번뿐, 쓰기 요청 없음', o.log);
  await o.ctx.close();

  // ── 2. 아이폰 Safari(iOS 17): 🔔 → '홈 화면에 추가해드릴까요?' → 화살표(아래 가운데) ──
  o = await open(browser, { ua: UA.ios17 });
  ok(await vis(o.page, '#pushBtn'), '서버 준비 후: 🔔 버튼 보임');
  await o.page.click('#pushBtn');
  t = await o.page.locator('#pushSheet').innerText();
  ok(t.includes('홈 화면에 추가해드릴까요?') && t.includes('아래쪽 가운데') && t.includes('특가 알림') && t.includes('애플 정책'), '안내 창: 문구·3단계·애플 정책 설명', t.slice(0, 160));
  await o.page.screenshot({ path: 'ios_a2hs_sheet.png' });
  await o.page.click('#a2Show');
  ok(await vis(o.page, '#a2hsGuide.a2-bottom') && !(await vis(o.page, '#pushSheet')), '‘방법 보기’: 안내 창 닫고 화살표 안내(아래 가운데)');
  await o.page.waitForTimeout(300);
  let box = await o.page.locator('#a2hsGuide .a2arrow').boundingBox();
  let bub = await o.page.locator('#a2hsGuide .a2bubble').boundingBox();
  const vw = 393, vh = 852;
  ok(box && Math.abs(box.x + box.width / 2 - vw / 2) < 6 && vh - (box.y + box.height) < 50, '화살표가 화면 아래 가운데(Safari 공유 버튼 바로 위)를 가리킴', box);
  ok(bub && bub.y + bub.height < box.y - 20 && bub.x >= 0 && bub.x + bub.width <= vw, '설명 말풍선이 화살표와 안 겹치고 화면 안에 있음', { bub, box });
  t = await o.page.locator('#a2hsGuide').innerText();
  ok(t.includes('공유 버튼') && t.includes('홈 화면에 추가') && t.includes('추가'), '말풍선: ①공유 ②홈 화면에 추가 ③아이콘으로 열기');
  await o.page.screenshot({ path: 'ios_a2hs_arrow.png' });
  const anim = await o.page.evaluate(() => getComputedStyle(document.querySelector('#a2hsGuide .a2arrow')).animationName);
  ok(anim === 'a2down', '화살표가 아래로 톡톡 움직임', anim);
  await o.page.click('#a2hsGuide .a2close');
  ok(!(await vis(o.page, '#a2hsGuide')), '‘알겠어요’로 닫힘 · 화면을 다시 쓸 수 있음');
  await o.page.click('#pushBtn'); await o.page.click('#a2Show');
  await o.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  ok(!(await vis(o.page, '#a2hsGuide')), '공유 창이 열려 화면이 가려지면 안내가 저절로 사라짐');
  ok(o.log.writes.length === 0, '안내 중 쓰기 요청 없음', o.log.writes);
  await o.ctx.close();

  // ── 3. 기기·브라우저별 화살표 위치 ──
  o = await open(browser, { ua: UA.ios26 });
  await o.page.click('#pushBtn'); t = await o.page.locator('#pushSheet').innerText();
  await o.page.click('#a2Show'); await o.page.waitForTimeout(300);
  box = await o.page.locator('#a2hsGuide .a2arrow').boundingBox();
  ok(t.includes('오른쪽 아래 ⋯') && await vis(o.page, '#a2hsGuide.a2-bottomRight') && box.x > vw * 0.75 && vh - (box.y + box.height) < 50, 'iOS 26 Safari: 오른쪽 아래 ⋯ 를 가리킴', box);
  await o.page.screenshot({ path: 'ios26_a2hs_arrow.png' });
  await o.ctx.close();

  o = await open(browser, { ua: UA.ipad, ipad: true });
  await o.page.click('#pushBtn'); t = await o.page.locator('#pushSheet').innerText();
  await o.page.click('#a2Show'); await o.page.waitForTimeout(300);
  box = await o.page.locator('#a2hsGuide .a2arrow').boundingBox();
  ok(t.includes('아이패드') && t.includes('위쪽 오른쪽') && await vis(o.page, '#a2hsGuide.a2-topRight') && box.x > 820 * 0.85 && box.y < 60, '아이패드: 위쪽 오른쪽 공유 버튼을 가리킴', box);
  await o.ctx.close();

  o = await open(browser, { ua: UA.iosChrome });
  await o.page.click('#pushBtn'); t = await o.page.locator('#pushSheet').innerText();
  await o.page.click('#a2Show'); await o.page.waitForTimeout(300);
  ok(t.includes('주소창 오른쪽') && t.includes('Safari로 열어') && await vis(o.page, '#a2hsGuide.a2-topRight'), '아이폰 Chrome: 주소창 오른쪽 공유 + 안 되면 Safari 안내');
  await o.ctx.close();

  o = await open(browser, { ua: UA.ios15 });
  await o.page.click('#pushBtn'); t = await o.page.locator('#pushSheet').innerText();
  ok(t.includes('iOS 16.4 이상') && !(await vis(o.page, '#a2Show')), 'iOS 15: 홈 화면 추가 대신 업데이트 안내');
  await done(o.page); ok(!(await vis(o.page, '#a2hsCard')), 'iOS 15: 주문 완료 화면 안내 없음');
  await o.ctx.close();

  o = await open(browser, { ua: UA.kakaoIOS });
  await o.page.click('#pushBtn'); t = await o.page.locator('#pushSheet').innerText();
  ok(t.includes('카카오톡 안에서는') && t.includes('Safari'), '아이폰 카카오톡: Safari로 열기 안내');
  await done(o.page); ok(!(await vis(o.page, '#a2hsCard')), '카카오톡 안: 주문 완료 화면 안내 없음');
  await o.ctx.close();

  // ── 4. 주문 완료 화면의 안내 ──
  o = await open(browser, { ua: UA.ios17 });
  await done(o.page);
  ok(await vis(o.page, '#a2hsCard'), '아이폰 Safari 주문 완료: ‘홈 화면에 추가해드릴까요?’ 카드');
  const order = await o.page.evaluate(() => { const c = document.getElementById('a2hsCard'), k = document.getElementById('doneOk'); return c.nextElementSibling === k; });
  ok(order, '카드는 ‘확인’ 버튼 바로 위 (주문 정보·입금 안내는 그대로 위에)');
  await o.page.screenshot({ path: 'ios_done_card.png', fullPage: true });
  await o.page.click('#a2CardShow');
  ok(await vis(o.page, '#a2Show'), '카드 ‘방법 보기’ → 안내 창');
  await o.page.click('#a2Skip');
  ok(!(await vis(o.page, '#a2hsCard')) && !(await vis(o.page, '#pushSheet')), '‘괜찮아요’ → 카드·창 닫힘');
  const until = await o.page.evaluate(() => hooniePush.state().a2hsSkipUntil - Date.now());
  ok(until > 13.9 * 86400e3 && until <= 14 * 86400e3, '2주 동안 다시 묻지 않게 기억', until);
  await done(o.page);
  ok(!(await vis(o.page, '#a2hsCard')), '다음 주문 완료 화면에도 안 나옴(2주 안)');
  await o.page.click('#doneOk');
  ok(await o.page.evaluate(() => state.view) === 'shop', '주문 완료 ‘확인’ 버튼 정상 (기존 동작 그대로)');
  await o.page.click('#pushBtn');
  ok((await o.page.locator('#pushSheet').innerText()).includes('홈 화면에 추가해드릴까요?'), '손님이 🔔를 직접 누르면 2주 안이라도 안내');
  await o.ctx.close();

  o = await open(browser, { ua: UA.galaxy });
  await done(o.page); ok(!(await vis(o.page, '#a2hsCard')), '갤럭시: 홈 화면 추가 안내 없음 (만들지 않기로 함)');
  await o.ctx.close();

  o = await open(browser, { ua: UA.ios17, standalone: true });
  await done(o.page); ok(!(await vis(o.page, '#a2hsCard')), '이미 홈 화면 앱으로 연 아이폰: 안내 없음');
  await o.ctx.close();

  // ── 5. 움직임 줄이기 설정 · 작은 아이폰(SE) ──
  o = await open(browser, { ua: UA.ios17, reduced: true });
  await o.page.click('#pushBtn'); await o.page.click('#a2Show');
  const a2 = await o.page.evaluate(() => getComputedStyle(document.querySelector('#a2hsGuide .a2arrow')).animationName);
  ok(a2 === 'none', '‘동작 줄이기’ 켠 아이폰: 화살표 움직임 없음', a2);
  await o.ctx.close();

  o = await open(browser, { ua: UA.ios17, viewport: { width: 375, height: 667 } });
  await o.page.click('#pushBtn');
  const sheetFits = await o.page.evaluate(() => { const c = document.querySelector('#pushSheet .pcard'); return c.scrollHeight <= window.innerHeight * 0.92 + 2 || getComputedStyle(c).overflowY === 'auto'; });
  const btnReach = await o.page.locator('#a2Show').boundingBox();
  await o.page.click('#a2Show'); await o.page.waitForTimeout(300);
  bub = await o.page.locator('#a2hsGuide .a2bubble').boundingBox();
  ok(sheetFits && btnReach && bub.y > 0, '아이폰 SE(작은 화면): 안내 창·말풍선이 화면 안에 들어옴', { btnReach, bub });
  await o.page.screenshot({ path: 'ios_se_arrow.png' });
  await o.ctx.close();

  await browser.close();
  console.log(fails ? `\n${fails}개 실패` : '\n아이폰 홈 화면 추가 안내 시험 모두 통과');
  process.exit(fails ? 1 : 0);
})();
