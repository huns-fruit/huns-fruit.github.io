// 실행: 저장소 폴더에서 python3 -m http.server 8765 --bind 127.0.0.1 을 띄운 뒤 node db/push/test/push_admin_test.js
// 사장님 화면 '푸시 알림 관리' 시험 — 가짜 로그인 + Supabase·발송 함수 요청 전부 가짜. 운영 DB 에 연결하지 않는다.
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:8765/admin.html';
function jwt(email) { const b = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  return b({ alg: 'none' }) + '.' + b({ email, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 }) + '.x'; }
const now = Date.now(), iso = ms => new Date(ms).toISOString();
const STATS = { total: 128, ios: 41, android: 80, desktop: 5, other: 2, test: 1, opt_out_30d: 3, reconfirm_due: 0, night_now: false };
const SENDS = [
  { id: 3, kind: 'ad', target: 'all', title: '(광고) 귤 특가', body: '귤 5kg 13,800원', url: '/#deals', status: 'scheduled', scheduled_at: iso(now + 86400e3), created_at: iso(now), created_by: 'hhh3350@naver.com', total: 0, success: 0, fail: 0, clicks: 0 },
  { id: 2, kind: 'ad', target: 'all', title: '(광고) 딸기 9,900원', body: '오늘만', url: '/#deals', status: 'done', started_at: iso(now - 3600e3), created_at: iso(now - 3600e3), created_by: 'hhh3350@naver.com', total: 120, success: 115, fail: 5, clicks: 23 },
  { id: 1, kind: 'info', target: 'test', title: '시험', body: '테스트', url: '/', status: 'queued', created_at: iso(now - 7200e3), created_by: 'hhh3350@naver.com', total: 0, success: 0, fail: 0, clicks: 0 },
];
let fails = 0;
const ok = (c, n, x) => { console.log((c ? '  ✅ ' : '  ❌ ') + n + (c || x === undefined ? '' : ' — ' + JSON.stringify(x))); if (!c) fails++; };

