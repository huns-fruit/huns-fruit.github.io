// 미국산 B급 만다린 2kg 추가. 주문·결제·외부 통신 없는 화면 회귀검사.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const pid="mandarin-us-b-2kg-0102";let stamp=Date.parse("2027-01-02T14:00:00+09:00");
class Clock extends Date {constructor(...a){super(...(a.length?a:[stamp]));}static now(){return stamp;}}
function page(name){
  const nodes={},c=vm.createContext({Date:Clock,console,window:{},document:{querySelector:k=>nodes[k]??={}},
    localStorage:{getItem:()=>null},location:{search:"",href:"https://test.invalid/"},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
  for (const f of ["js/core.js","js/catalog.js","js/"+name+".js"])
    vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n").replace(/\nauthStart\(\);\s*$/,"\n"),c,{filename:f});
  return {c,nodes};
}
const {c}=page("shop"),p=c.byId(pid);
assert.deepEqual([p.name,p.unit,p.origin,p.price,p.stockUnit],["만다린 B급","2kg","미국산",7900,"봉"]);
assert.equal(c.PRODUCTS.filter(x=>x.id===pid).length,1);
assert.ok(fs.statSync(c.IMG[p.img]).size>20000);
const live={[pid]:{price:7900,soldout:false,priceExplicit:true,priceRevision:c.PRICE_REVISION,stockRevision:c.PRICE_REVISION}};
for(const time of ["2027-01-02T14:00:00","2027-01-02T21:00:00","2027-01-03T00:00:00","2027-01-04T10:00:00"]){
  stamp=Date.parse(time+"+09:00");
  for(const mode of ["pickup","delivery"]){
    for(const q of ["만다린","미국산","귤"]){Object.assign(c.state,{mode,catalog:live,filter:"all",q,cart:[]});assert.ok(c.matches(p),q);}
    assert.ok(!c.isSold(p)&&!c.isPickupOnly(p,0));
    const card=c.crateHtml(p);for(const s of ["만다린 B급","2kg","미국산","7,900",c.IMG[p.img]])assert.ok(card.includes(s),s);
    c.state.q="";const corners=c.cornerList().filter(x=>x.items.some(i=>i.id===pid)).map(x=>x.key);
    assert.deepEqual([...corners],["citrus"]);
    c.state.cart=[{pid,qty:3,oi:0}];assert.equal(c.subtotal(),23700);assert.ok(!c.cartStockIssue());
  }
}
const sql=fs.readFileSync("supabase/migrations/20270102140000_dangu_mandarin_us_b_2kg.sql","utf8");
assert.ok(sql.includes("'"+pid+"'")&&sql.includes(":= 7900")&&!/hobak|35000/.test(sql));
console.log("PASS: 미국산 만다린 B급 2kg 7,900원 · 배달·포장 · 귤 코너 한 곳 · 3봉 23,700원");
