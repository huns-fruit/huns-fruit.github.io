// 실제 고객 화면을 가상 한국 시각으로 실행한다. 네트워크나 주문 전송 없음.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
let time=Date.parse("2026-12-28T19:59:59+09:00");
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
// 별도로 고정한 12/28 가격표를 화면, 장바구니, 서버 적용 목록과 대조한다.
const plan=[
  ["strawberry-schi-1-1226",19800],
  ["strawberry-schi-23-1228",19800,18800],
  ["strawberry-schi-45-1223",15000,12800],
  ["strawberry-event-34-fresh-1227",11800,9900],
  ["strawberry-hongcheon-35-1227",12800,11800],
  ["strawberry-event-35-fresh-1227",7900,7500],
  ["tangerine-seogwipo-s",16800,14800],
  ["tangerine-gyullo-m-1225",16800,13800],
  ["tangerine-ozbe-s-1228",35000,32000],
  ["tangerine-ozbe-m-1228",29800,28800],
  ["apple-20-deal-1228",7900,6900],
  ["apple-home-15-1228",7900],
  ["greenkiwi-125-1228",35000,25000]
];
const retired=["strawberry-schi-2-1226","strawberry-schi-3-1226","strawberry-3x5",
  "strawberry-nonsan-45-1227","tangerine-seogwipo-m","apple-15-1218"];
