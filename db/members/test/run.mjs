// 회원 기능 서버 시험. 실제 마이그레이션과 운영 함수 사본을 내 컴퓨터 안의 임시 DB(PGlite)에서 돌린다. 운영에는 연결하지 않는다.
process.on("uncaughtException", (e) => { console.error("실패:", String(e.message).slice(0, 600), e.where || "", (e.stack || "").split("\n").filter((l) => l.includes("run.mjs")).slice(0, 3).join("\n")); process.exit(1); });
// PGLITE=<@electric-sql/pglite 폴더> node db/members/test/run.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { handle, sendBatch, runCampaign, authHeader } from "../../../supabase/functions/member-sms/core.js";
import { createHmac } from "node:crypto";
const { PGlite } = await import(pathToFileURL(process.env.PGLITE + "/dist/index.js"));
const read = (f) => fs.readFileSync(f, "utf8").replaceAll("\r", "");
const db = new PGlite();
await db.exec(read("db/security/test/00_mock_supabase.sql").replace("create extension pgcrypto schema extensions;", () =>
  `create function extensions.digest(text,text) returns bytea language sql immutable as $$ select sha256(convert_to($1,'UTF8')) $$;
   create function extensions.gen_random_bytes(int) returns bytea language sql as $$ select decode(left(repeat(replace(gen_random_uuid()::text,'-',''),4),$1*2),'hex') $$;`));
for (const f of ["db/security/001_order_security.sql", "db/push/003_web_push.sql"]) await db.exec(read(f));
const schema = read("supabase/schema-20261213.sql");
const cut = (a, b) => { const i = schema.indexOf(a); assert.ok(i >= 0, a); return schema.slice(i, schema.indexOf(b, i) + b.length); };
await db.exec(`create schema retail_private; ${cut('CREATE TABLE IF NOT EXISTS "retail_private"."price_catalog"', ");\n")} ${cut('CREATE TABLE IF NOT EXISTS "retail_private"."retail_order_blocked_names"', ");\n")}`);
await db.exec(read("db/members/test/live_20261226.sql"));
const card = read("supabase/migrations/20261225140000_retail_private_blocks_a.sql");
const i = card.indexOf("create function public.retail_card_prepare");
await db.exec(`create table retail_private.card_prepare_attempts(phone_key text, ip_key bigint, at_time timestamptz default clock_timestamp());` + card.slice(i, card.indexOf("end $$;", i) + 7));
await db.exec(`insert into retail_private.price_catalog(sale_date,price_revision,products) values (current_date,'r1','{
  "apple":{"price":10000},"pear":{"price":20000},"grape":{"opts":[{"price":9000}]}}');
  insert into public.app_state(key,value) values('retail_catalog','{"updatedAt":1,"items":{"apple":{"stock":50}}}') on conflict (key) do update set value=excluded.value;
  update public.sec_settings set phone_gap_sec=0, phone_max=100, dup_window_min=0;`);
const migration = read("supabase/migrations/20261226160000_retail_members.sql");
await db.exec(migration);

let n = 0; const ok = (name) => { n++; console.log("ok " + name); };
const enc = (a) => Object.values(a).map((v) => v !== null && typeof v === "object" ? JSON.stringify(v) : v);
async function as(role, fn, args = {}, claims = {}) {
  await db.exec(`select set_config('request.jwt.claims','${JSON.stringify(claims)}',false), set_config('request.headers','{"cf-connecting-ip":"192.0.2.9"}',false); set role ${role}`);
  try { return (await db.query(`select public.${fn}(${Object.keys(args).map((k, j) => `${k} => $${j + 1}`).join(",")}) as r`, enc(args))).rows[0].r; }
  finally { await db.exec("reset role"); }
}
const anon = (f, a) => as("anon", f, a), service = (f, a) => as("service_role", f, a);
const owner = (f, a) => as("authenticated", f, a, { email: "hhh3350@naver.com", role: "authenticated" });
const denied = async (p) => assert.rejects(p, /permission denied|사장님 계정/);
const sql = async (q, a) => (await db.query(q, a)).rows;
let seq = 100000;
const order = (price, over = {}) => { const qty = over.qty || 3; const o = { no: "HN20261226-" + ++seq, name: "홍길동", phone: "010-1111-2222", mode: "delivery", zone: "city", addr: "단구동 1", deliveryDate: "2099-01-01", slot: "tomorrow_am", pay: "무통장입금",
  items: [{ pid: "apple", oi: 0, qty, price, sum: price * qty, name: "사과" }], sub: price * qty, total: price * qty, ...over }; delete o.qty; return o; };
