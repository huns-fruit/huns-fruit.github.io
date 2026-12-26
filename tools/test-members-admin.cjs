// 사장님 화면의 회원·문자 시험. 로그인과 서버 응답은 모두 가짜이고, 운영에는 상품 읽기만 한다.
// PW=<playwright 폴더> SHOTS=<그림 폴더> node tools/test-members-admin.cjs
const assert = require("node:assert/strict"), fs = require("fs"), path = require("path"), http = require("http");
const { chromium } = require(process.env.PW), root = path.resolve(__dirname, ".."), shots = process.env.SHOTS;
const type = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const server = http.createServer((q, s) => { const f = path.join(root, decodeURIComponent(new URL(q.url, "http://x").pathname)); if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { "content-type": type[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(s); });
const jwt = (email) => "x." + Buffer.from(JSON.stringify({ email, sub: "1", exp: 4e9, role: "authenticated" })).toString("base64url") + ".x";
(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch({ channel: "chrome" });
  const home = { enabled: false, optout: "0801234567", testPhone: "01000000000", limit: 50000, month: 4500, closed: false, members: 42, week: 6, ad: 31, adOld: 0, push: 5, codes: 3, prices: {},
    sends: [{ id: 2, target: "all", audience: "all", body: "토요일 저녁 행사", kind: "LMS", unit_price: 45, status: "done", created_at: "2026-12-20T05:00:00Z", planned: 30, total: 30, accepted: 29, failed: 1, unknown: 0 }] };
  async function open(email, sms) {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); page.setDefaultTimeout(8000);
    const log = { rpc: [], errors: [], dialogs: [] };
    page.on("pageerror", (e) => log.errors.push(e.message)); page.on("dialog", (d) => { log.dialogs.push(d.message()); d.accept(); });
    await page.route(/supabase\.co/, (route) => {
      const q = route.request(), u = new URL(q.url()), name = u.pathname.split("/").pop(), h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
      const send = (b) => route.fulfill({ status: 200, contentType: "application/json", headers: h, body: JSON.stringify(b) });
      if (q.method() === "OPTIONS") return route.fulfill({ status: 204, headers: h });
      if (q.method() === "GET") return /app_state/.test(u.pathname) ? route.continue({ headers: { ...q.headers(), authorization: "Bearer " + q.headers().apikey } }) : send([]);
      const b = q.postDataJSON() || {}; log.rpc.push([name, b]);
      if (name === "member_admin_home") return send(home);
      if (name === "member_admin_price") { if (b.p_price === null) delete home.prices[b.p_product]; else home.prices[b.p_product] = b.p_price; return send(null); }
      if (name === "member_admin_settings") { if ("enabled" in b.p) home.enabled = b.p.enabled; return send({ ok: true }); }
      if (name === "member_admin_list") return send([{ id: "u1", name: "홍길동", phone: "010-****-1234", ad: true, since: "2026-12-24T05:00:00Z", orders: 4, spent: 132000, lastOrder: "2026-12-23T01:00:00Z" }]);
      if (name === "sms_admin_quote") return send({ text: "(광고) 훈이네과일야채 033-765-1531\n" + b.p_body + "\nwonjuhunine.com\n무료수신거부 0801234567", bytes: 130, kind: "LMS", people: 26, unit: 45, cost: 1170, month: 4500, limit: 50000 });
      if (name === "sms_admin_create") return send({ ok: true, id: 9, people: 26 });
      if (name === "member-sms") return send(b.action === "status" ? { ok: true, ready: sms, sender: sms ? "0337651531" : "" } : { ok: true, result: { accepted: 26, failed: 0, unknown: 0 } });
      return send(name === "purchase_wait_status" ? { enabled: false } : name === "business_is_enabled" ? false : null);
    });
    await page.addInitScript((s) => localStorage.setItem("hoonie_retail_admin_auth_v1", JSON.stringify(s)), { access_token: jwt(email), refresh_token: "r", expires_at: 4e9, email });
    await page.goto("http://127.0.0.1:" + server.address().port + "/admin.html"); await page.waitForFunction(() => !document.body.classList.contains("locked")); await page.waitForTimeout(900);
    return { page, log };
  }
  const shot = (p, f) => shots && p.screenshot({ path: path.join(shots, f + ".png") });
  let { page: p, log } = await open("daon1531@naver.com", true); assert.equal(await p.locator("#memberTabBtn").isVisible(), false); await p.evaluate(() => setTab("members")); assert.equal(await p.locator("#tabMembers").isVisible(), false); console.log("ok 직원에게는 안 보임"); await p.close();
  ({ page: p, log } = await open("hhh3350@naver.com", false)); await p.click("#memberTabBtn"); await p.waitForFunction(() => /연결되지 않아/.test(document.getElementById("maState").textContent));
  await p.fill("#maBody", "시험"); await p.click("#maSend"); await p.click("#maOn"); await p.waitForTimeout(300); assert.ok(!log.rpc.some((x) => ["sms_admin_create", "member_admin_settings"].includes(x[0]))); console.log("ok 문자 업체 연결 전에는 켜기와 보내기 모두 멈춤"); await p.close();
  ({ page: p, log } = await open("hhh3350@naver.com", true)); await p.click('[data-tab="products"]');
  const target = await p.evaluate(() => { const x = PRODUCTS.find((q) => !q.opts && !isSold(q) && productAvailable(q) && !timedSaleOf(q) && effPrice(q, 0) >= 5000 && pickupPriceOf(q, ov(q.id), 0, effPrice(q, 0)) === null && document.querySelector('[data-member-price="' + q.id + '"]')); return { id: x.id, price: effPrice(x, 0) }; });
  const field = p.locator('[data-member-price="' + target.id + '"]').first();
  await field.fill(String(target.price)); await field.blur(); assert.equal(await field.inputValue(), ""); await field.fill("100"); await field.blur(); assert.equal(await field.inputValue(), ""); assert.ok(!log.rpc.some((x) => x[0] === "member_admin_price"));
  await field.fill(String(target.price - 500)); await field.blur(); await p.waitForTimeout(300); assert.deepEqual(log.rpc.find((x) => x[0] === "member_admin_price")[1], { p_product: target.id, p_price: target.price - 500 }); await field.scrollIntoViewIfNeeded(); await shot(p, "a1-회원가칸"); console.log("ok 회원가 저장, 잘못된 금액은 막음");
  await p.click("#memberTabBtn"); await p.waitForFunction((id) => document.querySelector('#maPick option[value="' + id + '"]'), target.id); await p.fill("#maBody", "오늘 저녁 8시까지"); await p.selectOption("#maPick", target.id);
  assert.match(await p.inputValue("#maBody"), new RegExp("회원가 " + (target.price - 500).toLocaleString("ko-KR") + "원")); await p.waitForFunction(() => /1,170원/.test(document.getElementById("maCost").textContent)); await shot(p, "a2-문자쓰기");
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); console.log("ok 상품을 고르면 이름과 회원가가 저절로 들어가고 인원과 금액 표시");
  await p.click("#maSend"); await p.waitForFunction(() => /26명에게 보냈어요/.test(document.getElementById("toast").textContent)); assert.match(log.dialogs[0], /26명[\s\S]+1,170원[\s\S]+\(광고\)/); assert.equal(log.rpc.filter((x) => x[0] === "member-sms" && x[1].action === "send").length, 1); console.log("ok 보내기 전 인원, 금액, 내용을 한 번 더 확인");
  await p.fill("#maWhen", "2026-12-30T10:00"); await p.click("#maReserve"); await p.waitForTimeout(400); assert.equal(log.rpc.filter((x) => x[0] === "sms_admin_create").at(-1)[1].p_when, "2026-12-30T01:00:00.000Z"); assert.equal(log.rpc.filter((x) => x[0] === "member-sms" && x[1].action === "send").length, 1); console.log("ok 예약은 바로 나가지 않고 한국 시간으로 저장");
  await p.locator("#maList").scrollIntoViewIfNeeded(); await shot(p, "a3-회원"); await p.locator("#maSettings").scrollIntoViewIfNeeded(); await shot(p, "a4-설정"); assert.deepEqual(log.errors, []); console.log("ok 화면 오류 없음");
  await browser.close(); server.close();
})().catch((e) => { console.error("실패:", e.stack.slice(0, 1200)); process.exit(1); });
