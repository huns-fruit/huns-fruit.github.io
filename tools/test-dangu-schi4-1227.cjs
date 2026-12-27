// 4번만 별도로 노출하고, 주문 전송 없이 실제 판매/장바구니 코드를 검사한다.
const fs = require("node:fs"), vm = require("node:vm"), a = require("node:assert/strict");
let now;
class Clock extends Date {
  constructor(...args){ super(...(args.length ? args : [now])); }
  static now(){return now;}
}
const at = time => { now = Date.parse("2026-12-"+time+"+09:00"); };
at("27T15:00:00");
const c=vm.createContext({Date:Clock,console,document:{},window:{},location:{search:"",href:"https://test.invalid/"},
  localStorage:{getItem:()=>null},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
for(const f of ["js/core.js","js/catalog.js","js/shop.js"]){
  vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n"),c,{filename:f});
}
const id="strawberry-schi-4-1227", p=c.byId(id), line={pid:id,oi:0,qty:1};
a.equal(c.PRODUCTS.filter(p=>p.name==="스치딸기 4번").length,1);
a.equal(p.origin,"국내산");a.equal(p.unit,"1kg · 1박스");
a.equal(c.IMG[p.img],"assets/img/schi-4-1227.jpg");a.ok(fs.existsSync(c.IMG[p.img]));
for (const overrides of [{},{[id]:{soldout:false,price:15000,priceExplicit:true,priceRevision:"20261129-retail2",stockRevision:"20261129-retail2"}}]){
  c.state.catalog=overrides;
  for(const time of ["27T14:44:59","27T14:45:00","27T15:00:00","27T19:59:59","27T20:00:00","28T10:00:00"]){
    at(time); const on=time>="27T14:45"&&time<"27T20:00";
    c.state.mode="pickup";c.state.cart=[line];c.state.q="";c.state.filter="all";
    a.equal(c.matches(p),on);a.equal(c.dealProducts().includes(p),on);
    a.equal(!c.cartStockIssue(),on);a.equal(c.isPickupOnly(p,0),on);
    a.ok(!c.matches(c.byId("strawberry-schi-3-1223")));
    for(const [index,price] of [25000,22000,19800].entries()){
      a.equal(c.priceOf(c.byId("strawberry-schi-"+(index+1)+"-1226"),0),price);
    }
    if(!on)continue;
    a.equal(c.priceOf(p,0),15000);a.equal(c.payable(),15000);a.equal(c.pickupGap(),5000);
    a.equal(c.timedSaleOf(p).until,"2026-12-27 20:00");
    for(const html of [c.crateHtml(p),c.dealCardHtml(p)]){
      a.ok(html.includes("15,000"));a.ok(html.includes("스치딸기 4번"));
    }
    a.ok(c.cratePhoto(p).includes(c.IMG[p.img]));
    if(time==="27T15:00:00") a.match(c.blockReason(),/5,000/);
    c.state.cart.push({pid:"blueberry-chile-14-3pack-1227",oi:0,qty:1});
    a.equal(c.payable(),24900);a.equal(c.pickupGap(),0);
    if(time==="27T15:00:00") a.equal(c.blockReason(),"");
    c.state.mode="delivery";a.match(c.pickupOnlyIssue(),/스치딸기 4번/);
  }
}
console.log("PASS 4번 1kg 실사진 · 픽업 15,000 · 최소주문 20,000 · 합계 24,900 · 배달 차단 · 20시 자동종료 · 타 상품 보존");
