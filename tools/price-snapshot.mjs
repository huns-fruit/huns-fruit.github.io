#!/usr/bin/env node
/* tools/price-snapshot.mjs — 서버 가격표(retail_private.price_catalog)를 화면 코드와 맞추는 도구
 *
 * 왜 필요한가
 *   손님이 주문하면 서버(place_order)가 장바구니 가격을 '서버 가격표'와 다시 맞춰 본다.
 *   서버 가격표에 없는 상품이나 기본 가격이 다른 상품이 장바구니에 있으면 주문이 거절된다
 *   ("상품 가격이나 판매 조건이 바뀌었어요").
 *   그래서 js/catalog.js 에 상품을 넣거나 기본 가격을 바꾸면 서버 가격표도 같이 바꿔야 한다.
 *
 * 쓰는 법
 *   node tools/price-snapshot.mjs --check   화면 코드와 마지막으로 만든 서버 가격표(supabase/price-snapshot.json)가
 *                                           같은지 본다. 다르면 무엇이 다른지 보여 주고 실패(1)로 끝난다.
 *   node tools/price-snapshot.mjs --write   supabase/price-snapshot.json 을 새로 쓰고,
 *                                           supabase/migrations/ 에 서버 가격표를 맞추는 SQL 을 만든다.
 *                                           만든 SQL 은 Supabase → SQL Editor 에 붙여 넣어 실행한다.
 *
 * 만드는 값은 손님 화면이 계산하는 규칙과 똑같다 (catalog.js 의 price·opts·판매 기간,
 * PRICE_SUPERSEDE, 손님 화면 CLEARANCE). 사장님 페이지에서 고친 가격은 공용 DB(app_state)에 있어서
 * 이 도구와 관계없이 서버와 화면이 같은 규칙으로 읽는다.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SNAP = path.join(ROOT, "supabase", "price-snapshot.json");
const MIG_DIR = path.join(ROOT, "supabase", "migrations");

function loadCatalog(){
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "catalog.js"), "utf8")
    + "\n;this.__out = {PRODUCTS, PRICE_SUPERSEDE, SALE_DATE, PRICE_REVISION};", ctx);
  return ctx.__out;
}

/* 손님 화면 JS 어딘가의 `var CLEARANCE = {...};` 를 찾아 값만 읽는다 (파일을 나눠도 찾는다) */
function loadClearance(){
  const files = [];
  (function walk(d){
    for (const f of fs.readdirSync(d, { withFileTypes: true })){
      const p = path.join(d, f.name);
      if (f.isDirectory()) walk(p);
      else if (/\.js$/.test(f.name)) files.push(p);
    }
  })(path.join(ROOT, "js"));
  for (const f of files){
    const src = fs.readFileSync(f, "utf8");
    const m = /^var CLEARANCE = (\{[\s\S]*?\n\});/m.exec(src);
    if (m) return vm.runInNewContext("(" + m[1] + ")");
  }
  throw new Error("CLEARANCE 를 찾지 못했어요 (손님 화면 JS 에 `var CLEARANCE = {` 줄이 있어야 해요)");
}

const AVAIL = ["startsOnSale", "endsOnSale", "startsOnDate", "endsOnDate", "availTo"];
function pickAvail(src, dst){
  for (const k of AVAIL) if (src[k] !== undefined && src[k] !== null && src[k] !== false && src[k] !== "") dst[k] = src[k];
  return dst;
}

function build(){
  const { PRODUCTS, PRICE_SUPERSEDE, SALE_DATE, PRICE_REVISION } = loadCatalog();
  const CLEARANCE = loadClearance();
  const products = {};
  const problems = [];
  for (const p of PRODUCTS){
    if (!p || !p.id) continue;
    if (products[p.id]){ problems.push(`상품 id 가 두 번 나와요: ${p.id}`); continue; }
    const e = {};
    if (Array.isArray(p.opts)){
      e.opts = p.opts.map((o, i) => {
        if (!(Number(o.price) > 0)) problems.push(`${p.id} 옵션 ${i} 가격이 없어요`);
        return pickAvail(o, { price: Number(o.price) });
      });
    } else {
      if (!(Number(p.price) > 0)) problems.push(`${p.id} 가격이 없어요`);
      e.price = Number(p.price);
    }
    pickAvail(p, e);
    const s = PRICE_SUPERSEDE[p.id];
    if (s && !p.opts) e.supersede = { was: (Array.isArray(s.was) ? s.was : [s.was]).map(Number), price: Number(s.price) };
    const c = CLEARANCE[p.id];
    if (c && c.from && c.to && Number(c.price) > 0 && !p.opts){
      e.clearance = { from: c.from, to: c.to, price: Number(c.price) };
      if (c.pickupOnly) e.clearance.pickupOnly = true;
    }
    products[p.id] = e;
  }
  for (const id of Object.keys(CLEARANCE)) if (!products[id]) problems.push(`CLEARANCE 에만 있고 상품 목록에 없는 id: ${id}`);
  const sorted = {};
  for (const k of Object.keys(products).sort()) sorted[k] = products[k];
  return { sale_date: SALE_DATE, price_revision: PRICE_REVISION, products: sorted, problems };
}

