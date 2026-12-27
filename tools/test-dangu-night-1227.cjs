// 실제 고객 화면을 가상 한국 시각으로 실행한다. 네트워크나 주문 전송 없음.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
let time=Date.parse("2026-12-27T19:59:59+09:00");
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
// 상품 번호, 일반가, 한시 할인가. 재고와 새입고는 가격이 같아도 따로 센다.
const plan=[
  ["strawberry-schi-1-1226",25000,22000],
  ["strawberry-schi-2-1226",22000,20000],
  ["strawberry-schi-3-1226",19800,18800],
  ["strawberry-schi-45-1223",15000,13800],
  ["strawberry-chungju-yuntaek-seokyeong-1210",11800,7900],
  ["strawberry-3x5",7900,7900],
  ["strawberry-event-35-fresh-1227",9900,8500],
  ["strawberry-event-34-fresh-1227",12800,11800],
  ["tangerine-seogwipo-s",16800],
  ["tangerine-seogwipo-m",14800],
  ["tangerine-seogwipo-b-l-1224",9900],
  ["tangerine-good-2l-1227",7900,6900],
  ["tangerine-gyullo-m-1225",16800,13800],
  ["redhyang-3kg-11-1209",28800],
  ["pear-chuhwang-1218",9900],
  ["pear-singo-bag-1218",9900],
  ["daebong-10-1214",6900],
  ["blueberry-chile-14-3pack-1227",9900],
  ["shine-normal-4kg-6-1206",28000],
  ["egg-xl-20261125",6000],
  ["strawberry-nonsan-45-1227",7900,6900]
];
const retired=["tangerine-sanhahong-1221","jeju-12brix-5kg-1217","blueberry-chile-14-1220","strawberry-schi-4-1227"];
const large="tangerine-seogwipo-b-l-1224",sold="tangerine-seogwipo-b-2l-1224";
const sale=plan.filter(r=>r[2]);
const sql=fs.readFileSync("supabase/migrations/20261227104046_dangu_night_1227.sql","utf8");
const rows=JSON.parse(sql.match(/plan constant jsonb := '([^']+)'/)[1]);
const added=fs.readFileSync("supabase/migrations/20261227110147_dangu_nonsan_45_1227.sql","utf8");
rows.push({id:added.match(/pid constant text := '([^']+)'/)[1],
  base:Number(added.match(/base constant int := (\d+)/)[1]),deal:Number(added.match(/deal constant int := (\d+)/)[1])});
// 20시 30분 사장님 결정: 재고 3×5는 자정 뒤에도 같은 값
const stock35=Number(fs.readFileSync("supabase/migrations/20261227113500_dangu_stock_35_price_1227.sql","utf8").match(/price constant int := (\d+)/)[1]);
Object.assign(rows.find(r=>r.id==="strawberry-3x5"),{base:stock35,deal:stock35});
const freshSQL=fs.readFileSync("supabase/migrations/20261227114510_dangu_fresh_midnight_1227.sql","utf8");
const freshRows=JSON.parse(freshSQL.match(/plan constant jsonb := '([^']+)'/)[1]);
assert.equal(freshRows.length,2);
for(const row of freshRows) Object.assign(rows.find(r=>r.id===row.id),row);
assert.deepEqual(rows.map(r=>[r.id,r.base,...(r.deal?[r.deal]:[])]),plan);
assert.equal(new Set(c.PRODUCTS.map(p=>p.id)).size,c.PRODUCTS.length);
assert.equal(sale.length,11);
const nonsan=c.byId("strawberry-nonsan-45-1227");
assert.deepEqual([nonsan.name,nonsan.origin,nonsan.unit],["논산 딸기 4×5","국내산(논산)","500g · 1팩"]);
const hongcheon=c.byId("strawberry-hongcheon-35-1227");
assert.deepEqual([hongcheon.name,hongcheon.origin,hongcheon.unit,hongcheon.stockUnit],
  ["홍천 딸기 3×5","국내산(홍천)","500g · 1팩","팩"]);
