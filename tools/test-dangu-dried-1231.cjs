// 실제 통신 없이 단구점 새 건대추 두 규격과 곶감 사진, 판매가와 장바구니 확인
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
let time;
class Clock extends Date {constructor(...a){super(...(a.length?a:[time]));}static now(){return time;}}
time=Date.parse("2026-12-31T20:59:59+09:00");
const c=vm.createContext({Date:Clock,console,window:{},document:{querySelector:()=>null},
  localStorage:{getItem:()=>null},location:{search:"",href:"https://test.invalid/"},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
for(const f of ["js/core.js","js/catalog.js","js/shop.js"])
  vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n"),c,{filename:f});
const checks=[
 ["gotgam-b-400g-1231","gotgam-b-400-1231","400g",7900,8500],
 ["gotgam-a-big-8-1231","gotgam-big-8-1231","8알",8900,9900],
 ["gotgam-a-small-20-1231","gotgam-small-20-1231","20알",8900,9900],
 ["jujube-b-1kg-1231","jujube-b-1kg-1231","1kg",3500,3500],
 ["jujube-a-1kg-1231","jujube-a-1kg-1231","1kg",7900,7900]
];
c.state.filter="all";c.state.q="";c.state.catalog={};
for(const [id,img,unit,deal,base] of checks){
 const p=c.byId(id);
 assert.equal(c.PRODUCTS.filter(x=>x.id===id).length,1);
 assert.equal(p.unit,unit); assert.equal(p.origin,"국내산");
 assert.ok(!c.matches(p)); assert.equal(p.price,base);
 const url="assets/img/"+img+".jpg";
 assert.equal(c.IMG[p.img],url);const buf=fs.readFileSync(url);
 assert.equal(buf.readUInt16BE(0),0xffd8);assert.ok(!buf.includes("Exif")&&!buf.includes("xmpmeta"));
 c.state.catalog[id]={price:base,priceExplicit:true,priceRevision:c.PRICE_REVISION,soldout:false,stockRevision:c.PRICE_REVISION};
}
for(const mode of ["delivery","pickup"])for(const [stamp,sale] of [["2026-12-31T21:00:00",1],["2027-01-01T00:00:00",0]]){
 time=Date.parse(stamp+"+09:00"); c.state.mode=mode;c.state.cart=[];
 const corner=c.cornerList().find(o=>o.key==="apple");
 for(const [id,img,unit,deal,base] of checks){
  const p=c.byId(id),want=sale?deal:base;
  assert.ok(c.matches(p)&&corner.items.some(x=>x.id===id),id);
  assert.ok(c.crateHtml(p).includes(c.IMG[p.img]),id);
  if(sale&&deal!==base)assert.ok(c.nightPhoto(p).includes(c.IMG[p.img]));
  assert.equal(c.priceOf(p,0),want,id);
  c.state.cart=[{pid:id,qty:2,oi:0}];assert.equal(c.subtotal(),2*want);assert.ok(!c.cartStockIssue(),id);
 }
}
console.log("PASS 건대추 2종·곶감 3종 실사진 및 배달·포장, 자정 전후 가격과 장바구니");
