// 휴대폰 재고 적기 전체 시험: 관리자 화면(모바일) → 서버 규칙(PGlite) → 집 컴퓨터 프로그램. 외부 통신 없음.
// node tools/test-stock-phone.mjs <pglite 폴더> <playwright 폴더> <hunine-hub 폴더> <사진 폴더>
import fs from "node:fs"; import http from "node:http"; import path from "node:path"; import assert from "node:assert/strict"; import { pathToFileURL } from "node:url";
const [pg, pw, hub, shots] = process.argv.slice(2), at = (d, f) => import(pathToFileURL(path.join(d, f)));
const { PGlite } = await at(pg, "dist/index.js"), { chromium } = (await at(pw, "index.js")).default;
const { openDb } = await at(hub, "src/db.mjs"), { syncPhone, applyNote, phoneDoc } = await at(hub, "src/phone.mjs"), K = await at(hub, "src/stock.mjs"), { saveSnapshot } = await at(hub, "src/posdata.mjs");
const ok = m => console.log("✔ " + m), root = path.resolve(import.meta.dirname, "..");

const pgdb = new PGlite();
await pgdb.exec(`create role anon; create role authenticated; create schema retail_private; create schema auth; grant usage on schema public to anon, authenticated;
  create function public.app_role() returns text language sql stable as $$ select nullif(current_setting('t.role', true),'') $$;`);
await pgdb.exec(fs.readFileSync(root + "/supabase/migrations/20261230230000_stock_phone.sql", "utf8"));
let line = Promise.resolve();
const rpc = (action, p, role = "admin", dbrole = "authenticated") => line = line.catch(() => {}).then(() => pgdb.transaction(async t => {
  await t.query("select set_config('t.role',$1,true)", [role]); await t.exec("set local role " + dbrole);
  return (await t.query("select public.stock_phone($1,$2::jsonb) r", [action, JSON.stringify(p)])).rows[0].r; }));
const uid = () => crypto.randomUUID(), no = (f, re, m) => assert.rejects(f, re).then(() => ok(m));

await no(rpc("view", {}, "", "anon"), /permission denied/, "로그인하지 않은 사람은 막힘");
for (const r of ["staff", ""]) for (const a of ["view", "add", "sync"]) await assert.rejects(rpc(a, {}, r), /사장님/); ok("직원·일반 회원 계정은 보기, 적기, 가져가기 모두 막힘");
await no(line = pgdb.transaction(async t => { await t.exec("set local role authenticated"); await t.query("select * from retail_private.stock_inbox"); }), /permission denied/, "표를 직접 읽을 수 없음");
for (const body of [null, [], {}, { kind: "drop", qty: 1 }, { kind: "in" }, { kind: "in", qty: -1 }, { kind: "in", qty: "1;drop" }, { kind: "in", qty: 1.5 }, { kind: "new", qty: 1, name: "가".repeat(5000) }]) await assert.rejects(rpc("add", { id: uid(), body }), /확인/); ok("잘못된 내용은 서버가 거절");

/* 집 컴퓨터 */
const db = openDb(":memory:"), S = "dangu", now = Date.now(), dayOf = t => new Date(t + 324e5).toISOString().slice(0, 10), D = dayOf(now);
const snap = (t, q, a) => saveSnapshot(db, { store: S, day: D, at: t, rows: [{ ext_id: "p1", name: "샤인머스켓", qty: q, amount: a }], total: { qty: q, amount: a }, lastOkAt: db.prepare("select max(at) a from pos_total where day=?").get(D).a, gapMs: 9e8 });
snap(now - 60000, 1, 7900); snap(now - 50000, 3, 23700);
const { normalize, saveOrders } = await at(hub, "src/retaildata.mjs"), iso = t => new Date(t).toISOString();
saveOrders(db, S, [normalize({ id: "o1", status: "done", created_at: iso(now - 9e5), updated_at: iso(now - 9e5), total: 7900, pay: "카드", paid: true, paidAt: iso(now - 9e5), mode: "pickup", items: [{ pid: "shine-2", name: "샤인머스켓", unit: "2kg", qty: 1, price: 7900, sum: 7900 }] })]);
db.prepare("insert or ignore into products(store,channel,ext_id,name,spec,first_seen,last_seen) values('dangu','retail','shine-2','샤인머스켓 (정품용)','2kg · 4수',?,?)").run(now, now);
let missing = false, down = false, dropAck = false;
const client = { ready: async () => {}, call: async (u, i) => { if (down) throw Object.assign(Error("끊김"), { code: "net" }); if (missing) return { ok: false, status: 404 }; const b = JSON.parse(i.body); const r = await rpc(b.p_action, b.p); if (dropAck && b.p.done.length) { dropAck = false; throw Object.assign(Error("끊김"), { code: "net" }); } return { ok: true, status: 200, json: async () => r }; } };
const sync = () => syncPhone(db, client, { store: S, now: Date.now() });
missing = true; assert.equal(await sync(), 0); missing = false; assert.equal((await rpc("view", {})).doc, null); db.prepare("delete from state where key='phone_wait'").run(); ok("서버에 아직 없을 때 조용히 기다림");
await sync(); const doc = (await rpc("view", {})).doc; assert.equal(doc.pos[0].name, "샤인머스켓"); assert.ok(!/amount|total|phone|addr|order/.test(JSON.stringify(doc))); ok("올리는 재고표에 매출 금액·주문·손님 정보 없음 " + JSON.stringify(doc).length + "자");

