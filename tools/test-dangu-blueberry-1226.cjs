// 실제 고객 화면 코드를 가상 시계로 실행한다. 네트워크와 주문 전송은 사용하지 않는다.
const fs = require("node:fs"), vm = require("node:vm"), a = require("node:assert/strict");
let now = Date.parse("2026-12-26T15:00:00+09:00");
class Clock extends Date {
  constructor(...args){ super(...(args.length ? args : [now])); }
  static now(){return now;}
}
const c=vm.createContext({Date:Clock,console,document:{},window:{},location:{search:"",href:"https://test.invalid/"},
  localStorage:{getItem:()=>null},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
for (const f of ["js/core.js","js/catalog.js","js/shop.js"]){
  vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n"),c,{filename:f});
}
const id="blueberry-chile-14-3pack-1226", p=c.byId(id), one=c.byId("blueberry-chile-14-1220");
const sql=fs.readFileSync("supabase/migrations/20261226055123_dangu_blueberry_3pack_1226.sql","utf8");
const rule=JSON.parse(sql.match(/rule constant jsonb := '([^']+)'/)[1]);
a.ok(sql.includes("'"+id+"'"));
a.deepEqual([p.price,p.unit,p.origin,p.retailAvailableFrom,p.availTo],[rule.price,"3팩","칠레산",rule.retailAvailableFrom,rule.availTo]);
a.deepEqual([rule.clearance.from,rule.clearance.to,rule.clearance.price],[p.retailAvailableFrom,p.availTo,9900]);
a.equal(new Set(c.PRODUCTS.map(x=>x.id)).size,c.PRODUCTS.length);
a.ok(fs.existsSync(c.IMG[p.img].split("?")[0]));
const overrides={[id]:{price:9900,priceRevision:"20261129-retail2",stockRevision:"20261129-retail2",soldout:false,priceExplicit:true}};
for(const mode of ["pickup","delivery"]) for(const cat of [{},overrides]){
  c.state.mode=mode;
  c.state.catalog=cat;
  for(const [time,active] of [["26T14:44:59",false],["26T14:45:00",true],["26T19:59:59",true],["26T20:00:00",false],["26T21:00:00",false],["27T00:00:00",false]]){
    now=Date.parse("2026-12-"+time+"+09:00");
    c.state.cart=[{pid:id,oi:0,qty:1}];
    c.state.q="블루베리"; c.state.filter="fruit";
    a.equal(c.matches(p),active,time);
    a.equal(c.dealProducts().includes(p),active,time);
    a.equal(c.isSold(p),!active);
    a.equal(c.clearanceKey().includes(id),active);
    a.equal(c.timedSaleOf(p)?.price,active?9900:undefined);
    a.equal(c.cartStockIssue()==="",active,time);
    a.equal(c.priceOf(one,0),time.startsWith("26")?4000:5000);
    a.equal(c.priceOf(c.byId("blueberry-chile-19-1220"),0),5500);
    a.equal(c.matches(c.byId("blueberry-chile-14-3pack-1225")),false);
    if(!active)continue;
    a.equal(c.payable(),9900);
    a.ok(c.cartRowHtml(c.state.cart[0]).includes("9,900원"));
    for(const html of [c.crateHtml(p),c.dealCardHtml(p)]){
      const s=html.replace(/<[^>]+>/g,"");
      for(const text of ["블루베리 14mm 3팩","칠레산","9,900원","오늘 20시까지"])a.ok(s.includes(text),text);
    }
    c.state.cart[0].qty=2;
    a.equal(c.subtotal(),19800);a.equal(c.payable(),19800);
    c.state.cart.push({pid:one.id,oi:0,qty:1});
    a.equal(c.payable(),23800);
  }
}
console.log("PASS 14mm 3팩 9,900원 · 두 세트 19,800원 · 단품 추가 23,800원 · 포장/배달 · 마감 및 재개장 차단 · 기존 가격 유지");
