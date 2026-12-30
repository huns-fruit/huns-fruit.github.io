// 샤인머스켓 2kg 4수 하루 행사. 가상 한국 시각으로 화면 계산만 확인한다. 네트워크·주문 없음.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
let time=0;
class Clock extends Date { constructor(...a){super(...(a.length?a:[time]));} static now(){return time;} }
const c=vm.createContext({Date:Clock,console,window:{},document:{querySelector:()=>null},localStorage:{getItem:()=>null},
  location:{search:"",href:"https://test.invalid/"},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
for(const f of ["js/core.js","js/catalog.js","js/shop.js"])
  vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n"),c,{filename:f});
const id="shine-normal-2kg-3-1206", p=c.byId(id);
assert.equal(p.unit,"2kg · 4수");
const others={};
for(const items of [{},{[id]:{price:12800,priceExplicit:true,priceRevision:c.PRICE_REVISION,soldout:false}}]) for(const mode of ["delivery","pickup"]){
  c.state.catalog=items;c.state.mode=mode;c.state.filter="all";c.state.q="";
  for(const [t,want] of [["30T10:09:59",12800],["30T10:10:00",7900],["30T15:00:00",7900],["30T21:30:00",7900],["30T23:59:59",7900],["31T00:00:00",12800],["31T10:00:00",12800]]){
    time=Date.parse("2026-12-"+t+"+09:00");
    c.state.cart=[{pid:id,qty:2,oi:0}];
    assert.equal(c.priceOf(p,0),want,t);assert.equal(c.subtotal(),want*2,t);
    assert.ok(!c.isPickupOnly(p,0));assert.ok(!c.timesaleOn(),t);
    const h=c.crateHtml(p);
    assert.ok(h.includes("<strong>"+c.money(want)+"<i>원"),t);
    assert.equal(h.includes("오늘만"),want===7900,t);
    assert.equal(h.includes('<s class="was">12,800원</s>'),want===7900,t);
    for(const o of c.PRODUCTS) if(o.id!==id && !o.opts && t.startsWith("30T")){
      const k=mode+o.id, v=c.priceOf(o,0);
      const night=t>="30T21:00" && c.DANGU1230_DEALS[o.id];
      if(night) assert.equal(v,night[0],o.id+t);
      else if(k in others) assert.equal(v,others[k],o.id+t);
      else others[k]=v;
    }
  }
}
console.log("PASS 샤인머스켓 2kg 4수 10:10~자정 7,900원, 자정 12,800원 복귀, 배달·포장, 다른 상품 가격 그대로");
