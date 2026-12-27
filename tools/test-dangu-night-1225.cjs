const fs=require("node:fs"),vm=require("node:vm"),a=require("node:assert/strict");
const times=["2026-12-25T19:59:59","2026-12-25T20:00:00","2026-12-25T20:59:59","2026-12-25T21:00:00","2026-12-25T23:59:59","2026-12-26T00:00:00"];
let time=0,count=0;
class K extends Date {constructor(...x){super(...(x.length?x:[time]));}static now(){return time;}}
time=Date.parse(times[0]+"+09:00");
const c=vm.createContext({Date:K,console,window:{},document:{},localStorage:{getItem:()=>null},location:{search:"",href:"https://test.invalid/"},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
for(const f of ["js/core.js","js/catalog.js","js/shop.js"]) vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n"),c,{filename:f});
// [상품, 20시 전, 20~21시, 21~24시, 자정 뒤]
const rows=[
 ["strawberry-chungju-35-fresh-1224",11800,11800,9900,11800],["strawberry-nonsan-35-fresh-1224",9900,9900,9900,9900],
 ["strawberry-topmaru-35-fresh-1224",12800,12800,12800,12800],["strawberry-nonsan-34-fresh-1225",null,14800,14800,14800],
 ["strawberry-schi-3-1223",22000,22000,19800,22000],["tangerine-gyullo-m-1225",null,16800,15000,16800],
 ["tangerine-seogwipo-s",16800,16800,14800,16800],["tangerine-seogwipo-m",15000,15000,13800,15000],
 ["tangerine-seogwipo-b-l-1224",11800,11800,9900,11800],["tangerine-seogwipo-b-2l-1224",9900,9900,9900,9900],
 ["tangerine-high-brix-m-1207",22800,22800,18800,22800],["tangerine-haetbit-s-5kg-1215",25000,25000,19800,25000],
 ["blueberry-chile-14-1220",5000,5000,5000,5000],["blueberry-chile-14-3pack-1225",null,null,9900,null],["bansee-25-sm-1207",5000,null,null,null]];
a.equal(new Set(c.PRODUCTS.map(p=>p.id)).size,c.PRODUCTS.length);
times.forEach((stamp,i)=>{
 time=Date.parse(stamp+"+09:00");const col=[1,2,2,3,3,4][i];
 c.state.catalog=Object.fromEntries(rows.map(r=>[r[0],{price:r[4]??r[3]??r[1],priceRevision:"20261129-retail2",priceExplicit:true}]));
 // 26일 자정부터는 블루베리 14mm 낱팩 하루 행사가 적용된다.
 for(const mode of ["delivery","pickup"]){c.state.mode=mode;for(const r of rows){const p=c.byId(r[0]),want=col===4 && r[0]==="blueberry-chile-14-1220"?4000:r[col];a.ok(p,r[0]);
  a.equal(c.matches(p),want!==null,r[0]+" "+stamp);count++;
  if(want!==null){a.equal(c.priceOf(p,0),want,r[0]+" "+stamp);c.state.cart=[{pid:p.id,qty:1,oi:0}];a.equal(c.subtotal(),want);a.ok(c.crateHtml(p).includes("<strong>"+c.money(want)+"<i>원"),r[0]);c.state.cart=[];count+=3;}}}
 a.equal(c.byId("strawberry-chungju-35-fresh-1224").name,i?"충주 딸기 3×5 [재고]":"충주 딸기 3×5 [새입고]");
 a.equal(c.byId("strawberry-nonsan-35-fresh-1224").name,i?"논산 딸기 3×5 [재고]":"논산 딸기 3×5 [새입고]");
});
console.log("PASS "+count+" price and listing checks at six times.");
