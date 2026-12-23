const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
let now;
function at(t){ now=Date.parse(t+'+09:00'); }
at('2026-12-22T20:59:59');
class Clock extends Date {
  constructor(...args){super(...(args.length?args:[now]));}
  static now(){return now;}
}
const ctx=vm.createContext({Date:Clock,console,window:{},document:{},localStorage:{getItem:()=>null},
  location:{search:'',href:'https://test.invalid/'},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
for(const file of ['js/core.js','js/catalog.js','js/shop.js']){
  vm.runInContext(fs.readFileSync(file,'utf8').replace(/\ninit\(\);\nif \(typeof Business[^\n]+/,'\n'),ctx,{filename:file});
}

const fixture=process.argv[2] && JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
ctx.state.catalog=fixture ? fixture.items : {};
const priceMatrix = [["strawberry-schi-500-1220",9900,8900,9900],["strawberry-nonsan-35-1220",12000,12000,12000],["strawberry-chungju-35-1222",13800,12800,13800],["strawberry-nonsan-34-1220",null,null,null],["strawberry-chungju-35-1217",null,null,null],["strawberry-papa-1221",null,null,null],["strawberry-schi-stock-1222",null,26800,null],["tangerine-seogwipo-s",16800,13800,16800],["tangerine-seogwipo-m",15000,12800,15000],["pear-chuhwang-1218",9900,null,9900],["pear-chuhwang-10-1222",null,9900,null],["lettuce-case-1204",45000,41000,41000],["sangchu-2kg-1202",45000,45000,45000],["daepa",2000,1500,2000]];
const times=['2026-12-22T20:59:59','2026-12-22T21:00:00','2026-12-22T23:59:59','2026-12-23T00:00:00','2026-12-23T09:30:00'];
assert.equal(new Set(ctx.PRODUCTS.map(p=>p.id)).size,ctx.PRODUCTS.length);
assert.ok(!JSON.stringify(ctx.byId('lettuce-case-1204')).includes('선주문'));
assert.equal(ctx.byId('pear-chuhwang-10-1222').unit,'10개');
// 12/23 일반 묶음만 7개로 변경. 지난 행사 묶음은 10개로 유지한다.
assert.equal(ctx.byId('pear-chuhwang-1218').unit,'7개');
assert.equal(ctx.byId('pear-chuhwang-1218').price,9900);
assert.equal(ctx.stockOf(ctx.byId('strawberry-nonsan-35-1220')),30);
assert.equal(ctx.stockOf(ctx.byId('strawberry-chungju-35-1222')),40);
for(const [i,t] of times.entries()){
 at(t);
 const active = i===1||i===2;
 for(const [j,mode] of ['delivery','pickup'].entries()){
  ctx.state.mode=mode;
  for(const [id,pre,sale,after] of priceMatrix){
   const p=ctx.byId(id), expected=i===0?pre:active?sale:after;
   assert.equal(ctx.isSold(p)?null:ctx.priceOf(p,0),expected,[t,mode,id].join(' '));
   if(expected) assert.ok(ctx.matches(p),id+' not listed');
  }
  assert.equal(ctx.maxQtyOf(ctx.byId('daepa')),active?1:null);
  assert.equal(ctx.priceOf(ctx.byId("strawberry-schi-dessert-1220"),0),28800);
  const visible=ctx.PRODUCTS.filter(p=>ctx.matches(p));
  if(fixture&&i<4){
   const errors=visible.filter(p=>fixture.rates[p.id]?.[i*2+j]!==ctx.priceOf(p,0));
   const extra=Object.keys(fixture.rates).filter(k=>fixture.rates[k][i*2+j]&&!visible.some(p=>p.id===k));
   console.log(t,mode,visible.length,"price mismatch",errors.map(p=>p.id),"server only",extra);
   assert.equal(errors.length,0);
   // 기존 서버에만 남아 있는 예전 딸기는 매장에 노출되지 않는다.
   assert.ok(extra.every(id=>id==='strawberry-yuntaek-3x4-1209'));
   assert.equal(visible.length,active?98:97);
  }
 }
}
at(times[1]);
ctx.state.cart=[{pid:"daepa",qty:2,oi:0}];
assert.ok(ctx.cartStockIssue());
ctx.state.cart[0].qty=1;
assert.ok(!ctx.cartStockIssue());
for(const [pid,q] of [['strawberry-nonsan-35-1220',30],['strawberry-chungju-35-1222',40]]){
 ctx.state.cart=[{pid,qty:q+1,oi:0}];
 assert.ok(ctx.cartStockIssue()); ctx.state.cart[0].qty=q;assert.ok(!ctx.cartStockIssue());
}
ctx.state.cart=[{pid:'pear-chuhwang-10-1222',qty:1,oi:0}];
assert.ok(!ctx.cartStockIssue());
at(times[3]); assert.ok(ctx.cartStockIssue());
console.log('PASS Dec 22 price, availability, inventory limits, midnight and next day');