const sql=fs.readFileSync("supabase/migrations/20261228110000_dangu_night_1228.sql","utf8");
const rows=JSON.parse(sql.match(/plan constant jsonb := '([^']+)'/)[1]);
assert.deepEqual(rows.map(r=>[r.id,r.base,...(r.deal?[r.deal]:[])]),plan);
assert.equal(new Set(c.PRODUCTS.map(p=>p.id)).size,c.PRODUCTS.length);
c.state.filter="all";c.state.q="";
for(const {id,prev} of rows) if (!prev) assert.ok(!c.matches(c.byId(id)),id);
assert.equal(c.byId("strawberry-schi-1-1226").price,25000);
assert.match(c.byId("strawberry-event-34-fresh-1227").name,/새입고/);
assert.ok(c.matches(c.byId("strawberry-schi-3-1226")));
const fixture=Object.fromEntries(plan.map(([id,price])=>[id,{price,priceExplicit:true,priceRevision:c.PRICE_REVISION,soldout:false}]));
const limited="strawberry-nonsan-45-limited-1228";
const limitedSQL=fs.readFileSync("supabase/migrations/20261228110400_dangu_nonsan20_1228.sql","utf8");
assert.equal(limitedSQL.match(/pid constant text := '([^']+)'/)[1],limited);
assert.match(limitedSQL,/units constant int := 20;/);
assert.match(limitedSQL,/price constant int := 6900;/);
fixture[limited]={price:6900,priceExplicit:true,stock:20,soldout:false};
const catalogs=[{},fixture];
if(process.argv[2]) catalogs.push(JSON.parse(fs.readFileSync(process.argv[2],"utf8")).items);
for(const items of catalogs) for(const mode of ["delivery","pickup"]){
  c.state.catalog=items;c.state.mode=mode;
  for(const [stamp,night] of [["28T20:00:00",false],["28T20:59:59",false],["28T21:00:00",true],
    ["28T23:59:59",true],["29T00:00:00",false],["29T10:00:00",false],["29T19:59:59",false]]){
    time=Date.parse("2026-12-"+stamp+"+09:00");
    c.state.cart=[];
    assert.equal(c.orderPaused(),stamp.startsWith("28T20"),stamp);
    c.renderNight();
    assert.equal(sec.hidden,!night);
    assert.equal((sec.innerHTML.match(/<article /g)||[]).length,night?12:0);
    const pack=c.byId(limited);
    assert.equal(c.matches(pack),night);
    assert.equal(sec.innerHTML.includes('data-id="'+limited+'"'),night);
    c.state.cart=[{pid:limited,oi:0,qty:1}];
    if (night){
      assert.equal(c.subtotal(),6900);assert.ok(!c.pickupOnlyIssue());
      assert.equal(c.timedSaleOf(pack).price,6900);
      assert.equal(c.stockOf(pack),20);
      assert.match(sec.innerHTML,/20팩 남음/);
      assert.equal(c.PRODUCTS.filter(p=>c.matches(p)&&p.name==="논산 딸기 4×5").length,1);
      c.state.cart[0].qty=20;assert.equal(c.cartStockIssue(),"");assert.equal(c.subtotal(),138000);
      c.state.cart[0].qty=21;assert.ok(c.cartStockIssue());
      c.state.catalog={...items,[limited]:{stock:1,soldout:false}};
      c.state.cart[0].qty=2;assert.ok(c.cartStockIssue());
      c.state.cart[0].qty=1;assert.equal(c.cartStockIssue(),"");assert.match(c.stockBadgeHtml(pack),/1팩 남음/);
      c.state.catalog[limited].stock=0;c.renderNight();
      assert.ok(!c.matches(pack));assert.ok(c.cartStockIssue());
      assert.ok(!sec.innerHTML.includes('data-id="'+limited+'"'));
      c.state.catalog=items;
    } else {
      assert.ok(c.cartStockIssue());
      assert.ok(!c.timedSaleOf(pack));
    }
    c.state.cart=[];
    assert.equal((sec.innerHTML.match(/강력추천/g)||[]).length,night?2:0);
    assert.doesNotMatch(sec.innerHTML,/새입고|\[재고\]/);
    for (const p of c.PRODUCTS.filter(p=>c.productAvailable(p)&&p.name.includes("딸기"))){
      assert.doesNotMatch([p.name,p.tags,p.badges].join(" "),/새입고|재고|새제품/,p.id);
    }
    for(const [id,base,deal] of plan){
      const p=c.byId(id), want=(night && deal)||base;
      assert.ok(c.matches(p),id); assert.ok(!c.isPickupOnly(p,0),id);
      assert.equal(c.priceOf(p,0),want,id);
      assert.equal(c.timedSaleOf(p)?.price,night?deal:undefined,id);
      const html=c.crateHtml(p);
      assert.doesNotMatch(html,/새입고|\[재고\]/);
      assert.ok(html.includes("<strong>"+c.money(want)+"<i>원"),id);
      if(id.includes("ozbe")) assert.match(html,/강력추천/);
      if(night && deal){
        assert.ok(sec.innerHTML.includes('data-id="'+id+'"'),id);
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
    assert.equal(c.byId("strawberry-schi-23-1228").name,"스치딸기 2~3번");
    assert.equal(c.byId("greenkiwi-125-1228").unit,"10kg · 125과");
    assert.equal(c.byId("apple-20-deal-1228").origin,"국내산");
    assert.equal(c.byId("apple-20-deal-1228").name,"부사사과 [미색]");
    // 12/29 오전부터 같은 상품번호의 표시 규격은 경산사과 10개다.
    assert.equal(c.byId("apple-home-15-1228").unit,"10개");
    assert.equal(c.priceOf(c.byId("kiwi-green-premium-1218"),0),28000);
    assert.equal(c.priceOf(c.byId("egg-large-20261125"),0),5000);
    c.state.cart=plan.map(([pid])=>({pid,qty:1,oi:0}));
    assert.equal(c.subtotal(),plan.reduce((s,[,base,deal])=>s+((night&&deal)||base),0));
    assert.ok(!c.pickupOnlyIssue());
    if(stamp.startsWith("28T20")) assert.match(c.blockReason(),/오후 9시/);
    if(night) assert.equal(c.blockReason(),"");
  }
  // 다음날 21시에는 12/29 행사가 따로 있어도 12/28 한정 상품은 다시 열리지 않는다.
  time=Date.parse("2026-12-29T21:00:00+09:00");
  assert.notEqual(c.danguNightDeals(),c.DANGU1228_DEALS);
  assert.ok(!c.matches(c.byId(limited)));
  assert.ok(!c.timedSaleOf(c.byId(limited)));
}
console.log("PASS 12/28 밤 행사 12종, 논산 4×5 양쪽 합계 20팩, 21팩 차단, 품절·자정 판매 종료, 다음 날 미반복");
