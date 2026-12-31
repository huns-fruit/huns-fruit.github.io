// 보안·안정 보강 시험 (2026-12-28). 로그인·주문·서버 쓰기는 모두 가짜이고 운영에는 상품 읽기만 한다. 결제는 요청하지 않는다.
// PW=<playwright 폴더> [SHOTS=<그림 폴더>] [ROOT=<다른 저장소>] node tools/test-harden-1228.cjs
const assert = require("node:assert/strict"), fs = require("fs"), path = require("path"), http = require("http");
const { chromium } = require(process.env.PW), root = path.resolve(process.env.ROOT || path.join(__dirname, "..")), shots = process.env.SHOTS;
const type = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".webmanifest": "application/json", ".txt": "text/plain" };
/* _headers 를 Cloudflare Pages 처럼 흉내 낸다 */
const rules = []; if (fs.existsSync(path.join(root, "_headers"))) for (const l of fs.readFileSync(path.join(root, "_headers"), "utf8").split(/\r?\n/)) {
  if (!l.trim() || l.startsWith("#")) continue; if (/^\S/.test(l)) rules.push([l.trim(), []]); else { const i = l.indexOf(":"); rules.at(-1)[1].push([l.slice(0, i).trim(), l.slice(i + 1).trim()]); } }
const server = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, "http://x").pathname), f = path.join(root, u === "/" ? "index.html" : u); if (!path.extname(f)) f += ".html";
  if (!f.startsWith(root) || !fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  const h = { "content-type": type[path.extname(f)] || "application/octet-stream" }; for (const [p, list] of rules) if (p === "/*" || p === u.replace(/\.html$/, "")) for (const [k, v] of list) h[k.toLowerCase()] = v;
  s.writeHead(200, h); fs.createReadStream(f).pipe(s); });
