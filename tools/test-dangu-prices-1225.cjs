// 12/25 가격 수정: 화면 가격과 서버 가격표 대조 (주문 없음)
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const now = Date.parse("2026-12-25T10:00:00+09:00");
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
}
const c = vm.createContext({
  Date:Clock, console, window:{}, document:{}, localStorage:{getItem:()=>null},
  location:{search:"", href:"https://test.invalid/"},
  PurchaseWait:{waiting:()=>false, enabled:()=>true}
});
for (const path of ["js/core.js","js/catalog.js","js/shop.js"]) {
  const source = fs.readFileSync(path,"utf8").replace(/\ninit\(\);\nif \(typeof Business[^\n]+/,"\n");
  vm.runInContext(source,c,{filename:path});
}
const rows = [["perilla","깻잎","1봉지",2000],["sangchu","상추","1봉지",4000],["cucumber-2-1217","백오이","2개",4500],["spinach-1225","시금치","1단",2500],
  ["bomdong-1kg-1225","봄동","1kg",3000],["apple-sinano-gold-1225","시나노골드","1봉",9900],["pear-singo-home-5kg-1225","가정용 신고배","5kg",9900]];
const sql = fs.readFileSync("supabase/migrations/20261225130000_dangu_prices_1225.sql","utf8");
const want = Object.assign({"spinach-1225":2500,"pear-singo-home-5kg-1225":9900}, ...[...sql.matchAll(/(?:changes|additions) constant jsonb := '([^']+)'/g)].map(m=>JSON.parse(m[1])));
assert.deepEqual(want, {...Object.fromEntries(rows.map(r=>[r[0],r[3]]))});
assert.equal(new Set(c.PRODUCTS.map(p=>p.id)).size, c.PRODUCTS.length);
const live = {};
for (const [id,,,price] of rows) live[id] = {price,priceExplicit:true,priceRevision:"20261129-retail2",soldout:false};
for (const mode of ["delivery","pickup"]) for (const catalog of [{}, live]) {
  c.state.mode = mode; c.state.catalog = catalog; c.state.filter = "all"; c.state.cart = [];
  for (const [id,name,unit,price] of rows) {
    const p = c.byId(id); assert.deepEqual([p.name,p.unit],[name,unit]); assert.equal(c.priceOf(p,0),price,id+" "+mode);
    c.state.q = name; assert.ok(c.matches(p),id); const html = c.crateHtml(p).replace(/<[^>]+>/g,""); assert.ok(html.includes(unit)&&html.includes(c.money(price)+"원"),id);
  }
  c.state.q = ""; c.state.cart = rows.map(([pid])=>({pid,qty:1,oi:0}));
  assert.equal(c.cartStockIssue(),""); assert.equal(c.subtotal(),35800);
}
console.log("통과 | 7개 품목 화면 가격·규격·검색·장바구니");
