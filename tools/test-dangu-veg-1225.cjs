// 실제 주문 없이 손님 화면 및 서버 가격표의 상품별 조건을 대조한다.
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
const rows = [
  ["spinach-1225","시금치","1단",2500,"국내산","veg"],
  ["broccoli-kr-1225","브로콜리","1개",1000,"국내산","veg"],
  ["pear-singo-home-5kg-1225","가정용 신고배","5kg",9900,"국내산","fruit"]
];
const sql = fs.readFileSync("supabase/migrations/20261225005857_dangu_veg_pear_1225.sql","utf8");
const additions = JSON.parse(sql.match(/additions constant jsonb := '([^']+)'/)[1]);
assert.deepEqual(additions,Object.fromEntries(rows.map(([id,,,price])=>[id,price])));
assert.equal(new Set(c.PRODUCTS.map(p=>p.id)).size,c.PRODUCTS.length);
const previous = {
  "spinach":{soldout:true,stock:4,price:1500},
  "broccoli-local":{soldout:true,price:1500},
  "pear-singo-bag-1218":{soldout:false,price:9900}
};
const overrides = Object.fromEntries(Object.entries(additions).map(([id,price])=>
  [id,{price,priceExplicit:true,priceRevision:"20261129-retail2",soldout:false}]));
for (const mode of ["delivery","pickup"]) {
  c.state.mode=mode;
  for (const catalog of [previous,{...previous,...overrides}]) {
    c.state.catalog=catalog;
    c.state.cart=[];
    for (const [id,name,unit,price,origin,cat] of rows) {
      const p=c.byId(id);
      assert.ok(p,id);
      assert.deepEqual([p.name,p.unit,p.price,p.origin],[name,unit,price,origin]);
      c.state.filter=cat;
      c.state.q=name;
      assert.ok(c.matches(p),id+" "+mode);
      c.state.filter="all";
      c.state.q="";
      assert.equal(c.priceOf(p,0),price);
      assert.equal(c.stockOf(p),null);
      const html=c.crateHtml(p);
      for (const text of [name,unit,origin,c.money(price)+"원"].filter(Boolean)) {
        assert.ok(html.replace(/<[^>]+>/g,"").includes(text),id+" "+text);
      }
    }
    for (const [query,wanted] of [["브로코리","broccoli-kr-1225"],["브로콜리","broccoli-kr-1225"],
      ["시금치","spinach-1225"],["신고배 가정용","pear-singo-home-5kg-1225"]]) {
      c.state.q=query;
      // 남해초도 시금치로 검색되므로 품절된 구 상품과 새 상품을 번호로 구분한다.
      const found=c.PRODUCTS.filter(p=>c.matches(p)).map(p=>p.id);
      assert.ok(found.includes(wanted),query);
      assert.ok(!found.includes("spinach") && !found.includes("broccoli-local"),query);
    }
    c.state.q="신고배";
    const oldPear=c.byId("pear-singo-bag-1218");
    assert.ok(c.matches(oldPear) && c.matches(c.byId("pear-singo-home-5kg-1225")));
    assert.equal(oldPear.unit,"1봉지");
    assert.equal(c.priceOf(oldPear,0),9900);
    c.state.q="";
    c.state.cart=rows.map(([pid])=>({pid,qty:1,oi:0}));
    assert.equal(c.cartStockIssue(),"");
    for (const line of c.state.cart) {
      const p=c.byId(line.pid);
      assert.ok(!c.isPickupOnly(p,0),p.name);
      const cartHtml=c.cartRowHtml(line);
      for (const text of [p.name,p.unit,c.money(additions[p.id])+"원"]) {
        assert.ok(cartHtml.includes(text),p.id+" "+text);
      }
    }
    assert.equal(c.subtotal(),13400,mode);
    c.state.cart.push({pid:oldPear.id,qty:1,oi:0});
    assert.equal(c.cartStockIssue(),"");
    assert.equal(c.subtotal(),23300,mode+" 기존 1봉지와 별도 합산");
  }
}
console.log("통과 | 포장·배달 각 13,400원 | 검색·분류·규격·개별 가격·기존 신고배·서버 가격표 일치");
