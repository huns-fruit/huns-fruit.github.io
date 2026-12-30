// 실제 고객 화면을 가상 한국 시각으로 실행한다. 네트워크나 주문 전송 없음.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
let time=Date.parse("2026-12-29T19:59:59+09:00");
class Clock extends Date {
  constructor(...args){super(...(args.length ? args : [time]));}
  static now(){return time;}
}
const sec={};
const c=vm.createContext({Date:Clock,console,window:{},document:{querySelector:key=>key==="#nightSec"?sec:null},
  localStorage:{getItem:()=>null},location:{search:"",href:"https://test.invalid/"},
  PurchaseWait:{waiting:()=>false,enabled:()=>true}});
for(const f of ["js/core.js","js/catalog.js","js/shop.js"]){
  vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n"),c,{filename:f});
}
// [상품번호, 정상가, 밤 9시부터 자정까지의 가격]. 같은 품목의 다른 용량은 제외한다.
const plan=[
  ["strawberry-schi-23-1228",19800,17000],
  ["strawberry-schi-45-1223",15000,12800],
  ["strawberry-shushu-34-1217",14800,13800],
  ["strawberry-hongcheon-35-1227",12800,9900],
  ["strawberry-event-34-fresh-1227",9900,9000],
  ["strawberry-event-35-fresh-1227",7900,6900],
  ["tangerine-ozbe-s-1228",35000,29800],
  ["tangerine-ozbe-m-1228",29800,28000],
  ["tangerine-haetbit-s-5kg-1215",25000,23000],
  ["tangerine-high-brix-m-1207",22800,19800],
  ["tangerine-seogwipo-s",16800,14800],
  ["tangerine-gyullo-m-1225",16800,13800],
  ["tangerine-good-2l-1227",7900,7500],
  ["yanggu-apple-2kg-1216",15000,13800],
  ["apple-home-15-1228",9900,7900],
  ["pear-singo-bag-1218",9900,7900],
  ["apple-20-deal-1228",7900,6900],
  ["shine-normal-2kg-3-1206",12800,7900],
  ["greenkiwi",6900,5000],
  ["pineapple",7000,6000],
  ["perilla",3000],
  ["chungju-honey-3kg-1229",15000,13800],
  ["chungju-honey-sweet-potato-upper-10kg-1211",38000,35000]
];
const retired=["strawberry-schi-1-1226","daebong-10-1214","pear-chuhwang-1218"];
const sql=fs.readFileSync("supabase/migrations/20261229104059_dangu_night_1229.sql","utf8");
const rows=JSON.parse(sql.match(/plan constant jsonb := '([^']+)'/)[1]);
assert.deepEqual(rows.filter(r=>!r.retire).map(r=>[r.id,r.base,...(r.deal?[r.deal]:[])]),plan);
assert.deepEqual(rows.filter(r=>r.retire).map(r=>r.id),retired);
assert.equal(new Set(c.PRODUCTS.map(p=>p.id)).size,c.PRODUCTS.length);
assert.equal(plan.length,23);
c.state.filter="all";c.state.q="";
for(const id of retired) assert.ok(c.matches(c.byId(id)),id);
assert.equal(c.priceOf(c.byId("perilla"),0),2000);
assert.equal(c.priceOf(c.byId("strawberry-event-34-fresh-1227"),0),11800);
assert.equal(c.byId("shine-normal-2kg-3-1206").unit,"2kg · 4수");
assert.equal(c.byId("apple-home-15-1228").unit,"10개");
assert.equal(c.byId("pear-singo-bag-1218").unit,"1봉지");
assert.equal(c.byId("greenkiwi").unit,"20알");
const fixture=Object.fromEntries(plan.map(([id,price])=>[id,{price,priceExplicit:true,priceRevision:c.PRICE_REVISION,soldout:false}]));
const catalogs=[{},fixture];
if(process.argv[2]) catalogs.push(JSON.parse(fs.readFileSync(process.argv[2],"utf8")).items);
for(const items of catalogs) for(const mode of ["delivery","pickup"]){
  c.state.catalog=items;c.state.mode=mode;
  for(const [stamp,night] of [["29T20:00:00",false],["29T20:59:59",false],["29T21:00:00",true],
    ["29T23:59:59",true],["30T00:00:00",false],["30T10:00:00",false],["30T21:00:00",false]]){
    time=Date.parse("2026-12-"+stamp+"+09:00");
    c.state.cart=[];
    assert.equal(c.orderPaused(),stamp.startsWith("29T20"),stamp);
    c.renderNight();
    assert.equal(sec.hidden,!night);
    assert.equal((sec.innerHTML.match(/<article /g)||[]).length,night?22:0);
    assert.equal((sec.innerHTML.match(/class="dcard nrow nline"/g)||[]).length,night?7:0);
    for(const [id,base,deal] of plan){
      const p=c.byId(id), shine=stamp>="30T10:10"&&id==="shine-normal-2kg-3-1206", want=shine?7900:(night && deal)||base;   /* 12/30 샤인머스켓 하루 행사 */
      assert.ok(c.matches(p),id);assert.ok(!c.isPickupOnly(p,0),id);
      assert.equal(c.priceOf(p,0),want,id+" "+mode+" "+stamp);
      assert.equal(c.timedSaleOf(p)?.price,shine?7900:night?deal:undefined,id);
      assert.ok(c.crateHtml(p).includes("<strong>"+c.money(want)+"<i>원"),id);
      const inNight=night&&!!deal;
      assert.equal(sec.innerHTML.includes('data-id="'+id+'"'),inNight,id);
      if(inNight){
        assert.equal(c.clearanceOf(id).was,base,id);
        assert.ok(c.nightPriceHtml(p).includes("<b>"+c.money(want)+"원</b>"),id);
      }
      const line={pid:id,qty:1,oi:0};
      c.state.cart=[line];
      assert.equal(c.subtotal(),want,id);
      assert.ok(!c.cartStockIssue(),id);
      assert.ok(c.cartRowHtml(line).includes("<b>"+c.money(want)+"원</b>"),id);
    }
    for(const id of retired){
      assert.ok(!c.matches(c.byId(id)),id);
      c.state.cart=[{pid:id,oi:0,qty:1}];assert.ok(c.cartStockIssue(),id);
    }
    for(const [id,base] of [["pear-singo-home-5kg-1225",9900],["shine-normal-4kg-6-1206",28000],["hobak-goguma-10kg-1229",35000]]){
      assert.equal(c.priceOf(c.byId(id),0),base,id);
      assert.ok(!c.danguNightDeal(id),id);
    }
    c.state.cart=plan.map(([pid])=>({pid,qty:1,oi:0}));
    assert.equal(c.subtotal(),plan.reduce((s,[,base,deal])=>s+((night&&deal)||base),0)-(stamp>="30T10:10"?4900:0));
    assert.ok(!c.pickupOnlyIssue());
    if(stamp.startsWith("29T20")) assert.match(c.blockReason(),/오후 9시/);
    if(night) assert.equal(c.blockReason(),"");
  }
}
console.log("PASS 12/29 배달·포장, 밤 특가 22개·자정 복귀, 3개 판매 종료, 깻잎 정상가, 다른 규격과 장바구니 확인");
