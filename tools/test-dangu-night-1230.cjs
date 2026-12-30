// 12/30 사장님 가격표. 사용자 화면만 로컬에서 실행하며 네트워크·실주문은 없다.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
let time=Date.parse("2026-12-30T20:59:59+09:00");
class Clock extends Date {
  constructor(...args){super(...(args.length ? args : [time]));}
  static now(){return time;}
}
const sec={}, c=vm.createContext({Date:Clock,console,window:{},
  document:{querySelector:key=>key==="#nightSec"?sec:null},
  localStorage:{getItem:()=>null},location:{search:"",href:"https://test.invalid/"},
  PurchaseWait:{waiting:()=>false,enabled:()=>true}});
for(const f of ["js/core.js","js/catalog.js","js/shop.js"])
  vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n"),c,{filename:f});
const plan=[
  ["strawberry-schi-2-1230","스치딸기 2번","1kg",21000,22800],
  ["strawberry-schi-3-1230","스치딸기 3번","1kg",19000,20000],
  ["strawberry-schi-45-1223","스치딸기 4~5번","1kg",9900,12800],
  ["strawberry-event-34-fresh-1227","행사 딸기 3×4","500g · 1팩",9900,12800],
  ["strawberry-event-35-fresh-1227","행사 딸기 3×5","500g · 1팩",8500,9900],
  ["strawberry-yuntaek-35-1230","윤택한 딸기 3×5","500g · 1팩",11800,12800],
  ["strawberry-yuntaek-34-1230","윤택한 딸기 3×4","500g · 1팩",12800,14800],
  ["strawberry-trendy-1230","트렌디 파머 딸기","500g · 1팩",9000,9900],
  ["strawberry-kings-1230","킹스베리","500g · 1팩",11800,12800],
  ["strawberry-isak-35-1230","이삭 딸기 3×5","500g · 1팩",12800,13800],
  ["hallabong-3kg-8-1209","한라봉","3kg · 8~11수",18800,22800],
  ["cheonhyehyang-3kg-10-1209","천혜향","3kg",20000,29800],
  ["tangerine-changyong-l-1230","행사용 감귤 창용","5kg · L",11800,13800],
  ["shine-red-1221","레드 샤인머스켓","2kg · 3수",17800,18800],
  ["cafe-grapefruit-case-1211","자몽","1박스",39800,45000]
];
const retired=["strawberry-schi-23-1228","strawberry-shushu-34-1217","strawberry-hongcheon-35-1227",
  "tangerine-seogwipo-b-l-1224","tangerine-event-b-l-1221","lemon-115"];