const jwt = (email) => "x." + Buffer.from(JSON.stringify({ email, sub: "1", exp: 4e9, role: "authenticated" })).toString("base64url") + ".x";
(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r)); const base = "http://127.0.0.1:" + server.address().port, browser = await chromium.launch({ channel: "chrome" });
  let failed = 0; const check = async (name, fn) => { try { await fn(); console.log("ok " + name); } catch (e) { failed++; console.log("FAIL " + name + " — " + String(e.message).split("\n").slice(0, 6).join(" ").slice(0, 400)); } };
  async function open(url, orders) {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Seoul" })).newPage(); page.setDefaultTimeout(15000); const log = { errors: [], reads: 0, resp: null };
    page.on("pageerror", (e) => log.errors.push(e.message)); page.on("dialog", (d) => d.accept());
    await page.route(/supabase\.co/, (route) => { const q = route.request(), u = new URL(q.url()), h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
      const send = (b) => route.fulfill({ status: 200, contentType: "application/json", headers: h, body: JSON.stringify(b) });
      if (q.method() === "OPTIONS") return route.fulfill({ status: 204, headers: h });
      if (q.method() === "GET") { if (/app_state/.test(u.pathname)) { log.reads++; return route.continue({ headers: { ...q.headers(), authorization: "Bearer " + q.headers().apikey } }); }
        return send(/retail_orders/.test(u.pathname) && orders ? orders.map((o) => ({ id: o.no, status: o.status, updated_at: "2026-12-28T00:00:00Z", data: o })) : []); }
      const n = u.pathname.split("/").pop(); return send(n === "purchase_wait_status" ? { enabled: false } : n === "business_is_enabled" ? false : n === "retail_customer_blocks" ? [] : null); });
    if (orders) await page.addInitScript((s) => localStorage.setItem("hoonie_retail_admin_auth_v1", JSON.stringify(s)), { access_token: jwt("hhh3350@naver.com"), refresh_token: "r", expires_at: 4e9, email: "hhh3350@naver.com" });
    log.resp = await page.goto(base + url); return { page, log };
  }
  const now = Date.now(), one = (no, it, more) => ({ no, at: now, status: "received", mode: "delivery", zone: "city", name: "시험", phone: "010-0000-0000", addr: "시험", gate: "#1234", pay: "무통장입금", sub: 1000, total: 1000, items: [{ pid: "a", name: "귤", unit: "1kg", opt: "1kg", qty: 1, price: 1000, sum: 1000, ...it }], ...more });
  const orders = [one("HN20261228-000001"), one("HN20261228-000002", { opt: 7 }), one("HN20261228-000003", { opt: { a: 1 } }), one("HN20261228-000004", { qty: "<img src=x onerror=window.hacked=1>", name: "<img src=x onerror=window.hacked=1>" }),
    one("HN20261228-000005", {}, { pg: { paymentKey: "k", receiptUrl: "javascript:window.hacked=1" } }), one("HN20261228-000006", {}, { status: "done" }), one("HN20261228-000007", { unit: { toString: 1 } }), one("HN20261228-000008", {}, { pg: { paymentKey: "k", receiptUrl: "https://dashboard.tosspayments.com/r" } })];
  await Promise.all([
    check("이상한 주문이 섞여도 사장님 주문 목록이 모두 보이고 코드가 실행되지 않음", async () => {
      const { page: p, log } = await open("/admin", orders); await p.waitForFunction(() => !document.body.classList.contains("locked")); await p.waitForTimeout(2500);
      if (shots) await p.screenshot({ path: path.join(shots, "admin.png"), fullPage: true });
      assert.equal(await p.locator("#orderList article").count(), 8); assert.equal(await p.evaluate(() => window.hacked), undefined); assert.equal(await p.locator('#orderList a[href^="javascript"]').count(), 0); assert.equal(await p.locator("#orderList a.pgrcpt").count(), 1);
      const saved = await p.evaluate(() => JSON.parse(localStorage.getItem("hoonie_retail_orders_v1")).map((o) => [o.no.slice(-1), o.gate || ""])); assert.equal(saved.find((x) => x[0] === "6")[1], ""); assert.equal(saved.find((x) => x[0] === "1")[1], "#1234"); assert.deepEqual(log.errors, []); }),
    check("보안 헤더: 첫 화면은 토스만 허용, 사장님 화면은 끼워 넣기 금지·저장 안 함·검색 제외", async () => {
      const get = (u) => fetch(base + u).then((r) => r.headers), a = await get("/"), b = await get("/admin"), c = await get("/parcel-admin");
      assert.match(a.get("content-security-policy"), /frame-ancestors 'self' https:\/\/\*\.tosspayments\.com/); assert.equal(a.get("x-frame-options"), null); assert.equal(a.get("x-robots-tag"), null);
      for (const h of [b, c]) { assert.equal(h.get("x-frame-options"), "DENY"); assert.equal(h.get("cache-control"), "no-store"); assert.match(h.get("x-robots-tag"), /noindex/); } }),
    check("손님 화면: 오류 없음, 검색 글자 보임, 글꼴·아이콘 정상, 작은따옴표 처리", async () => {
      const { page: p, log } = await open("/"); await p.waitForFunction(() => typeof state !== "undefined" && Object.keys(state.catalog).length > 50); await p.fill("#viewShop .hd-search input", "딸기"); await p.waitForTimeout(700); if (shots) await p.screenshot({ path: path.join(shots, "search.png") });
      const r = await p.evaluate(async () => { const c = getComputedStyle(document.querySelector("#viewShop .hd-search input")); const size = (u) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i.naturalWidth); i.onerror = () => ok(0); i.src = u; });
        return { fg: c.color, bg: c.backgroundColor, q: esc("a'b"), icons: await Promise.all(["icon-192", "apple-touch-icon", "icon-512", "badge-72"].map((x) => size("/assets/icons/" + x + ".png"))), css: [...document.styleSheets].some((s) => /pretendard/.test(s.href || "")) }; });
      assert.notEqual(r.fg, r.bg); assert.deepEqual(r.icons, [192, 180, 512, 72]); assert.equal(r.q, "a&#39;b"); assert.equal(r.css, true); assert.deepEqual(log.errors, []); }),
    check("조회 주기: 구경하는 화면은 뜸하게, 장바구니는 자주", async () => {
      const { page: p, log } = await open("/"); await p.waitForFunction(() => typeof state !== "undefined" && Object.keys(state.catalog).length > 50); const a = log.reads; await p.waitForTimeout(16500); const shop = log.reads - a;
      await p.evaluate(() => openCart()); const b = log.reads; await p.waitForTimeout(16500); const cart = log.reads - b; console.log("   16초 동안 구경 " + shop + "번, 장바구니 " + cart + "번"); assert.ok(shop <= 2 && cart >= 3); }),
    check("보안 헤더를 켠 채 토스 결제창이 열림 (결제 요청은 하지 않음)", async () => {
      const { page: p, log } = await open("/"); await p.waitForFunction(() => typeof TossPayments === "function" && Object.keys(state.catalog).length > 50);
      const ok = await p.evaluate(() => tossPay(1000, "시험", { no: "HN20261228-999999", total: 1000, items: [] }).then(() => "열림", (e) => "실패 " + (e.code || e.message))); assert.equal(ok, "열림"); await p.waitForTimeout(4000);
      if (shots) await p.screenshot({ path: path.join(shots, "toss.png") }); assert.ok(p.frames().some((f) => /toss/.test(f.url()))); assert.deepEqual(log.errors, []); }),
    ...["/parcel", "/parcel-admin", "/claim-account"].map((u) => check(u + " 화면 오류 없음", async () => { const { page: p, log } = await open(u); await p.waitForTimeout(2500); assert.equal(log.resp.status(), 200); assert.deepEqual(log.errors, []); assert.ok((await p.innerText("body")).trim().length > 20); }))
  ]);
  await browser.close(); server.close(); if (failed) { console.log("실패 " + failed); process.exitCode = 1; } else console.log("보안·안정 보강 시험 통과");
})();