const code = (r) => r.text.match(/인증번호 (\d{6})/)[1];
async function join(phone, ad = true, name = "홍길동") {
  const c = await service("member_code_request", { p_phone: phone, p_ip: "192.0.2." + (seq++ % 200) }); assert.ok(c.ok, JSON.stringify(c));
  const v = await anon("member_verify", { p_phone: phone, p_code: code(c) }); assert.ok(v.join);
  const j = await anon("member_join", { p_ticket: v.join, p_name: name, p_terms: true, p_age: true, p_ad: ad }); assert.ok(j.ok); return j.token;
}

/* 꺼져 있을 때 */
assert.deepEqual(await anon("member_shop"), { enabled: false, prices: {} });
assert.equal((await service("member_code_request", { p_phone: "01011112222", p_ip: null })).code, "off");
assert.equal((await anon("place_order", { p_order: order(10000) })).ok, true); ok("꺼져 있으면 일반 주문은 그대로, 가입은 막힘");

/* 권한 */
for (const [f, a] of [["member_code_request", { p_phone: "01011112222", p_ip: null }], ["place_member_card_order", { p_order: {} }], ["sms_next_batch", { p_send: 1, p_limit: 1 }], ["sms_claim_due", {}], ["sms_record", { p_send: 1, p_results: [] }], ["member_admin_home", {}], ["sms_cron_tick", {}], ["member_cleanup", {}]]) await denied(anon(f, a));
for (const [f, a] of [["member_admin_home", {}], ["member_admin_list", {}], ["member_admin_price", { p_product: "apple", p_price: 9000 }], ["member_admin_settings", { p: { enabled: true } }], ["sms_admin_create", { p_body: "x", p_audience: "all", p_skip_push: false, p_target: "all" }], ["sms_admin_begin", { p_id: 1 }]]) {
  await denied(as("authenticated", f, a, { email: "guest@example.com" })); await denied(as("authenticated", f, a, { email: "daon1531@naver.com" }));
}
await db.exec("set role anon"); await assert.rejects(db.query("select * from retail_private.members"), /permission denied/); await db.exec("reset role");
ok("손님, 일반 로그인, 직원은 사장님 기능과 회원 명단에 접근 못 함");

/* 설정과 회원가 */
assert.equal((await owner("member_admin_settings", { p: { enabled: true, optout: "080-123-4567", testPhone: "010-9999-0000" } })).ok, true);
await owner("member_admin_price", { p_product: "apple", p_price: 9000 });
await assert.rejects(owner("member_admin_price", { p_product: "grape", p_price: 5000 })); await assert.rejects(owner("member_admin_price", { p_product: "none", p_price: 5000 }));
assert.deepEqual(await anon("member_shop"), { enabled: true, prices: { apple: 9000 } }); ok("회원가 저장, 옵션 상품과 없는 상품은 거절");