async function run(email, opts = {}) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const calls = { rpc: [], fn: [], other: [], gets: [] };
  let dupOnce = !!opts.dup;
  await page.addInitScript(([tok, email]) => {
    localStorage.setItem('hoonie_retail_admin_auth_v1', JSON.stringify({ access_token: tok, refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, email }));
  }, [jwt(email), email]);
  await page.route('**/*', async route => {
    const r = route.request(), u = r.url(), m = r.method();
    const json = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) });
    if (u.includes('/functions/v1/push-send')) {
      if (m === 'OPTIONS') return route.fulfill({ status: 200, body: 'ok' });
      calls.fn.push({ body: JSON.parse(r.postData() || '{}'), auth: r.headers()['authorization'] }); return json({ ok: true, id: 9, targets: 128 });
    }
    if (!u.includes('supabase.co')) return u.startsWith('http://127.0.0.1') ? route.continue() : route.fulfill({ status: 200, body: '' });
    if (u.includes('/rpc/')) {
      const fn = u.split('/rpc/')[1], body = JSON.parse(r.postData() || '{}'); calls.rpc.push({ fn, body });
      if (fn === 'push_stats') return json(STATS);
      if (fn === 'push_create_send') {
        if (dupOnce && !body.p_force) { dupOnce = false; return json({ ok: false, code: 'duplicate', msg: '30분 안에 같은 알림을 이미 보냈거나 예약했어요' }); }
        if (opts.night && body.p_target === 'all' && !body.p_scheduled_at) return json({ ok: false, code: 'night', msg: '밤 9시~아침 8시에는 광고 알림을 보낼 수 없어요' });
        return json({ ok: true, id: 9, title: '(광고) ' + body.p_title });
      }
      return json({ ok: true });
    }
    if (m !== 'GET') { calls.other.push(m + ' ' + u); return route.fulfill({ status: 204, body: '' }); }
    calls.gets.push(decodeURIComponent(u));
    if (u.includes('push_sends')) return json(SENDS);
    if (u.includes('app_state')) return json([{ value: { items: {}, updatedAt: 1 } }]);
    return json([]);
  });
  const dialogs = [];
  page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  await page.goto(BASE);
  await page.waitForTimeout(1200);
  return { browser, page, calls, dialogs };
}
async function fill(page, title, body) {
  await page.fill('#pfTitle', title); await page.fill('#pfBody', body);
}
(async () => {
  // ── 사장님 ──
  let { browser, page, calls, dialogs } = await run('hhh3350@naver.com');
  ok(!(await page.locator('#pushTabBtn').isHidden()), '사장님: 📣 푸시 탭 보임');
  await page.click('#pushTabBtn'); await page.waitForTimeout(600);
  await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: 'push_admin_top.png' });
  const tabsFit = await page.evaluate(() => { const t = document.getElementById('tabs'); t.scrollLeft = 0; const f = t.children[0].getBoundingClientRect(); return f.left >= t.getBoundingClientRect().left - 1 && getComputedStyle(t).overflowX === 'auto'; });
  ok(tabsFit, '좁은 화면: 탭 6개를 옆으로 밀어 볼 수 있고 첫 탭이 잘리지 않음');
  ok(await page.evaluate(() => document.getElementById('tabPush').getBoundingClientRect().top < 400), '푸시 탭 내용이 탭 바로 아래에 보임');
  const sums = (await page.locator('#pushSums').innerText()).replace(/\s+/g, ' ');
  ok(sums.includes('128 전체 구독자') && sums.includes('41 아이폰') && sums.includes('80 안드로이드') && sums.includes('7 PC·기타'), '구독자 수 · 아이폰·안드로이드 통계', sums);
  const hist = await page.locator('#pushHistory').innerText();
  ok(hist.includes('예약됨') && hist.includes('보냄 120') && hist.includes('성공 115') && hist.includes('실패 5') && hist.includes('클릭 23') && hist.includes('(20%)') && hist.includes('최근 30일 해지 3명'),
     '발송 내역: 예약·성공·실패·클릭·클릭률', hist.slice(0, 300));
  await fill(page, '오늘 딸기 9,900원 특가!', '원형 딸기 500g · 포장 한정');
  ok((await page.locator('#pvTitle').innerText()) === '(광고) 오늘 딸기 9,900원 특가!', '미리보기: 광고 표기 (광고) 자동');
  await page.selectOption('#pfKind', 'info');
  ok((await page.locator('#pvTitle').innerText()) === '오늘 딸기 9,900원 특가!', '안내 종류는 (광고) 없음');
  await page.selectOption('#pfKind', 'ad');
  await page.selectOption('#pfLink', '/#deals');
  await page.screenshot({ path: 'push_admin_compose.png', fullPage: true });

  // 테스트 발송: 확인 팝업 → 만들기 → 발송 함수(사장님 토큰)
  await page.click('#pfTest');
  let modal = await page.locator('#pushConfirm').innerText();
  ok(modal.includes('테스트로 보낼까요') && modal.includes('내 테스트 기기 1대') && modal.includes('/#deals'), '테스트 발송 전 확인 팝업 (받는 사람·주소)', modal.slice(0, 150));
  await page.click('#pcYes'); await page.waitForTimeout(500);
  let c = calls.rpc.filter(x => x.fn === 'push_create_send').pop();
  ok(c && c.body.p_target === 'test' && c.body.p_kind === 'ad' && c.body.p_url === '/#deals' && c.body.p_title === '오늘 딸기 9,900원 특가!', '테스트: 발송 만들기 요청', c && c.body);
  ok(calls.fn.length === 1 && calls.fn[0].body.send_id === 9 && /^Bearer .+\..+\./.test(calls.fn[0].auth), '테스트: 발송 함수를 사장님 로그인 토큰으로 호출', calls.fn[0]);

  // 전체 발송: 확인 팝업 '그만두기' → 아무것도 안 감
  const before = calls.rpc.length;
  await page.click('#pfAll');
  modal = await page.locator('#pushConfirm').innerText();
  ok(modal.includes('정말 보낼까요') && modal.includes('구독자 128명') && modal.includes('되돌릴 수 없어요'), '전체 발송 최종 확인 팝업', modal.slice(0, 150));
  await page.screenshot({ path: 'push_admin_confirm.png' });
  await page.click('#pcNo');
  ok(calls.rpc.length === before && await page.locator('#pushConfirm').isHidden(), '‘그만두기’를 누르면 아무것도 보내지 않음');

  // 예약: 시간 없으면 안내, 시간 넣으면 예약 요청(함수는 안 부름)
  await page.click('#pfSchedule');
  ok(await page.locator('#pushConfirm').isHidden(), '예약 시간 없으면 팝업 없이 안내');
  const t = new Date(Date.now() + 2 * 86400e3); t.setHours(10, 0, 0, 0);
  const local = new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  await page.fill('#pfWhen', local);
  await page.click('#pfSchedule');
  ok((await page.locator('#pushConfirm').innerText()).includes('예약할까요'), '예약 확인 팝업');
  const fnBefore = calls.fn.length;
  await page.click('#pcYes'); await page.waitForTimeout(400);
  c = calls.rpc.filter(x => x.fn === 'push_create_send').pop();
  ok(c.body.p_scheduled_at && new Date(c.body.p_scheduled_at).getTime() === t.getTime() && calls.fn.length === fnBefore, '예약: 시간과 함께 만들고 지금 보내지는 않음', c.body);

  // 내역의 '예약 취소' · '지금 보내기'
  await page.click('[data-pushcancel="3"]'); await page.waitForTimeout(300);
  ok(calls.rpc.some(x => x.fn === 'push_cancel_send' && x.body.p_id === 3), '예약 취소');
  await page.click('[data-pushgo="1"]'); await page.waitForTimeout(300);
  ok(calls.fn.some(x => x.body.send_id === 1), '보내다 멈춘 알림 ‘지금 보내기’로 다시');
  ok(calls.other.length === 0, '예상 밖 쓰기 없음', calls.other);
  await browser.close();

  // ── 중복 발송 확인 ──
  ({ browser, page, calls, dialogs } = await run('hhh3350@naver.com', { dup: true }));
  await page.click('#pushTabBtn'); await page.waitForTimeout(500);
  await fill(page, '딸기', '같은 내용'); await page.click('#pfAll'); await page.click('#pcYes'); await page.waitForTimeout(600);
  const creates = calls.rpc.filter(x => x.fn === 'push_create_send');
  ok(dialogs.some(d => d.includes('30분 안에 같은 알림')) && creates.length === 2 && creates[1].body.p_force === true && calls.fn.length === 1,
     '30분 안 같은 알림: 한 번 더 확인 후에만 다시 보냄', creates.map(x => x.body.p_force));
  await browser.close();

  // ── 야간 ──
  ({ browser, page, calls, dialogs } = await run('hhh3350@naver.com', { night: true }));
  await page.click('#pushTabBtn'); await page.waitForTimeout(500);
  await fill(page, '딸기', '밤'); await page.click('#pfAll'); await page.click('#pcYes'); await page.waitForTimeout(600);
  ok(dialogs.some(d => d.includes('밤 9시~아침 8시')) && calls.fn.length === 0, '야간 광고 거절 안내 · 발송 안 함', dialogs);
  await browser.close();

  // ── 직원 ──
  ({ browser, page, calls } = await run('daon1531@naver.com'));
  ok(await page.locator('#pushTabBtn').isHidden(), '직원: 푸시 탭 안 보임');
  await page.evaluate(() => setTab('push'));
  ok(await page.evaluate(() => state.tab) === 'orders' && !calls.rpc.some(x => x.fn.startsWith('push_')), '직원은 푸시 탭으로 못 들어가고 푸시 정보 요청도 없음');
  await browser.close();

  console.log(fails ? `\n${fails}개 실패` : '\n사장님 푸시 탭 시험 모두 통과');
  process.exit(fails ? 1 : 0);
})();
