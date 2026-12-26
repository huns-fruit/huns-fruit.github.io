// 실제 결제, 주문 또는 재고 변경 없이 상품 카드와 장바구니를 검사한다.
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const now = Date.parse("2026-12-26T10:10:00+09:00");
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
}
const c = vm.createContext({
  Date:Clock, console, window:{}, document:{}, localStorage:{getItem:()=>null},
  location:{search:"",href:"https://test.invalid/"},
  PurchaseWait:{waiting:()=>false,enabled:()=>true}
});
for(const path of ["js/core.js","js/catalog.js","js/shop.js"]){
  const source = fs.readFileSync(path,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n");
  vm.runInContext(source,c,{filename:path});
}
const tomato = "tomato-bag-1226", fruit = "daebong-10-1214";
assert.equal(new Set(c.PRODUCTS.map(x=>x.id)).size,c.PRODUCTS.length);
assert.equal(c.PRODUCTS.filter(p=>p.name.includes("대봉")&&p.unit==="10개").length,1);
assert.equal(c.PRODUCTS.filter(p=>p.name==="토마토"&&p.unit==="1봉").length,1);
assert.equal(c.byId("cherry-tomato-1pack-1226").price,4500);
assert.equal(c.byId("tomato-lee-5kg-1204").img,"tomato");
assert.equal(c.byId("daebong-a-4kg-1204").img,"daebong");
const rev = "20261129-retail2";
c.state.catalog={[fruit]:{soldout:true,stockRevision:rev}};
assert.ok(c.isSold(c.byId(fruit)));
c.state.catalog={
  [fruit]:{soldout:false,stockRevision:rev},
  [tomato]:{soldout:false,stockRevision:rev,priceRevision:rev,priceExplicit:true,price:4000}
};
for(const mode of ["pickup","delivery"]){
  c.state.mode=mode;
  c.state.cart=[];
  for(const [pid,name,unit,price,file] of [
    [tomato,"토마토","1봉",4000,"tomato-bag-1226.jpg"],
    [fruit,"대봉감","10개",7900,"daebong-10-1226.jpg"]]){
    const p=c.byId(pid);
    assert.deepEqual([p.name,p.origin,p.unit,c.priceOf(p,0)],[name,"국내산",unit,price]);
    assert.equal(c.IMG[p.img],"assets/img/"+file);
    assert.ok(fs.existsSync(c.IMG[p.img]));
    assert.ok(!c.isSold(p)&&!c.isPickupOnly(p,0));
    for(const filter of ["all","fruit","deal"]){
      c.state.filter=filter;
      c.state.q=name;
      assert.ok(c.matches(p),pid+" "+filter);
    }
    const html=c.crateHtml(p);
    assert.ok(html.includes('src="'+c.IMG[p.img]+'"'));
    for(const text of [name,unit,"국내산",c.money(price)+"원"]){
      assert.ok(html.replace(/<[^>]*>/g,"").includes(text),pid+" "+text);
    }
    const line={pid,qty:1,oi:0};
    c.state.cart.push(line);
    assert.ok(c.cartRowHtml(line).includes(c.money(price)+"원"));
  }
  assert.equal(c.cartStockIssue(),"");
  assert.equal(c.subtotal(),11900);
}
console.log("통과 | 토마토 1봉 4,000원 · 대봉감 10개 7,900원 | 포장·배달 합계 11,900원 | 실물 사진, 검색, 품절 해제, 기존 규격");
