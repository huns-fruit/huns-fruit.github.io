const fs=require("node:fs"),vm=require("node:vm"),a=require("node:assert/strict");
const times=["2026-12-24T20:59:59","2026-12-24T21:00:00","2026-12-24T23:59:59","2026-12-25T00:00:00"];
let time=Date.parse(times[0]+"+09:00"), count=0;
class K extends Date {constructor(...x){super(...(x.length?x:[time]));}static now(){return time;}}
const c=vm.createContext({Date:K,console,window:{}, document:{},localStorage:{getItem:()=>null},location:{search:"",href:"https://test.invalid/"},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
for(const f of ["js/core.js","js/catalog.js","js/shop.js"]){vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\nif \(typeof Business[^\n]+/,"\n"),c,{filename:f});}
const rows=[
 ["strawberry-chungju-35-1222",12800,null,null],
 ["strawberry-stock-35-1224",null,9900,9900],
 ["strawberry-chungju-35-fresh-1224",null,11800,11800],
 ["strawberry-nonsan-35-fresh-1224",null,9900,9900],
 ["strawberry-topmaru-35-fresh-1224",null,12800,12800],
 ["strawberry-trendyfarmer-upper-1224",null,9000,9900],
 ["strawberry-trendyfarmer-1223",14800,14800,14800],
 ["strawberry-schi-3-1223",22000,19800,22000],
 ["tangerine-seogwipo-s",16800,16800,16800],
 ["tangerine-seogwipo-m",15000,15000,15000],
 ["tangerine-seogwipo-b-l-1224",null,11800,11800],
 ["tangerine-seogwipo-b-2l-1224",null,9900,9900],
 ["tangerine-event-b-l-1221",9900,9900,9900],
 ["tangerine-haetbit-2s-1221",19800,19800,19800]
];
c.state.catalog=Object.fromEntries(rows.map(([id,prior,deal,post])=>[id,{price:post??prior,priceRevision:"20261129-retail2",priceExplicit:true}]));
c.state.catalog['strawberry-stock-35-1224'].stock=10;
a.equal(new Set(c.PRODUCTS.map(p=>p.id)).size,c.PRODUCTS.length);
for(let i=0;i<times.length;i++){
 time=Date.parse(times[i]+"+09:00");
 for(const mode of ["delivery","pickup"]){
  c.state.mode=mode;
  for(const [id,prior,deal,post] of rows){
   const p=c.byId(id), expected=i===0?prior:i===3?post:deal; a.ok(p,id);
   a.equal(c.matches(p),expected!==null,id+" "+mode+" "+times[i]); count++;
   if(expected!==null){
    a.equal(c.priceOf(p,0),expected,id);c.state.cart=[{pid:id,qty:1,oi:0}];a.equal(c.subtotal(),expected,id);a.ok(c.rowHtml(p).includes(c.money(expected)+"원"),id);c.state.cart=[];count+=3;
   }
  }
 }
 a.equal(c.byId("tangerine-seogwipo-s").unit,i===0?"5kg · S/2S":"5kg · S");
 a.equal(c.byId("strawberry-schi-3-1223").name,i===0?"스치딸기 3번":"스치딸기 3번~4번");
}
a.equal(c.byId("strawberry-topmaru-35-fresh-1224").origin,"국내산");
a.equal(c.stockOf(c.byId("strawberry-stock-35-1224")),10);
a.ok(c.byId("strawberry-trendyfarmer-1223").name.includes("[특]"));
a.ok(c.byId("strawberry-trendyfarmer-upper-1224").name.includes("[상]"));
console.log("PASS "+count+" listing/cart/price checks with both modes and all four cutoff timestamps.");