// 낮에 팔던 값보다 싸지 않아 줄 그은 값을 숨기는 상품
const noWas=["strawberry-event-34-fresh-1227","strawberry-event-35-fresh-1227","shine-red-1221"];
const sql=fs.readFileSync("supabase/migrations/20261230115900_dangu_night_1230.sql","utf8");
const rows=JSON.parse(sql.match(/plan constant jsonb := '([^']+)'/)[1]);
assert.deepEqual(rows.filter(r=>!r.retire).map(r=>[r.id,r.deal,r.base]),plan.map(([id,,,sale,base])=>[id,sale,base]));
assert.deepEqual(rows.filter(r=>r.retire).map(r=>r.id),retired);
assert.equal(new Set(c.PRODUCTS.map(p=>p.id)).size,c.PRODUCTS.length);
assert.equal(Object.keys(c.DANGU1230_DEALS).length,15);
assert.equal(plan.reduce((n,r)=>n+r[3],0),234700);
for(const [id] of plan){
  const p=c.byId(id);
  assert.ok(c.nightPhoto(p),id);
  if(c.IMG[p.img])assert.ok(fs.existsSync(c.IMG[p.img].split("?")[0]),id);
}
assert.equal(c.DANGU1230_FROM,"2026-12-30 21:00");
assert.equal(c.DANGU1230_TO,"2026-12-31 00:00");
for (const stamp of [c.DANGU1230_FROM,c.DANGU1230_TO]) assert.ok(sql.includes(stamp));
c.state.filter="all";c.state.q="";c.state.catalog={};
assert.ok(c.orderPaused());
assert.equal(c.danguNightDeals(),null);
for(const {id,prev,retire} of rows){
  const p=c.byId(id);
  if(!prev) assert.ok(!c.matches(p),id);
  else if(!retire) assert.equal(c.priceOf(p,0),prev,id);
}
const fixture=Object.fromEntries(plan.map(([id,,,,price])=>[id,{price,priceExplicit:true,priceRevision:c.PRICE_REVISION,soldout:false}]));
const catalogs=[{},fixture];
if(process.argv[2])catalogs.push(JSON.parse(fs.readFileSync(process.argv[2],"utf8")).items);
for (const items of catalogs) for(const mode of ["delivery","pickup"]){
  c.state.mode=mode;c.state.catalog=items;
  for(const [stamp,night] of [["30T21:00:00",true],["30T23:59:59",true],["31T00:00:00",false],
    ["31T10:00:00",false],["31T21:00:00",false]]){
    time=Date.parse("2026-12-"+stamp+"+09:00");c.state.cart=[];
    assert.ok(!c.orderPaused());c.renderNight();
    assert.equal(sec.hidden,!night,stamp);
    const visible=plan.filter(([id])=>!items[id]?.soldout);
    assert.equal((sec.innerHTML.match(/<article /g)||[]).length,night?visible.length:0);
    const shelf=new Set(c.cornerList().flatMap(x=>x.items.map(p=>p.id)));
    for(const [id,name,unit,sale,base] of plan){
      const p=c.byId(id),want=night?sale:base;
      assert.equal(p.name,name,id);assert.equal(p.unit,unit,id);
      if(id.startsWith("strawberry"))assert.equal(p.origin,"국내산",id);
      if(id.startsWith("tangerine"))assert.equal(p.origin,"제주산",id);
      if(id.startsWith("cafe-grapefruit"))assert.equal(p.origin,"미국산",id);
      assert.equal(c.priceOf(p,0),want,id+" "+mode+" "+stamp);
      assert.equal(c.timedSaleOf(p)?.price,night?sale:undefined,id);
      if(items[id]?.soldout){assert.ok(!c.matches(p)&&!shelf.has(id));continue;}
      assert.ok(c.matches(p)&&shelf.has(id),id);assert.ok(!c.isPickupOnly(p,0),id);
      assert.ok(c.crateHtml(p).includes("<strong>"+c.money(want)+"<i>원"),id);
      assert.equal(sec.innerHTML.includes('data-id="'+id+'"'),night,id);
      if(night) {
        const hide=noWas.includes(id);
        assert.equal(c.clearanceOf(id).was,hide?undefined:base,id);
        for(const h of [c.nightPriceHtml(p),c.crateHtml(p)]) assert.equal(/<s[ >]/.test(h),!hide,id+" 줄 그은 값");
        assert.ok(c.nightPriceHtml(p).includes("<b>"+c.money(want)+"원</b>"),id);
      }
      const line={pid:id,qty:1,oi:0};c.state.cart=[line];
      assert.equal(c.subtotal(),want,id);assert.ok(!c.cartStockIssue(),id);
      assert.ok(c.cartRowHtml(line).includes("<b>"+c.money(want)+"원</b>"),id);
    }
    for (const id of retired){
      assert.ok(!c.matches(c.byId(id))&&!shelf.has(id),id);
      c.state.cart=[{pid:id,qty:1,oi:0}];assert.ok(c.cartStockIssue(),id);
    }
    assert.equal(c.priceOf(c.byId("shine-normal-2kg-3-1206"),0),night?7900:12800);
    assert.equal(c.priceOf(c.byId("shine-normal-4kg-6-1206"),0),28000);
    c.state.cart=visible.map(([pid])=>({pid,qty:1,oi:0}));
    assert.equal(c.subtotal(),visible.reduce((sum,r)=>sum+r[night?3:4],0));
    assert.ok(!c.pickupOnlyIssue());if(night)assert.equal(c.blockReason(),"");
  }
}
console.log("PASS 12/30 행사 15개·종료 6개·기존 샤인 행사·배달과 포장·장바구니·자정 및 다음날");
