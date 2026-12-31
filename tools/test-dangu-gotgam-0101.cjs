// 단구점 곶감 변경. 주문·결제·외부 통신 없는 화면 회귀검사.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const from="gotgam-a-small-20-1231",to="gotgam-a-small-15-0101";
let stamp=Date.parse("2027-01-01T07:44:59+09:00");
class Clock extends Date {constructor(...a){super(...(a.length?a:[stamp]));}static now(){return stamp;}}
function page(name){
  const nodes={},c=vm.createContext({Date:Clock,console,window:{},document:{querySelector:k=>nodes[k]??={}},
    localStorage:{getItem:()=>null},location:{search:"",href:"https://test.invalid/"},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
  for (const f of ["js/core.js","js/catalog.js","js/"+name+".js"])
    vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n").replace(/\nauthStart\(\);\s*$/,"\n"),c,{filename:f});
  return {c,nodes};
}
const bigOld="gotgam-a-big-8-1231",bigNew="gotgam-a-big-11-0101";
const {c}=page("shop");
const old=c.byId(from),p=c.byId(to);
assert.equal(old.unit,"20알");assert.equal(old.price,9900);assert.ok(c.productAvailable(old)&&!c.productAvailable(p));
assert.deepEqual([p.name,p.unit,p.origin,p.price,p.img,p.stockUnit],[old.name,"15알","국내산",7900,old.img,"팩"]);
assert.equal(c.PRODUCTS.filter(x=>x.id===to).length,1);
const live={[from]:{price:9900,priceExplicit:true,soldout:true,stockRevision:c.PRICE_REVISION},
  [bigOld]:{price:9900,priceExplicit:true,soldout:true,stockRevision:c.PRICE_REVISION},
  [bigNew]:{price:12800,priceExplicit:true,soldout:false,stockRevision:c.PRICE_REVISION},
  [to]:{price:7900,priceExplicit:true,soldout:false,stockRevision:c.PRICE_REVISION}};
for(const time of ["2027-01-01T07:50:00","2027-01-01T10:00:00","2027-01-01T21:00:00","2027-01-02T00:00:00"]){
  stamp=Date.parse(time+"+09:00");
  for(const mode of ["pickup","delivery"])for(const items of [{},live]){
    Object.assign(c.state,{mode,catalog:items,filter:"all",q:"",cart:[]});
    assert.ok(!c.matches(old)&&c.matches(p));assert.ok(!c.isSold(p));
    const card=c.crateHtml(p);
    assert.ok(card.includes("15알")&&card.includes("7,900")&&!card.includes("20알")&&card.includes(c.IMG[p.img]));
    assert.equal(c.priceOf(p,0),7900);const big=c.byId(bigNew),prev=c.byId(bigOld);
    assert.equal(prev.unit,"8알");assert.equal(prev.price,9900);
    assert.ok(!c.matches(prev)&&c.matches(big)&&!c.isSold(big));
    assert.deepEqual([big.name,big.unit,big.origin,big.img,c.priceOf(big,0)],[prev.name,"11알","국내산",prev.img,12800]);
    const card2=c.crateHtml(big);
    assert.ok(card2.includes("11알")&&card2.includes("12,800")&&!card2.includes("8알")&&card2.includes(c.IMG[big.img]));
    c.state.cart=[{pid:bigNew,qty:1,oi:0},{pid:to,qty:1,oi:0}];assert.equal(c.subtotal(),20700);assert.ok(!c.cartStockIssue());
    c.state.cart=[{pid:bigOld,qty:1,oi:0}];assert.ok(c.cartStockIssue());
    assert.equal(c.priceOf(c.byId("gotgam-b-400g-1231"),0),8500);
    assert.equal(c.priceOf(c.byId("bangeonsi-a-big-1231"),0),9900);
    c.state.cart=[{pid:to,qty:2,oi:0}];assert.equal(c.subtotal(),15800);assert.ok(!c.cartStockIssue());
    c.state.cart=[{pid:from,qty:1,oi:0}];assert.ok(c.cartStockIssue());
  }
}
const {c:a,nodes}=page("admin");a.state.catalog=live;a.state.q="곶감";a.renderProducts();
const html=nodes["#prodList"].innerHTML;
assert.ok(html.includes(to)&&html.includes("15알")&&!html.includes(from));assert.equal(a.effPrice(a.byId(to),0),7900);
assert.ok(html.includes(bigNew)&&html.includes("11알")&&!html.includes(bigOld));assert.equal(a.effPrice(a.byId(bigNew),0),12800);
console.log("PASS: 작은 알 15알 7900 / 큰 알 11알 12800 / 합계 20700 / 포장·배달·관리자 / 이전 규격 차단 / B급·반건시 유지");