/* 인증번호 */
let c = await service("member_code_request", { p_phone: "010-1111-2222", p_ip: "192.0.2.1" }); assert.ok(c.ok);
assert.equal((await service("member_code_request", { p_phone: "01011112222", p_ip: "192.0.2.1" })).code, "wait");
assert.equal((await service("member_code_request", { p_phone: "0212345678", p_ip: null })).code, "phone");
const wrong = code(c) === "000000" ? "111111" : "000000";
for (let k = 0; k < 5; k++) assert.equal((await anon("member_verify", { p_phone: "01011112222", p_code: wrong })).code, "wrong");
assert.equal((await anon("member_verify", { p_phone: "01011112222", p_code: code(c) })).code, "expired"); ok("1분 안 재요청 막힘, 5번 틀리면 맞는 번호도 막힘");
await sql("update retail_private.member_codes set created_at=created_at-interval '2 minutes'");
c = await service("member_code_request", { p_phone: "01011112222", p_ip: "192.0.2.1" });
await sql("update retail_private.member_codes set created_at=created_at-interval '4 minutes'");
assert.equal((await anon("member_verify", { p_phone: "01011112222", p_code: code(c) })).code, "expired"); ok("3분이 지난 번호는 막힘");
c = await service("member_code_request", { p_phone: "01011112222", p_ip: "192.0.2.1" });
let v = await anon("member_verify", { p_phone: "01011112222", p_code: code(c) });
assert.equal((await anon("member_verify", { p_phone: "01011112222", p_code: code(c) })).code, "expired");
assert.equal((await anon("member_join", { p_ticket: v.join, p_name: "홍길동", p_terms: false, p_age: true, p_ad: true })).code, "terms");
assert.equal((await anon("member_join", { p_ticket: "0".repeat(64), p_name: "홍길동", p_terms: true, p_age: true, p_ad: true })).code, "expired");
const token = (await anon("member_join", { p_ticket: v.join, p_name: "홍길동", p_terms: true, p_age: true, p_ad: true })).token;
assert.equal((await anon("member_join", { p_ticket: v.join, p_name: "홍길동", p_terms: true, p_age: true, p_ad: true })).code, "expired");
assert.equal((await sql("select count(*)::int n from retail_private.member_sessions where token_hash=$1", [token]))[0].n, 0); ok("가입 성공, 번호와 가입표는 한 번만, 로그인 값은 원문 저장 안 함");
for (let k = 0; k < 2; k++) { await sql("update retail_private.member_codes set created_at=created_at-interval '2 minutes'"); assert.ok((await service("member_code_request", { p_phone: "01011112222", p_ip: "192.0.2.1" })).ok); }
await sql("update retail_private.member_codes set created_at=created_at-interval '2 minutes'");
assert.equal((await service("member_code_request", { p_phone: "01011112222", p_ip: "192.0.2.1" })).code, "many"); ok("한 시간 5번 넘으면 인증 문자 막힘");

/* 주문 금액 */
assert.equal((await anon("place_order", { p_order: order(9000, { member: true, memberId: "x", qty: 4 }) })).code, "price_changed"); ok("비회원이 회원가로 넣은 주문은 거절");
assert.equal((await anon("place_member_order", { p_token: "f".repeat(64), p_order: order(9000) })).code, "member_login"); ok("가짜 로그인 값은 거절");
let o = order(9000, { qty: 4 }), r = await anon("place_member_order", { p_token: token, p_order: o }); assert.equal(r.ok, true, JSON.stringify(r));
const saved = (await sql("select data from public.retail_orders where id=$1", [o.no]))[0].data;
assert.equal(Number(saved.total), 36000); assert.ok(saved.memberId); assert.equal(saved.paid, false);
assert.equal((await anon("place_member_order", { p_token: token, p_order: o })).code, "retry"); ok("회원 주문은 회원가로 저장, 다시 보내도 한 번만");
assert.equal((await anon("place_member_order", { p_token: token, p_order: order(10000, { qty: 4 }) })).code, "price_changed");
assert.equal((await anon("place_member_order", { p_token: token, p_order: order(5000, { qty: 8 }) })).code, "price_changed"); ok("회원이라도 금액을 고치면 거절");
assert.equal((await anon("place_order", { p_order: order(9000) })).code, "price_changed"); ok("회원 주문 뒤에도 비회원 가격은 그대로");
const stock = (await sql("select value#>>'{items,apple,stock}' s from public.app_state where key='retail_catalog'"))[0].s; assert.equal(stock, "43"); ok("재고가 정확히 줄어듦");
for (const p of [4000, 12000]) { await owner("member_admin_price", { p_product: "apple", p_price: p }); assert.equal((await anon("place_member_order", { p_token: token, p_order: order(p, { qty: 5 }) })).code, "price_changed"); assert.equal((await anon("place_member_order", { p_token: token, p_order: order(10000, { qty: 5 }) })).ok, true); }
await owner("member_admin_price", { p_product: "apple", p_price: 9000 }); ok("절반 아래나 더 비싼 회원가는 무시하고 일반 가격");