/* 휴대폰 화면 */
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const web = http.createServer((q, r) => { const f = path.join(root, decodeURIComponent(new URL(q.url, "http://x").pathname)); if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "Content-Type": (types[path.extname(f)] || "application/octet-stream") + ";charset=utf-8" }); r.end(fs.readFileSync(f)); });
await new Promise(r => web.listen(0, "127.0.0.1", r)); const base = "http://127.0.0.1:" + web.address().port;
const browser = await chromium.launch({ channel: "chrome" }), errors = []; let offline = false, added = 0;
const jwt = role => ["x", Buffer.from(JSON.stringify({ email: "t@test", app_metadata: { role }, exp: now / 1000 + 9999 })).toString("base64url"), "x"].join(".");
async function open(role) {
  const c = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  await c.addInitScript(t => localStorage.setItem("hoonie_retail_admin_auth_v1", JSON.stringify({ access_token: t, refresh_token: "r", expires_at: Date.now() / 1000 + 9999, exp: Date.now() + 9e6, email: "t@test" })), jwt(role));
  await c.route(u => !u.href.startsWith(base), async r => {
    const u = r.request().url(), h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }; if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: h });
    if (u.endsWith("/rpc/stock_phone")) { if (offline) return r.abort(); const b = r.request().postDataJSON(); if (b.p_action === "add") added++; try { return r.fulfill({ status: 200, headers: h, json: await rpc(b.p_action, b.p, role) }); } catch { return r.fulfill({ status: 400, headers: h, json: {} }); } }
    if (/\.css|\.js|font/.test(u)) return r.abort(); return /rpc\//.test(u) ? r.fulfill({ status: 404, headers: h, json: {} }) : r.fulfill({ status: 200, headers: h, json: [] });
  });
  const p = await c.newPage(); p.on("pageerror", e => errors.push(role + ": " + e.stack.slice(0, 400))); await p.goto(base + "/admin.html"); await p.waitForTimeout(900); return p;
}
const staff = await open("staff"); assert.equal(await staff.locator("#stockTabBtn").isVisible(), false); await staff.evaluate(() => setTab("stock")); assert.equal(await staff.locator("#tabStock").isVisible(), false); ok("직원 화면에는 재고 탭이 안 보임");
const p = await open("admin"); await p.click("#stockTabBtn"); await p.waitForSelector("#stockAdd:not([hidden])");
await p.click("#stockAdd"); await p.click(".stk-save"); assert.match(await p.textContent(".stk-err"), /개수/);
await p.selectOption("[name=pos]", { label: "샤인머스켓" }); await p.click("[data-price='7900']"); await p.fill("[name=name]", "샤인머스켓 2kg"); await p.fill("[name=qty]", "20"); await p.screenshot({ path: shots + "/phone-new.png", fullPage: true }); await p.click(".stk-save");
await p.waitForFunction(() => document.querySelector("#stockLog").textContent.includes("기다리는 중")); assert.equal(await sync(), 1); await p.click("#stockRefresh"); await p.waitForSelector(".stk-item"); assert.match(await p.textContent(".stk-top"), /샤인머스켓 2kg20개/); ok("휴대폰에서 상품 추가 → 집 컴퓨터 계산 → 휴대폰에 20개");
const left = () => K.stockView(db, S).items[0].left, tap = async (k, n) => { await p.click(`[data-stk=${k}]`); await p.fill(".stk-form [name=qty]", String(n)); await p.click(".stk-save"); await p.waitForSelector(".stk-form", { state: "detached" }); };
snap(Date.now(), 5, 39500); assert.equal(left(), 18); await tap("in", 10); await tap("waste", 1); await sync(); assert.equal(left(), 27); await tap("count", 0); await sync(); assert.equal(left(), 0); ok("매장 판매 2개 자동 차감, 입고, 버림, 다시 세기(0개)");
offline = true; await p.click("[data-stk=in]"); await p.fill(".stk-form [name=qty]", "5"); const n0 = added; await p.click(".stk-save"); await p.waitForFunction(() => /못했어요/.test(document.querySelector(".stk-err").textContent)); offline = false; await p.click(".stk-save"); await p.waitForSelector(".stk-form", { state: "detached" }); assert.equal(added, n0 + 1); await sync(); assert.equal(left(), 5); ok("인터넷이 끊기면 알려 주고, 다시 누르면 한 번만 적힘");
const id = uid(), body = { kind: "in", id: 1, qty: 3 }; await rpc("add", { id, body }); await rpc("add", { id, body }); dropAck = true; await assert.rejects(sync()); await sync(); await sync(); assert.equal(left(), 8); ok("같은 쪽지가 두 번 오거나 답이 사라져도 한 번만 반영");
await rpc("add", { id: uid(), body: { kind: "in", id: 999, qty: 3 } }); await sync(); await p.click("#stockRefresh"); await p.waitForTimeout(300); assert.match(await p.textContent("#stockLog"), /반영 못 함: 재고 상품을 찾지/); ok("반영하지 못한 것은 휴대폰에 이유가 보임");
const t0 = new Date(Date.now() - 1).toISOString(); down = true; await rpc("add", { id: uid(), body: { kind: "count", id: 1, qty: 30 } }); await new Promise(r => setTimeout(r, 60)); snap(Date.now(), 6, 47400); await assert.rejects(sync()); down = false; await sync(); assert.equal(left(), 29); ok("컴퓨터가 늦게 받아도 센 시각 뒤의 판매만 차감");
await rpc("add", { id: uid(), body: { kind: "new", qty: 1, name: '<img src=x onerror=alert(1)>', pos: "p1", prices: "3000", links: [] } }); await sync(); await p.click("#stockRefresh"); await p.waitForTimeout(300); assert.equal(await p.locator("#tabStock img").count(), 0); ok("이름에 코드를 넣어도 글자로만 보임"); K.editStock(db, S, { id: 2, off: true }); await sync();
assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await p.click("#stockRefresh"); await p.waitForTimeout(400); await p.screenshot({ path: shots + "/phone-list.png", fullPage: true });
await pgdb.exec("update retail_private.stock_board set seen_at=now()-interval '1 hour'"); await p.click("#stockRefresh"); await p.waitForFunction(() => /꺼져 있는/.test(document.querySelector("#stockStatus").textContent)); ok("집 컴퓨터가 꺼져 있으면 휴대폰에 알려 줌");
await p.setViewportSize({ width: 375, height: 420 }); await p.locator("[data-stk=in]").first().click(); await p.waitForTimeout(200); assert.ok(await p.evaluate(() => { const q = document.querySelector(".stk-form [name=qty]"), r = q.getBoundingClientRect(); return document.elementFromPoint(r.x + 20, r.y + r.height / 2) === q; })); await p.screenshot({ path: shots + "/phone-kb.png" }); await p.click("[data-stk=close]"); await p.setViewportSize({ width: 375, height: 812 }); ok("자판이 올라온 작은 화면에서도 적는 칸이 보임");
await p.click("[data-tab=orders]"); assert.equal(await p.locator("#tabOrders").isVisible() && !(await p.locator("#tabStock").isVisible()), true); await p.click("[data-tab=products]"); assert.equal(await p.locator("#tabProducts").isVisible(), true); ok("기존 주문·상품 탭 정상");
assert.deepEqual(errors, []); ok("화면 오류 0"); await browser.close(); web.close(); process.exit(0);