/* 키 순서와 관계없이 비교한다 */
function canon(v){
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  return JSON.stringify(v);
}
function diff(a, b){
  const out = [];
  if (a.sale_date !== b.sale_date) out.push(`판매 시작일: 서버 ${a.sale_date} → 화면 ${b.sale_date}`);
  if (a.price_revision !== b.price_revision) out.push(`가격 기준판: 서버 ${a.price_revision} → 화면 ${b.price_revision}`);
  const ids = new Set([...Object.keys(a.products || {}), ...Object.keys(b.products || {})]);
  for (const id of [...ids].sort()){
    const x = a.products[id], y = b.products[id];
    if (!x) out.push(`새 상품 (서버 가격표에 없음): ${id} ${JSON.stringify(y)}`);
    else if (!y) continue;   /* 화면에서 지운 옛 상품은 서버에 남겨 둬도 된다 (예전 주문 기록용) */
    else if (canon(x) !== canon(y)) out.push(`바뀜: ${id}\n    서버 ${JSON.stringify(x)}\n    화면 ${JSON.stringify(y)}`);
  }
  return out;
}

function kstStamp(){
  const d = new Date(Date.now() + 9 * 3600000).toISOString();
  return d.slice(0, 10).replace(/-/g, "") + d.slice(11, 19).replace(/:/g, "");
}

const mode = process.argv[2] || "--check";
const now = build();
if (now.problems.length){
  console.error("상품 목록 문제:\n  " + now.problems.join("\n  "));
  process.exit(1);
}
const last = fs.existsSync(SNAP) ? JSON.parse(fs.readFileSync(SNAP, "utf8")) : { products: {} };
const d = diff(last, now);

if (mode === "--check"){
  if (!d.length){ console.log(`✅ 서버 가격표와 화면 상품이 같아요 (${Object.keys(now.products).length}개)`); process.exit(0); }
  console.error("❌ 서버 가격표와 화면 상품이 달라요 — 이대로면 아래 상품이 든 주문이 거절될 수 있어요:\n  " + d.join("\n  "));
  console.error("\n고치는 법: node tools/price-snapshot.mjs --write 로 SQL 을 만들고 Supabase SQL Editor 에서 실행하세요.");
  process.exit(1);
}
if (mode !== "--write"){ console.error("쓰는 법: --check 또는 --write"); process.exit(2); }
if (!d.length){ console.log("바뀐 것이 없어요. SQL 을 만들지 않았어요."); process.exit(0); }

/* 서버에만 있는 옛 상품은 그대로 두고(||), 화면에 있는 상품은 화면 값으로 덮어쓴다 */
const name = `${kstStamp()}_sync_retail_price_snapshot.sql`;
const json = JSON.stringify(now.products, null, 1).replace(/\$catalog\$/g, "");
const sql = `-- 자동 생성: node tools/price-snapshot.mjs --write (${new Date().toISOString()})
-- 서버 가격표를 js/catalog.js · 손님 화면 CLEARANCE 와 맞춘다. 여러 번 실행해도 결과가 같다.
-- 바뀌는 것:
${d.map(x => "--   " + x.split("\n")[0]).join("\n")}
update retail_private.price_catalog
set sale_date = '${now.sale_date}'::date,
    price_revision = '${now.price_revision}',
    products = products || $catalog$
${json}
$catalog$::jsonb
where singleton;
`;
fs.writeFileSync(path.join(MIG_DIR, name), sql);
const { problems, ...save } = now;
fs.writeFileSync(SNAP, JSON.stringify(save, null, 1) + "\n");
console.log(`SQL 을 만들었어요: supabase/migrations/${name}\n바뀐 것 ${d.length}건. Supabase SQL Editor 에 붙여 넣어 실행해 주세요.`);