/* 카드 */
const cardOrder = (p, x = {}) => order(p, { pay: "카드(토스페이먼츠)", ...x });
assert.equal((await anon("retail_card_prepare", { p_order: cardOrder(9000) })).ready, false);
assert.equal((await anon("member_card_prepare", { p_token: "f".repeat(64), p_order: cardOrder(9000) })).code, "member_login");
o = cardOrder(9000); assert.equal((await anon("member_card_prepare", { p_token: token, p_order: o })).ready, true);
assert.equal((await service("place_member_card_order", { p_order: { ...o, pg: { paymentKey: "k" }, member: true } })).ok, true);
assert.equal((await service("place_member_card_order", { p_order: cardOrder(9000, { member: true }) })).code, "price_changed"); ok("카드: 준비된 회원 주문만 회원가, 준비 없이 온 주문은 거절");

/* 내 정보 */
let me = await anon("member_me", { p_token: token }); assert.equal(me.last.addr, "단구동 1"); assert.ok(me.orders.length >= 3); assert.ok(!JSON.stringify(me.orders).includes("단구동"));
const other = await join("01033334444", false, "김손님"); me = await anon("member_me", { p_token: other }); assert.equal(me.orders.length, 0); assert.equal(me.last, null); ok("내 주문만 보이고 다른 회원 것은 안 보임");
await sql("insert into public.sec_blocked_phones(phone,reason) values('01055556666','시험')"); assert.equal((await service("member_code_request", { p_phone: "01055556666", p_ip: null })).code, "blocked"); ok("차단된 번호는 가입 불가");

/* 문자 */
await db.exec("create or replace function retail_private.sms_closed(p_at timestamptz) returns boolean language sql immutable set search_path='' as $$ select p_at > '2090-01-01' $$");
const make = (x = {}) => owner("sms_admin_create", { p_body: "사과 회원가 9,000원", p_audience: "all", p_skip_push: false, p_target: "all", ...x });
let q = await owner("sms_admin_quote", { p_body: "사과 회원가 9,000원", p_audience: "all", p_skip_push: false });
assert.equal(q.people, 1); assert.match(q.text, /^\(광고\) 훈이네과일야채 033-765-1531\n[\s\S]+무료수신거부 0801234567$/); assert.equal(q.kind, "LMS"); assert.equal(q.cost, 45); ok("동의한 회원만 대상, (광고)와 수신거부 번호 자동");
assert.equal((await make({ p_body: "딸기 🍓" })).code, "emoji"); assert.equal((await make({ p_when: "2095-01-01T00:00:00Z" })).code, "when");
const calls = []; let mode = "ok";
const env = { key: "k", secret: "s", sender: "0337651531", cron: "c" };
const fake = async (_u, init) => { const b = JSON.parse(init.body); calls.push(b); if (mode === "down") throw new Error("net"); if (mode === "poor") return new Response('{"errorMessage":"잔액 부족"}', { status: 400 });
  return Response.json({ groupInfo: { groupId: "G" }, failedMessageList: [] }); };
