// 12/31 사장님 가격표. 화면 코드만 로컬에서 실행하며 네트워크·실주문은 없다.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
let time=Date.parse("2026-12-31T20:59:59+09:00");
class Clock extends Date{constructor(...a){super(...(a.length?a:[time]));}static now(){return time;}}
const sec={},c=vm.createContext({Date:Clock,console,window:{},document:{querySelector:k=>k==="#nightSec"?sec:null},
  localStorage:{getItem:()=>null},location:{search:"",href:"https://test.invalid/"},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
for(const f of ["js/core.js","js/catalog.js","js/shop.js"])
  vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n"),c,{filename:f});
const shown={"strawberry-schi-23-1231":["스치딸기 2~3번","1kg","국내산"],"hallabong-3kg-8-1209":["한라봉","3kg · 8~11수","국내산"],
  "cheonhyehyang-3kg-10-1209":["천혜향","3kg","국내산"],"tangerine-high-brix-m-1207":["고당도 감귤","5kg · M","국내산"],
  "tangerine-seogwipo-s":["서귀포 감귤 B급","5kg · S","제주 서귀포"],"tangerine-seogwipo-m-1231":["서귀포 감귤 B급","5kg · M","제주 서귀포"],
  "apple-home-15-1231":["경산사과 [가정용]","15개","국내산(경북 경산)"],"gotgam-b-400g-1231":["곶감 [B급]","400g","국내산"],
  "gotgam-a-big-8-1231":["곶감 A급 [알큰]","8알","국내산"],"gotgam-a-small-20-1231":["곶감 A급 [작은 알]","20알","국내산"],
  "bangeonsi-a-big-1231":["반건시 A급 [알큰]","1팩","국내산"],"hobak-goguma-10kg-1231":["호박고구마","10kg","국내산"],
  "tomato-lee-5kg-1204":["이길호 토마토","5kg · 1박스 · 왕/1번","국내산"]};
const sql=fs.readFileSync("supabase/migrations/20261231115900_dangu_night_1231.sql","utf8");
const rows=JSON.parse(sql.match(/plan constant jsonb := '([^']+)'/)[1]);
const sale=rows.filter(r=>r.base),deals=sale.filter(r=>r.deal),off=rows.filter(r=>r.retire||r.soldout);
assert.equal(rows.length,26);assert.equal(deals.length,11);assert.equal(off.length,13);
assert.deepEqual(JSON.parse(JSON.stringify(c.DANGU1231_DEALS)),Object.fromEntries(deals.map(r=>[r.id,[r.deal,"특가",r.base]])));
assert.deepEqual(sale.map(r=>r.id).sort(),Object.keys(shown).sort());
assert.equal(new Set(c.PRODUCTS.map(p=>p.id)).size,c.PRODUCTS.length);
for(const s of [c.DANGU1231_FROM,c.DANGU1231_TO])assert.ok(sql.includes(s));
const items=process.argv[2]?JSON.parse(fs.readFileSync(process.argv[2],"utf8")).items:{};
// 서버 SQL이 바꿀 값을 그대로 얹는다
for(const r of rows)items[r.id]={...items[r.id],...(r.base?{price:r.base,priceExplicit:true,priceRevision:c.PRICE_REVISION,soldout:false}:{soldout:true,stockRevision:c.PRICE_REVISION})};
c.state.filter="all";c.state.q="";c.state.catalog=items;
assert.ok(c.orderPaused());assert.equal(c.danguNightDeals(),null);
for(const r of rows)if(!r.prev)assert.ok(!c.matches(c.byId(r.id)),r.id+" 21시 전 숨김");
for(const mode of ["delivery","pickup"])for(const [stamp,night] of [["2026-12-31T21:00:00",1],["2026-12-31T23:59:59",1],["2027-01-01T00:00:00",0],["2027-01-01T07:44:59",0],["2027-01-01T10:00:00",0]]){
  time=Date.parse(stamp+"+09:00");c.state.mode=mode;c.state.cart=[];assert.ok(!c.orderPaused());c.renderNight();
  assert.equal(sec.hidden,!night,stamp);
  assert.equal((sec.innerHTML.match(/<article /g)||[]).length,night?11:0,stamp);
  const corners=Object.fromEntries(c.cornerList().flatMap(x=>x.items.map(p=>[p.id,x.key])));
  for(const r of sale){
    const p=c.byId(r.id),want=night&&r.deal?r.deal:r.base,line={pid:r.id,qty:1,oi:0};
    assert.deepEqual([p.name,p.unit,p.origin],shown[r.id]);
    // 1월 1일 규격 전환 뒤에는 이전 20알·8알·400g 제품이 다시 나타나면 안 된다.
    if ((r.id==="gotgam-b-400g-1231" && stamp>="2027-01-01T08:50:00") || (r.id==="gotgam-a-small-20-1231" && stamp>="2027-01-01T07:45:00") || (r.id==="gotgam-a-big-8-1231" && stamp>="2027-01-01T07:50:00")) {
      assert.ok(!c.matches(p)&&!corners[r.id]);c.state.cart=[line];assert.ok(c.cartStockIssue());continue;
    }
    assert.equal(c.priceOf(p,0),want,r.id+stamp+mode);assert.ok(c.matches(p)&&corners[r.id],r.id);
    if(/gotgam|bangeonsi/.test(r.id))assert.equal(corners[r.id],"apple");
    assert.ok(c.crateHtml(p).includes("<strong>"+c.money(want)+"<i>원"),r.id);
    if(r.deal)assert.equal(sec.innerHTML.includes('data-id="'+r.id+'"'),!!night,r.id);
    if(r.deal&&night)assert.ok(c.nightPhoto(p),r.id+" 그림 자리");
    c.state.cart=[line];assert.equal(c.subtotal(),want);assert.ok(!c.cartStockIssue(),r.id);
  }
  for(const r of off){assert.ok(!c.matches(c.byId(r.id))||c.isSold(c.byId(r.id)),r.id);assert.ok(!corners[r.id],r.id);
    c.state.cart=[{pid:r.id,qty:1,oi:0}];assert.ok(c.cartStockIssue(),r.id);}
}
console.log("PASS 12/31 특가 11개·새 상품·품절 10개·종료 3개·배달과 포장·장바구니·자정 복귀");
