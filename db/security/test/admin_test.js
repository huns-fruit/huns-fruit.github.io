// 실행: 저장소 폴더에서 python3 -m http.server 8765 --bind 127.0.0.1 을 띄운 뒤 node db/security/test/<이 파일>
// 사장님 화면 '주문 보안 로그' 시험 — 가짜 로그인 + Supabase 요청 전부 가짜 응답. 운영 DB 에 연결하지 않는다.
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:8765/admin.html';
function jwt(email){ const b = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  return b({alg:'none'}) + '.' + b({ email, role: 'authenticated', exp: Math.floor(Date.now()/1000) + 3600 }) + '.x'; }
const now = Date.now(), iso = ms => new Date(ms).toISOString();
const LOGS = [
  { id: 6, at: iso(now - 60e3), kind: 'order', result: 'blocked', suspect: false, flags: [], reason: '30초 이내 연속 주문', order_no: 'HN20261201-222222', name: '김차단', phone: '01011112222', ip: '198.51.100.7', ua: 'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 KAKAOTALK 10.4.5', amount: 15000 },
  { id: 5, at: iso(now - 120e3), kind: 'order', result: 'ok', suspect: true, flags: ['ip_many', 'price_low:daepa'], reason: '접수 (확인 필요)', order_no: 'HN20261201-111111', name: '이의심', phone: '01033334444', ip: '198.51.100.7', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1', amount: 3000 },
  { id: 4, at: iso(now - 180e3), kind: 'order', result: 'fail', suspect: false, flags: [], reason: '금액 오류', name: '', phone: '', ip: '192.0.2.9', ua: 'curl/8.5.0', amount: null },
  { id: 3, at: iso(now - 240e3), kind: 'admin', result: 'done', reason: '주문 취소 (입금 미확인)', action: '주문 취소 (입금 미확인)', actor: 'hhh3350@naver.com', order_no: 'HN20261201-000001', name: '박손님', phone: '01055556666', ip: '203.0.113.5', ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36' },
  { id: 2, at: iso(now - 300e3), kind: 'order', result: 'ok', suspect: false, flags: [], reason: '접수', order_no: 'HN20261201-000001', name: '박손님', phone: '01055556666', ip: '203.0.113.20', ua: 'Mozilla/5.0 (iPhone) NAVER(inapp; search; 2000; 12.0)', amount: 32000 },
];
const SETTINGS = [{ id: 1, enabled: true, phone_gap_sec: 30, phone_max: 3, phone_window_min: 10, ip_max: 5, ip_window_min: 10, ip_mode: 'log', dup_window_min: 10, price_mode: 'flag', log_retention_days: 30, updated_at: iso(now), updated_by: null }];
const ORDER = { no: 'HN20261201-111111', at: now - 120e3, time: '10:00', mode: 'pickup', zone: 'pickup', name: '이의심', phone: '010-3333-4444', items: [{ pid: 'daepa', qty: 1, name: '대파', price: 3000, sum: 3000 }], sub: 3000, total: 3000, pay: '무통장입금', status: 'received', secFlags: ['ip_many', 'price_low:daepa'] };

async function run(email){
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const calls = { rpc: [], gets: [], other: [] };
  await page.addInitScript(([tok, email]) => {
    localStorage.setItem('hoonie_retail_admin_auth_v1', JSON.stringify({ access_token: tok, refresh_token: 'r', expires_at: Math.floor(Date.now()/1000) + 3600, email }));
  }, [jwt(email), email]);
  await page.route('**/*', async route => {
    const r = route.request(), u = r.url(), m = r.method();
    if (!u.includes('supabase.co')) {
      if (u.startsWith('http://127.0.0.1')) return route.continue();
      return route.fulfill({ status: 200, body: '' });
    }
    const json = b => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
    if (u.includes('/rpc/')) { calls.rpc.push({ fn: u.split('/rpc/')[1], body: JSON.parse(r.postData() || '{}') }); return json(u.includes('sec_admin_set_settings') ? SETTINGS[0] : null); }
    if (m !== 'GET') { calls.other.push(m + ' ' + u); return route.fulfill({ status: 204, body: '' }); }
    calls.gets.push(decodeURIComponent(u));
    if (u.includes('order_security_log')) return json(LOGS);
    if (u.includes('sec_settings')) return json(SETTINGS);
    if (u.includes('sec_blocked_phones')) return json([{ phone: '01099998888', reason: '허위 주문', label: '최*짓', created_at: iso(now - 86400e3) }]);
    if (u.includes('sec_blocked_ips')) return json([]);
    if (u.includes('retail_orders') && u.includes('data')) return json([{ id: ORDER.no, status: 'received', data: ORDER }]);
    if (u.includes('retail_orders')) return json([{ id: ORDER.no, status: 'received', updated_at: iso(now) }]);
    if (u.includes('app_state')) return json([{ value: { items: {}, updatedAt: 1 } }]);
    return json([]);
  });
  page.on('dialog', d => d.type() === 'prompt' ? d.accept('허위 주문 반복') : d.accept());
  await page.goto(BASE);
  await page.waitForTimeout(1500);
  return { browser, page, calls };
}
(async () => {
  const errs = [];
  // ── 사장님 계정
  let { browser, page, calls } = await run('hhh3350@naver.com');
  if (await page.locator('#secTabBtn').isHidden()) errs.push('사장님인데 보안 탭이 숨겨짐');
  const flag = await page.locator('.orow.secflag').first().textContent().catch(() => '');
  if (!flag.includes('확인 필요') || !flag.includes('같은 IP')) errs.push('주문 카드 확인 필요 표시 없음: ' + flag);
  await page.click('#secTabBtn');
  await page.waitForTimeout(800);
  if (!(await page.evaluate(() => document.getElementById('tabSecurity').getBoundingClientRect().top < 400))) errs.push('보안 탭 내용이 화면 아래로 밀려남');
  const rows = await page.locator('.secrow').count();
  if (rows !== 5) errs.push('기록 줄 수 ' + rows);
  const txt = await page.locator('#secList').innerText();
  for (const w of ['Android (SM-S918N) · 카카오톡', 'iPhone · Safari', '프로그램 (브라우저 아님)', '네이버 앱', '조작 계정 hhh3350@naver.com', '가격이 사장님 가격보다 많이 쌈', '30초 이내 연속 주문'])
    if (!txt.includes(w)) errs.push('목록에 없음: ' + w);
  if (!/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(txt)) errs.push('초 단위 시각 없음');
  const sums = await page.locator('#secSums').innerText();
  if (!/1\s*정상 접수/.test(sums.replace(/\n/g, ' ')) && !sums.includes('2')) errs.push('요약 이상: ' + sums);
  await page.screenshot({ path: 'admin_security.png', fullPage: false });
  await page.click('#secFilters [data-sf="blocked"]');
  if (await page.locator('.secrow').count() !== 1) errs.push('차단 필터 이상');
  await page.click('#secFilters [data-sf="suspect"]');
  if (await page.locator('.secrow').count() !== 1) errs.push('의심 필터 이상');
  await page.click('#secFilters [data-sf="admin"]');
  if (await page.locator('.secrow').count() !== 1) errs.push('관리자 조작 필터 이상');
  await page.click('#secFilters [data-sf="all"]');
  await page.locator('[data-secblock="phone"]').first().click();
  await page.waitForTimeout(400);
  const blk = calls.rpc.find(c => c.fn === 'sec_admin_block');
  if (!blk || blk.body.p_value !== '01011112222' || blk.body.p_reason !== '허위 주문 반복') errs.push('번호 차단 호출 이상: ' + JSON.stringify(blk));
  // 검색: 전화번호
  await page.fill('#sqPhone', '010-3333-4444'); await page.click('#secQuery button[type=submit]'); await page.waitForTimeout(300);
  if (!calls.gets.some(g => g.includes('order_security_log') && g.includes('phone=like.*01033334444*'))) errs.push('전화번호 검색 조건이 안 붙음');
  // 설정 저장
  await page.click('#secSettings summary'); await page.fill('#ssPMax', '4'); await page.click('#ssSave'); await page.waitForTimeout(300);
  const set = calls.rpc.find(c => c.fn === 'sec_admin_set_settings');
  if (!set || set.body.p.phone_max !== 4 || set.body.p.ip_mode !== 'log') errs.push('설정 저장 호출 이상: ' + JSON.stringify(set));
  await page.click('#secBlocks summary');
  if (!(await page.locator('#secBlockBody').innerText()).includes('01099998888')) errs.push('차단 명단 표시 없음');
  await page.locator('#tabSecurity').screenshot({ path: 'admin_security_full.png' });
  if (calls.other.length) errs.push('예상 밖 쓰기: ' + calls.other.join(','));
  await browser.close();
  // ── 직원 계정
  ({ browser, page, calls } = await run('daon1531@naver.com'));
  if (!(await page.locator('#secTabBtn').isHidden())) errs.push('직원에게 보안 탭이 보임');
  await page.evaluate(() => setTab('security'));
  if (await page.evaluate(() => state.tab) !== 'orders') errs.push('직원이 보안 탭으로 들어감');
  if (calls.gets.some(g => g.includes('order_security_log'))) errs.push('직원 화면이 보안 기록을 요청함');
  if (await page.locator('.orow.secflag').count()) errs.push('직원에게 확인 필요 표시가 보임');
  await browser.close();
  console.log(errs.length ? '❌ ' + errs.join('\n❌ ') : '✅ 사장님 보안 탭 시험 모두 통과 (사장님 11개 항목 · 직원 4개 항목)');
  process.exit(errs.length ? 1 : 0);
})();