const token4 = await join("01077779999", true, "이회원");
r = await make(); assert.ok(r.ok); assert.equal((await make()).code, "duplicate");
const req = (body, h = {}) => new Request("http://x", { method: "POST", body: JSON.stringify(body), headers: { authorization: "Bearer t", ...h } });
const deps = { env, rpc: service, rpcAs: (_t, f, a) => owner(f, a), fetchFn: fake };
let out = await handle(req({ action: "send", id: r.id }), deps); assert.equal(out.body.result.accepted, 2, JSON.stringify(out));
assert.deepEqual(calls.at(-1).messages.map((m) => m.to).sort(), ["01011112222", "01077779999"]);
out = await handle(req({ action: "send", id: r.id }), deps); assert.equal(out.body.ok, false); assert.equal(calls.length, 1); ok("같은 발송을 두 번 눌러도 문자는 한 번");
await anon("member_update", { p_token: token4, p_name: null, p_ad: false });
mode = "down"; r = await make({ p_body: "두 번째" }); out = await handle(req({ action: "send", id: r.id }), deps); assert.equal(out.body.result.unknown, 1); assert.equal(out.body.result.accepted, 0); ok("수신거부하면 바로 빠지고, 응답이 없으면 '확인 필요'로 남기고 다시 안 보냄");
r = await make({ p_body: "세 번째" }); mode = "poor"; out = await handle(req({ action: "send", id: r.id }), deps); assert.match(out.body.result.error, /잔액 부족/); mode = "ok";
await sql("update retail_private.sms_sends set status='done'"); assert.equal((await make({ p_body: "네 번째" })).code, "daily"); ok("하루 2번 넘는 단체 문자는 막힘");
await owner("member_admin_settings", { p: { limit: 10 } }); assert.equal((await make({ p_target: "test" })).code, "budget"); await owner("member_admin_settings", { p: { limit: 50000 } }); ok("한 달 한도를 넘으면 막힘");
r = await make({ p_target: "test", p_body: "시험" }); await handle(req({ action: "send", id: r.id }), deps); assert.deepEqual(calls.at(-1).messages.map((m) => m.to), ["01099990000"]); ok("시험 문자는 사장님 번호로만");
await sql("update retail_private.sms_sends set created_at=created_at-interval '2 days'");
r = await make({ p_body: "예약", p_when: new Date(Date.now() + 3600e3).toISOString() }); assert.ok(r.ok);
assert.equal((await handle(req({ action: "cron" }), deps)).status, 401);
await sql("update retail_private.sms_sends set scheduled_at=now() where id=$1", [r.id]);
out = await handle(req({ action: "cron" }, { "x-cron-secret": "c" }), deps); assert.equal(out.body.done[0].accepted, 1); ok("예약 문자는 시간이 되면 한 번 나감");
await db.exec(migration.match(/create function retail_private\.sms_closed[\s\S]+?\$\$;/)[0].replace("create function", () => "create or replace function"));
const closed = async (t) => (await sql("select retail_private.sms_closed($1) r", [t]))[0].r;
assert.deepEqual([await closed("2026-12-26T07:59:00+09"), await closed("2026-12-26T08:00:00+09"), await closed("2026-12-26T20:29:00+09"), await closed("2026-12-26T20:30:00+09")], [true, false, false, true]); ok("아침 8시 전, 저녁 8시 30분 뒤에는 광고 문자 금지");
await sql("update retail_private.members set ad_at=now()-interval '3 years' where phone='01011112222'"); q = await owner("sms_admin_quote", { p_body: "x", p_audience: "all", p_skip_push: false }); assert.equal(q.people, 0); ok("동의한 지 2년이 지나면 자동으로 빠짐");

/* 인증번호 발송 함수 */
out = await handle(req({ action: "code", phone: "01022223333" }), deps); assert.deepEqual(out.body, { ok: true }); assert.match(calls.at(-1).messages[0].text, /인증번호 \d{6}/); ok("인증번호는 화면으로 돌려주지 않음");
out = await handle(req({ action: "code", phone: "01022224444" }), { ...deps, env: {} }); assert.equal(out.body.code, "off"); ok("문자 업체 연결 전에는 보내지 않음");
const h = await authHeader("K", "S", new Date(0), "salt"); assert.ok(h.endsWith("signature=" + createHmac("sha256", "S").update("1970-01-01T00:00:00.000Zsalt").digest("hex"))); ok("문자 업체 서명 형식이 공식 SDK와 같음");

/* 탈퇴, 끄기, 정리, 되돌리기 */
assert.equal((await anon("member_leave", { p_token: token })).ok, true); assert.equal((await anon("member_me", { p_token: token })).code, "member_login");
assert.equal((await sql("select count(*)::int n from retail_private.members where phone='01011112222'"))[0].n, 0); assert.equal((await sql("select count(*)::int n from retail_private.member_consent_log where action='leave'"))[0].n, 1); ok("탈퇴하면 회원 정보 삭제, 동의 기록만 남음");
await owner("member_admin_settings", { p: { enabled: false } }); assert.equal((await anon("place_member_order", { p_token: other, p_order: order(10000, { phone: "01033334444" }) })).ok, true); ok("기능을 끄면 회원도 일반 가격으로 주문");
await sql("select public.member_cleanup()"); await sql("select public.sms_cron_tick()");
await db.exec(read("supabase/migrations/operations/20261226_retail_members_rollback.sql"));
assert.equal((await anon("place_order", { p_order: order(10000, { phone: "01012340000" }) })).ok, true); await db.exec(migration); ok("되돌려도 일반 주문 정상, 다시 적용 가능");
console.log(`통과 ${n}개`);