const hongcheonSQL=fs.readFileSync("supabase/migrations/20261227135124_dangu_hongcheon_35_1227.sql","utf8");
assert.equal(hongcheonSQL.match(/pid constant text := '([^']+)'/)[1],hongcheon.id);
assert.equal(Number(hongcheonSQL.match(/base constant int := (\d+)/)[1]),12800);
assert.equal(c.byId("tangerine-good-2l-1227").origin,"국내산");
assert.equal(c.byId("shine-normal-4kg-6-1206").unit,"4kg · 5수");
assert.equal(c.byId("egg-xl-20261125").unit,"1판 (30구)");
c.state.filter="all";c.state.q="";
for(const {id,prev} of rows) if(!prev) assert.ok(!c.matches(c.byId(id)),id);
assert.ok(c.matches(c.byId("strawberry-schi-4-1227")));
const fixture=Object.fromEntries(plan.map(([id,price])=>[id,{price,priceExplicit:true,priceRevision:c.PRICE_REVISION,soldout:false}]));
fixture[large].stock=4;
fixture[sold]={soldout:true};
for(const [id] of plan.slice(4,6)) fixture[id].stock=20;
const catalogs=[fixture,{[large]:{stock:4},[sold]:{soldout:true}}];
if(process.argv[2]) catalogs.push(JSON.parse(fs.readFileSync(process.argv[2],"utf8")).items);
for(const items of catalogs) for(const mode of ["delivery","pickup"]){
  c.state.catalog=items;c.state.mode=mode;
  for(const [stamp,night] of [["27T20:00:00",false],["27T20:59:59",false],["27T21:00:00",true],
    ["27T23:59:59",true],["28T00:00:00",false],["28T10:00:00",false],["28T21:00:00",false]]){
    time=Date.parse("2026-12-"+stamp+"+09:00");
    c.state.cart=[];
    assert.equal(c.orderPaused(),stamp.startsWith("27T20"));
    if(stamp==="27T21:00:00" && mode==="delivery"){
      assert.equal(c.weekendDeliveryOff(),false);
      assert.match(c.slotListRaw()[0].label,/내일/);
    }
    c.renderNight();
    assert.equal(sec.hidden,!night);
    assert.equal((sec.innerHTML.match(/<article /g)||[]).length,night?sale.length:0);
    assert.equal(c.nightEventProducts().length,night?sale.length:0);
    for(const [id,base,deal] of plan){
      const promo=night || (stamp.startsWith("27T20") && freshRows.some(r=>r.id===id));
      const p=c.byId(id), want=(promo && deal)||base;
      assert.ok(c.matches(p),id); assert.ok(!c.isPickupOnly(p,0),id);
      assert.equal(c.priceOf(p,0),want,id);
      assert.equal(c.timedSaleOf(p)?.price,promo?deal:undefined,id);
      assert.ok(c.crateHtml(p).includes("<strong>"+c.money(want)+"<i>원"),id);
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
    for(const id of [...retired,sold]){
      assert.ok(!c.matches(c.byId(id)),id);
      c.state.cart=[{pid:id,oi:0,qty:1}];assert.ok(c.cartStockIssue(),id);
    }
    assert.equal(c.priceOf(c.byId("pear-singo-home-5kg-1225"),0),9900);
    assert.equal(c.priceOf(c.byId("blueberry-chile-19-1220"),0),5500);
    assert.equal(c.priceOf(c.byId("egg-large-20261125"),0),5000);
    assert.ok(!c.matches(c.byId("egg-xl"))); // 예전 특란을 중복 노출하지 않는다.
    c.state.cart=[{pid:large,oi:0,qty:4}];assert.ok(!c.cartStockIssue());
    c.state.cart[0].qty=5;assert.ok(c.cartStockIssue());
    for(const [id] of plan.slice(4,6)) assert.match(c.byId(id).name,/\[재고\]/);
    for(const [id] of plan.slice(6,8)) assert.match(c.byId(id).name,/\[새입고\]/);
    c.state.cart=freshRows.map(({id})=>({pid:id,qty:1,oi:0}));
    assert.equal(c.subtotal(),stamp.startsWith("27T")?20300:22700);
    assert.equal(c.priceOf(c.byId("strawberry-3x5"),0),7900);
    if(time>=Date.parse("2026-12-27T23:59:59+09:00")){
      assert.ok(c.matches(hongcheon));
      assert.equal(c.priceOf(hongcheon,0),12800);
      c.state.cart=[{pid:hongcheon.id,oi:0,qty:2}];
      assert.equal(c.subtotal(),25600);
      assert.equal(c.cartStockIssue(),"");
      assert.ok(!c.pickupOnlyIssue());
    }
    c.state.cart=sale.map(([pid])=>({pid,qty:1,oi:0}));
    assert.equal(c.subtotal(),night ? 138300 : stamp.startsWith("27T20") ? 154400 : 156800);
    assert.ok(!c.pickupOnlyIssue());
    if(stamp.startsWith("27T20")) assert.match(c.blockReason(),/오후 9시/);
    if(night) assert.equal(c.blockReason(),"");
  }
}
console.log("PASS 12/27 행사 설정 11종, 일반 10종, 새입고 두 팩 20,300→22,700, 재고 7,900 유지, 목록·장바구니, 배달·포장, 자정 복귀와 다음날 미반복");
