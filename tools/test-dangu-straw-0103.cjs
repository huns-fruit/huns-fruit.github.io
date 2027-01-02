// 단구점 1월 3일 딸기 행사. 주문·결제·외부 통신 없는 화면 회귀검사.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
let stamp=Date.parse("2027-01-02T21:00:00+09:00");
class Clock extends Date {constructor(...a){super(...(a.length?a:[stamp]));}static now(){return stamp;}}
function page(name){
  const nodes={},c=vm.createContext({Date:Clock,console,window:{},document:{querySelector:k=>nodes[k]??={}},
    localStorage:{getItem:()=>null},location:{search:"",href:"https://test.invalid/"},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
  for (const f of ["js/core.js","js/catalog.js","js/"+name+".js"])
    vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n").replace(/\nauthStart\(\);\s*$/,"\n"),c,{filename:f});
  return c;
}
const sql=fs.readFileSync("supabase/migrations/20270102201500_dangu_strawberry_0103.sql","utf8");
const plan=JSON.parse(sql.match(/plan constant jsonb := '(\[[\s\S]*?\])'/)[1]);
const want={"strawberry-schi-12-0103":[20000,8,"스치딸기 1~2번","1kg"],"strawberry-schi-3-0103":[15000,85,"스치딸기 3번","1kg"],
  "strawberry-schi-45-0103":[7900,90,"스치딸기 4~5번","1kg"],"strawberry-event-35-0103":[8900,60,"행사 딸기 3×5","500g · 1팩"],
  "strawberry-event-34-0103":[11800,40,"행사 딸기 3×4","500g · 1팩"]};
const c=page("shop"),rev=c.PRICE_REVISION,live={};
for(const x of plan) live[x.id]=x.prev?{price:x.prev,soldout:true,priceExplicit:true,priceRevision:rev,stockRevision:rev}
  :{price:x.base,stock:x.stock,soldout:false,priceExplicit:true,priceRevision:rev,stockRevision:rev};
const straw=()=>c.PRODUCTS.filter(p=>c.isStrawberryProduct(p)&&!c.isSold(p)).map(p=>p.id).sort();
const others=()=>c.PRODUCTS.filter(p=>!c.isStrawberryProduct(p)).map(p=>p.id+":"+c.isSold(p)+":"+c.priceOf(p,0)).join();
for(const mode of ["pickup","delivery"]) for(const [time,on] of [["2027-01-02T20:59:59",0],["2027-01-02T21:00:00",1],["2027-01-03T00:00:00",1],["2027-01-03T19:59:59",1],["2027-01-03T20:00:00",0],["2027-01-04T10:00:00",0]]){
  stamp=Date.parse(time+"+09:00");Object.assign(c.state,{mode,catalog:live,filter:"all",q:"",cart:[]});
  const ids=straw().filter(id=>want[id]||live[id]);
  assert.deepEqual([...ids],on?Object.keys(want).sort():[],time);
  if(!on) continue;
  for(const [id,[price,stock,name,unit]] of Object.entries(want)){
    const p=c.byId(id),s=plan.find(x=>x.id===id);
    assert.deepEqual([c.priceOf(p,0),c.stockOf(p),p.name,p.unit,s.deal||s.base,s.stock,p.stock],[price,stock,name,unit,price,stock,stock]);
    const card=c.crateHtml(p);for(const t of [name,price.toLocaleString("en-US"),"일요일 털이"])assert.ok(card.includes(t),t);
    assert.equal(/class="was">22,800/.test(card),id==="strawberry-schi-12-0103");assert.ok(!/포장하면/.test(card));
    c.state.cart=[{pid:id,qty:stock,oi:0}];assert.ok(!c.cartStockIssue());assert.equal(c.subtotal(),price*stock);
    c.state.cart=[{pid:id,qty:stock+1,oi:0}];assert.ok(c.cartStockIssue(),id+" 수량 초과");
    Object.assign(c.state,{cart:[],catalog:{...live,[id]:{...live[id],stock:0}}});assert.ok(c.isSold(p));c.state.catalog=live;
  }
}
console.log("PASS 행사 딸기 5개 가격·수량·시간, 기존 5개 종료. 시험 자료 밖 딸기:",(stamp=Date.parse("2027-01-02T21:00:00+09:00"),straw().filter(id=>!want[id]).join()||"없음"));
module.exports={page,others};
