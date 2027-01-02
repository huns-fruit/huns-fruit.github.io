// 제주산 흙당근 1kg 판매 재개. 주문·결제·외부 통신 없는 화면 회귀검사.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const pid="carrot-1kg-1202";let stamp=Date.parse("2027-01-02T11:00:00+09:00");
class Clock extends Date {constructor(...a){super(...(a.length?a:[stamp]));}static now(){return stamp;}}
function page(name){
  const nodes={},c=vm.createContext({Date:Clock,console,window:{},document:{querySelector:k=>nodes[k]??={}},
    localStorage:{getItem:()=>null},location:{search:"",href:"https://test.invalid/"},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
  for (const f of ["js/core.js","js/catalog.js","js/"+name+".js"])
    vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n").replace(/\nauthStart\(\);\s*$/,"\n"),c,{filename:f});
  return {c,nodes};
}
const {c}=page("shop"),p=c.byId(pid);
assert.deepEqual([p.name,p.unit,p.origin,p.price,p.img],["흙당근","1kg","제주산",2000,"heukCarrot0102"]);
assert.ok(fs.statSync(c.IMG[p.img]).size>20000);assert.equal(c.byId("carrot").img,"carrot");
assert.equal(c.PRODUCTS.filter(x=>x.id===pid).length,1);
assert.equal(c.PRODUCTS.filter(x=>x.origin==="제주산"&&/당근/.test(x.name)).length,1);
const item=sold=>({[pid]:{price:2000,soldout:sold,priceExplicit:true,priceRevision:c.PRICE_REVISION,stockRevision:c.PRICE_REVISION}});
for(const time of ["2027-01-02T11:00:00","2027-01-02T21:00:00","2027-01-03T00:00:00","2027-01-04T10:00:00"]){
  stamp=Date.parse(time+"+09:00");
  for(const mode of ["pickup","delivery"]){
    Object.assign(c.state,{mode,catalog:item(true),filter:"all",q:"당근",cart:[]});
    assert.ok(c.isSold(p));
    Object.assign(c.state,{catalog:item(false)});
    assert.ok(c.matches(p)&&!c.isSold(p)&&!c.isPickupOnly(p,0),time+mode);
    const card=c.crateHtml(p);
    for(const s of ["흙당근","1kg","제주산","2,000",c.IMG.heukCarrot0102])assert.ok(card.includes(s),s);
    c.state.cart=[{pid,qty:10,oi:0}];assert.equal(c.subtotal(),20000);assert.ok(!c.cartStockIssue());
  }
}
const sql=fs.readFileSync("supabase/migrations/20270102110000_dangu_carrot_on.sql","utf8");
assert.ok(sql.includes("'"+pid+"'")&&!/DELETE|price_catalog SET/i.test(sql));
console.log("PASS: 제주산 흙당근 1kg 2,000원 · 품절 때 숨김 · 켜면 배달·포장 모두 표시 · 10봉 20,000원");
