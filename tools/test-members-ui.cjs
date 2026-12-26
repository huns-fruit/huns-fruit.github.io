// 회원 화면 시험. 내 컴퓨터의 파일을 열고, 서버로 가는 쓰기 요청은 모두 가짜로 답한다 (운영에는 상품 읽기만 한다).
// PW=<playwright 폴더> SHOTS=<그림 폴더> node tools/test-members-ui.cjs
const assert = require("node:assert/strict"), fs = require("fs"), path = require("path"), http = require("http");
const { chromium } = require(process.env.PW);
const root = path.resolve(__dirname, ".."), shots = process.env.SHOTS;
const type = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };
const server = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(new URL(q.url, "http://x").pathname)); if (f.endsWith(path.sep)) f += "index.html";
  if (!f.startsWith(root) || !fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { "content-type": type[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(s); });
let n = 0; const ok = (t) => { n++; console.log("ok " + t); };
(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port, browser = await chromium.launch({ channel: "chrome" });
  async function open(cfg, opt = {}) {
    const ctx = await browser.newContext({ viewport: { width: opt.width || 360, height: 760 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage(); page.setDefaultTimeout(8000); const log = { rpc: [], errors: [] };
    page.on("pageerror", (e) => log.errors.push(e.message));
    page.on("dialog", (d) => { log.dialog = d.message(); d.accept(); });
    await page.route(/supabase\.co/, async (route) => {
      const q = route.request(), u = new URL(q.url()), name = u.pathname.split("/").pop();
      if (q.method() === "GET") return route.continue();
      if (q.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
      const body = q.postDataJSON() || {}; log.rpc.push([name, body]);
      let r = cfg[name]; if (typeof r === "function") r = r(body);
      if (r === undefined) r = { push_public_key: "BKx" + "a".repeat(84), purchase_wait_status: { enabled: false }, business_is_enabled: false }[name] ?? null;
      return route.fulfill({ status: r === 404 ? 404 : 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(r === 404 ? {} : r) });
    });
    await page.route(/naver|tosspayments/, (r) => r.abort());
    if (opt.token) await page.addInitScript((t) => localStorage.setItem("hoonie_member_v1", t), opt.token);
    await page.goto(base + "/index.html"); await page.waitForTimeout(opt.wait || 1800);
    return { ctx, page, log };
  }
  const shot = async (p, f, full) => shots && p.screenshot({ path: path.join(shots, f + ".png"), fullPage: !!full });

  /* 1. 서버에 회원 기능이 없을 때 */
  let t = await open({ member_shop: 404 });
  assert.equal(await t.page.locator("#memBtn").isVisible(), false); assert.equal(await t.page.locator("#pushBtn").isVisible(), true);
  assert.equal(await t.page.locator(".mem-price").count(), 0); assert.deepEqual(t.log.errors, []);
  await shot(t.page, "0-알림만"); ok("서버 준비 전에는 회원 표시 없음, 특가 알림 버튼은 다시 보임");
  const pick = await t.page.evaluate(() => PRODUCTS.filter((p) => !p.opts && !isSold(p) && productAvailable(p) && regularPriceOf(p, 0) >= 5000 && !isPickupOnly(p, 0) && pickupDealOf(p, 0) === null && !isEggProduct(p) && document.querySelector('.crate[data-id="' + p.id + '"]')).slice(0, 3).map((p) => ({ id: p.id, price: regularPriceOf(p, 0) })));
  assert.ok(pick.length === 3); await t.ctx.close();
  const prices = Object.fromEntries(pick.map((p) => [p.id, p.price - 500])), P = pick[0];
  const me = { ok: true, name: "홍길동", phone: "01000001234", ad: false, last: { addr: "단구동 시험아파트 1동", zone: "city" }, orders: [{ no: "HN20261220-100001", at: "2026-12-20T03:00:00Z", status: "done", mode: "delivery", total: 30000, items: [{ pid: P.id, oi: 0, qty: 2, name: "지난 상품" }] }] };
  let loggedIn = true;
  const cfg = { member_shop: { enabled: true, prices }, member_me: () => loggedIn ? me : { ok: false, code: "member_login" }, "member-sms": { ok: true }, member_verify: (b) => b.p_code === "123456" ? { ok: true, join: "a".repeat(64) } : { ok: false, msg: "인증번호가 달라요. 다시 확인해 주세요." },
    member_join: { ok: true, token: "b".repeat(64) }, member_update: { ok: true }, member_logout: null, place_member_order: (b) => ({ ok: true, code: "ok", no: b.p_order.no, notified: true }), member_card_prepare: (b) => ({ ready: true, no: b.p_order.no }) };

  const part = process.env.PART;
  if (part !== "2") {
  /* 2. 비회원 → 가입 */
  for (const width of [320, 360, 768]) { t = await open(cfg, { width }); assert.ok(await t.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width + " 넘침"); if (width !== 360) { if (width === 320) await shot(t.page, "1-첫화면-320"); await t.ctx.close(); } else break; }
  { const w = await open(cfg, { width: 768 }); assert.ok(await w.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await w.ctx.close(); }
  let p = t.page;
  assert.equal(await p.locator("#memBtn").isVisible(), true); assert.equal(await p.locator("#pushBtn").isVisible(), true);
  await shot(p, "1-첫화면");
  assert.equal(await p.evaluate((x) => priceOf(byId(x.id), 0) === x.price, P), true); ok("비회원은 일반 가격으로 계산, 회원 가격은 안내로만");
  await p.locator('.crate[data-id="' + P.id + '"]').first().scrollIntoViewIfNeeded(); await shot(p, "2-상품칸");
  await p.evaluate((x) => { state.cart = [{ pid: x.id, oi: 0, qty: 8 }]; state.mode = "delivery"; state.zone = "city"; save(); renderAll(); openCart(); }, P);
  assert.match(await p.locator(".mem-save").innerText(), /4,000원 더 싸요/); await p.locator(".mem-save").scrollIntoViewIfNeeded(); await p.evaluate(() => document.querySelector(".mem-save").scrollIntoView({ block: "center" })); await shot(p, "3-장바구니"); ok("장바구니에 회원이면 얼마 싼지 표시");
  await p.locator(".mem-save").click(); await p.fill("#memPhone", "010-0000-1234"); await shot(p, "4-번호입력"); await p.click("#memPhoneForm .cta");
  await p.waitForSelector("#memCode"); assert.equal(await p.locator("#memResend").isDisabled(), true); await shot(p, "5-인증번호");
  await p.fill("#memCode", "000000"); await p.click("#memCodeForm .cta"); await p.waitForFunction(() => /달라요/.test(document.getElementById("memMsg").textContent));
  await p.fill("#memCode", "123456"); await p.click("#memCodeForm .cta"); await p.waitForSelector("#memName");
  assert.deepEqual(await p.$$eval("#memJoinForm input[type=checkbox]", (a) => a.map((x) => x.checked)), [false, false, false]);
  await p.fill("#memName", "홍길동"); await p.click("#memJoinForm .cta"); assert.match(await p.locator("#memMsg").innerText(), /필수/);
  await p.locator(".mem-doc summary").click(); assert.ok(await p.locator(".mem-doc .polbody").isVisible()); await p.locator(".mem-doc summary").click();
  await p.check("#memTerms"); await p.check("#memAge"); await shot(p, "6-가입"); await p.click("#memJoinForm .cta"); await p.waitForSelector("text=가입을 마쳤어요"); await shot(p, "7-완료");
  assert.equal(t.log.rpc.find((x) => x[0] === "member_join")[1].p_ad, false); await p.locator(".member-dialog .cta").click(); ok("번호, 인증번호, 가입까지 진행. 광고 동의는 미리 체크되지 않음");
  assert.equal(await p.evaluate(() => payable()), (P.price - 500) * 8); assert.equal(await p.locator(".mem-save").count(), 0); ok("가입하자마자 장바구니가 회원가로 바뀜");

  /* 3. 회원 주문 (무통장) */
  await p.evaluate(() => { deliveryPaused = () => false; goCheckout(); });
  assert.equal(await p.inputValue("#ckName"), "홍길동"); assert.equal(await p.inputValue("#ckAddr"), "단구동 시험아파트 1동"); ok("이름, 번호, 지난 배달 주소가 저절로 채워짐");
  await p.evaluate(() => { state.mode = "pickup"; renderCheckout(); });
  await p.check("#agreeCk"); await p.click("#payBtn"); await p.waitForFunction(() => state.view === "done", null, { timeout: 15000 });
  const sent = t.log.rpc.filter((x) => /^place_/.test(x[0])); assert.equal(sent.length, 1); assert.equal(sent[0][0], "place_member_order"); assert.equal(sent[0][1].p_token, "b".repeat(64)); assert.equal(sent[0][1].p_order.total, (P.price - 500) * 8);
  assert.equal(sent[0][1].p_order.items[0].price, P.price - 500); assert.ok(!JSON.stringify(await p.evaluate(() => state.orders)).includes("b".repeat(64))); assert.deepEqual(t.log.errors, []); ok("무통장: 회원 주문으로 회원가 전송, 로그인 값은 주문 기록에 안 남음");
  await p.evaluate(() => { showView("shop"); renderAll(); }); await p.click("#memBtn"); await p.waitForSelector("#memAdNow"); await shot(p, "8-내정보");
  await p.check("#memAdNow"); await p.waitForFunction(() => /동의/.test(document.getElementById("memMsg").textContent)); await p.click("[data-again]"); assert.equal(await p.evaluate(() => state.cart[0].qty), 2);
  await p.click("#memBtn"); await p.click("#memOut"); assert.equal(await p.evaluate((x) => priceOf(byId(x.id), 0), P), P.price); assert.equal(await p.evaluate(() => localStorage.getItem("hoonie_member_v1")), null); ok("다시 담기, 광고 문자 켜기, 로그아웃하면 일반 가격");
  await t.ctx.close();
  }
  if (part !== "1") {
  /* 4. 카드 */
  const card = async (extra, token) => { const w = await open({ ...cfg, ...extra }, { token }); await w.page.evaluate((x) => { deliveryPaused = () => false; window.__toss = null; tossPay = async (a, b, o) => { window.__toss = { amount: a, order: o }; };
      state.cart = [{ pid: x.id, oi: 0, qty: 8 }]; state.mode = "pickup"; Object.assign(state.form, { name: "홍길동", phone: "010-0000-1234", addr: "단구동 1", pay: "card", agree: true }); goCheckout(); }, P); return w; };
  t = await card({}, "b".repeat(64)); await t.page.check("#agreeCk"); await t.page.click("#payBtn"); await t.page.waitForFunction(() => window.__toss);
  let toss = await t.page.evaluate(() => window.__toss); assert.equal(toss.amount, (P.price - 500) * 8); assert.equal(toss.order.member, true); assert.ok(t.log.rpc.some((x) => x[0] === "member_card_prepare")); assert.ok(!t.log.rpc.some((x) => x[0] === "retail_card_prepare")); await t.ctx.close(); ok("카드: 회원가 금액으로 결제창 요청");
  t = await card({ retail_card_prepare: (b) => ({ ready: true, no: b.p_order.no }) }); await t.page.check("#agreeCk"); await t.page.click("#payBtn"); await t.page.waitForFunction(() => window.__toss);
  toss = await t.page.evaluate(() => window.__toss); assert.equal(toss.amount, P.price * 8); assert.equal(toss.order.member, undefined); await t.ctx.close(); ok("카드: 비회원은 전과 똑같이 진행");
  t = await card({ member_card_prepare: { ready: false, code: "member_login" } }, "b".repeat(64)); await t.page.check("#agreeCk"); await t.page.click("#payBtn"); await t.page.waitForFunction(() => !Member.on());
  assert.equal(await t.page.evaluate(() => window.__toss), null); assert.equal(await t.page.evaluate(() => payable()), P.price * 8); assert.match(t.log.dialog, /로그인이 끝났어요/); await t.ctx.close(); ok("로그인이 끝났으면 결제하지 않고 바뀐 금액을 다시 보여 줌");
  /* 5. 결제 직전에 회원가가 바뀜 */
  let live = prices; t = await card({ member_shop: () => ({ enabled: true, prices: live }) }, "b".repeat(64)); live = {}; await t.page.check("#agreeCk"); await t.page.click("#payBtn"); await t.page.waitForTimeout(1500);
  assert.equal(await t.page.evaluate(() => window.__toss), null); assert.equal(await t.page.evaluate(() => payable()), P.price * 8); await t.ctx.close(); ok("결제 직전 회원가가 바뀌면 멈추고 새 금액 확인");
  }
  await browser.close(); server.close(); console.log("통과 " + n + "개");
})().catch((e) => { console.error("실패:", e.stack.slice(0, 1200)); process.exit(1); });
