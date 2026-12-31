// supabase/migrations/20261231223000_order_guards.sql 시험 — 이 컴퓨터 안의 임시 DB(PGlite)만 쓴다. 실행: node tools/test-order-guards.mjs <pglite 폴더>
import assert from "node:assert/strict"; import fs from "node:fs"; import path from "node:path"; import { pathToFileURL } from "node:url";
const at = (f) => import(pathToFileURL(path.join(process.argv[2], "dist", f))), { PGlite } = await at("index.js");
const read = (f) => fs.readFileSync(path.join(import.meta.dirname, "..", f), "utf8");
(async () => {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema extensions; create function extensions.digest(text, text) returns bytea language sql immutable as $$ select sha256(convert_to($1,'UTF8')) $$; create schema auth; create schema retail_private; grant usage on schema auth to anon, authenticated;
    create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$; create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create function public.app_role() returns text language sql stable as $$ select null::text $$;
    create table public.app_state(key text primary key, value jsonb, updated_at timestamptz); insert into public.app_state values('retail_catalog','{"items":{}}',now());
    create table public.retail_orders(id text primary key, data jsonb, status text, created_at timestamptz default now(), updated_at timestamptz default now());
    create table public.bulk_orders(id text primary key, data jsonb, status text, created_at timestamptz default now(), updated_at timestamptz default now()); grant insert on public.bulk_orders to anon, authenticated;`);
  await db.exec(read("db/security/001_order_security.sql")); const sql = read("supabase/migrations/20261231223000_order_guards.sql"); await db.exec(sql); await db.exec(sql);
  let n = 0; const it = { pid: "a", name: "귤 '특'", unit: "1kg", opt: "1kg", qty: 1, price: 30000, sum: 30000 };
  const put = (data) => db.query("insert into public.retail_orders(id,data,status) values($1,$2,'received')", ["o" + ++n, JSON.stringify(data)]).then(() => "저장", (e) => e.message);
  assert.equal(await put({ items: [it] }), "저장"); assert.equal(await put({ items: [{ ...it, opt: null, unit: undefined }] }), "저장"); assert.equal(await put({}), "저장");
  assert.equal(await put({ items: Array(80).fill({ ...it, name: "가".repeat(60), opt: "나".repeat(60) }), memo: "다".repeat(500) }), "저장");
  for (const bad of [{ opt: 7 }, { opt: { a: 1 } }, { name: ["x"] }, { unit: true }]) assert.equal(await put({ items: [{ ...it, ...bad }] }), "주문 상품 형식 오류");
  assert.equal(await put({ items: ["x"] }), "주문 상품 형식 오류"); assert.equal(await put({ items: [it], memo: "가".repeat(40000) }), "주문 내용이 너무 길어요");
  await db.query("update public.retail_orders set status='done', data = data || '{\"items\":[{\"opt\":7}]}' where id='o1'"); assert.equal((await db.query("select status from public.retail_orders where id='o1'")).rows[0].status, "done");
  /* 같은 인터넷에서 서로 다른 손님이 주문: 30건까지 접수, 31번째는 안내. 다른 인터넷은 그대로 접수 */
  const order = async (i, ip) => { await db.query("select set_config('request.headers',$1,false)", [JSON.stringify({ "cf-connecting-ip": ip })]);
    return (await db.query("select public.place_order($1) r", [JSON.stringify({ no: "HN20261231-" + String(i).padStart(6, "0"), name: "시험", phone: "010" + String(10000000 + i), mode: "pickup", items: [it], sub: 30000, total: 30000 })])).rows[0].r; };
  for (let i = 1; i <= 30; i++) assert.equal((await order(i, "203.0.113.5")).code, "ok", i + "번째");
  assert.equal((await order(31, "203.0.113.5")).code, "too_many"); assert.equal((await order(32, "203.0.113.6")).code, "ok"); assert.equal((await order(5, "203.0.113.5")).code, "retry");
  /* 식자재 접수 */
  const bulk = async (role, id, data = { items: [] }, at = "2020-01-01") => { await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ role })]); await db.exec("set role " + role);
    try { await db.query("insert into public.bulk_orders(id,data,status,created_at) values($1,$2,'received',$3)", [id, JSON.stringify(data), at]); return "저장"; } catch (e) { return e.message; } finally { await db.exec("reset role"); } };
  assert.equal(await bulk("anon", "big", { memo: "가".repeat(70000) }), "주문 내용이 너무 길어요");
  for (let i = 0; i < 40; i++) assert.equal(await bulk("anon", "b" + i), "저장"); assert.match(await bulk("anon", "b40"), /몰리고/); assert.equal(await bulk("authenticated", "owner"), "저장");
  assert.equal((await db.query("select count(*)::int c from public.bulk_orders where created_at < '2021-01-01'")).rows[0].c, 1);
  await db.exec(read("db/security/003_order_guards_rollback.sql")); assert.equal(await put({ items: [{ ...it, opt: 7 }] }), "저장"); assert.equal((await db.query("select ip_mode from public.sec_settings")).rows[0].ip_mode, "log");
  console.log("주문 보호 규칙 시험 통과 (두 번 적용, 되돌리기 포함)");
})().catch((e) => { console.error(e); process.exit(1); });
