const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
let now;
function at(t){ now=Date.parse(t+'+09:00'); }
at('2026-12-19T20:59:59');
class Clock extends Date {
  constructor(...args){super(...(args.length?args:[now]));}
  static now(){return now;}
}
const ctx=vm.createContext({Date:Clock,console,window:{},document:{},localStorage:{getItem:()=>null},
  location:{search:'',href:'https://test.invalid/'},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
for(const file of ['js/core.js','js/catalog.js','js/shop.js']){
  vm.runInContext(fs.readFileSync(file,'utf8').replace(/\ninit\(\);\nif \(typeof Business[^\n]+/,'\n'),ctx,{filename:file});
}
const run=code=>vm.runInContext(code,ctx);
const json=code=>JSON.parse(JSON.stringify(run(code)));
const ids=['strawberry-event-35-stock-1219','strawberry-3x5','strawberry-schi-1kg'];
ctx.ids=ids;
run(`
  state.mode="pickup";
  state.catalog[ids[1]]={price:7900,priceExplicit:true};
  state.catalog[ids[2]]={price:22800,stock:19,priceExplicit:true};
  state.catalog["strawberry-shushu-34-1217"]={soldout:true};
  state.catalog["strawberry-kingsberry-1kg-1218"]={stock:6,price:18800,priceExplicit:true};
  function berryList(){return PRODUCTS.filter(p=>/딸기|킹스베리|strawberry/.test(p.name+p.id)&&matches(p)).map(p=>p.id);}
`);
const before=json('berryList()');
run('var apple=byId("gyeongsan-fuji-3kg-1219")');
assert.equal(run('priceOf(apple,0)'),12800);
assert.ok(!before.includes(ids[0]) && before.length>3);
const plain=json('PRODUCTS.filter(p=>!p.id.includes("strawberry")&&matches(p)).map(p=>p.id)');
for(const t of ['21:00:00','23:59:59']){
  at('2026-12-19T'+t);
  assert.deepEqual(json('berryList().sort()'),ids.slice().sort());
  assert.deepEqual(json('dealProducts().slice(0,3).map(p=>p.id)'),ids);
  assert.deepEqual(json('dangu1218Sort(PRODUCTS.filter(matches)).slice(0,3).map(p=>p.id)'),ids);
  assert.deepEqual(json('ids.map(id=>linePrice({pid:id,oi:0}))'),[6900,7500,18800]);
  assert.ok(run('ids.every(id=>isPickupOnly(byId(id),0)&&rowHtml(byId(id)).includes("밤 12시까지"))'));
  assert.ok(run('rowHtml(byId(ids[1])).includes("새물건")'));
  assert.deepEqual(json('PRODUCTS.filter(p=>!p.id.includes("strawberry")&&matches(p)).map(p=>p.id)'),plain);
  assert.match(run('pickupSlots()[0].label'),/일요일.*10시/);
  run('state.cart=ids.map(pid=>({pid,oi:0,qty:1}))');
  assert.equal(run('subtotal()'),33200);
  assert.ok(run('meetMin()&&!cartStockIssue()'));
  run('state.cart=[];state.mode="delivery"');
  for (const zone of ['city','outer','business']) {
    ctx.state.zone=zone;
    assert.ok(run('weekendDeliveryOff()'),zone);
  }
  run('state.mode="pickup"');
}
at('2026-12-19T21:59:59');
const earlyKey=run('clearanceKey()');
assert.equal(run('priceOf(apple,0)'),12800);
for(const t of ['22:00:00','23:59:59']){
  at('2026-12-19T'+t);
  assert.notEqual(run('clearanceKey()'),earlyKey);
  assert.ok(run('isPickupOnly(apple,0)&&rowHtml(apple).includes("밤 12시까지")'));
  assert.match(run('dealCardHtml(apple)'),/12,800원.*9,900원/);
  assert.equal(run('singlePrice(apple,{})'),9900);
  assert.deepEqual(json('dealProducts().slice(0,4).map(p=>priceOf(p,0))'),[6900,7500,18800,9900]);
  run('state.cart=[{pid:apple.id,oi:0,qty:2}]');
  assert.equal(run('subtotal()'),19800);
  assert.equal(run('pickupGap()'),200);
  run('state.cart=[{pid:apple.id,oi:0,qty:1},{pid:ids[0],oi:0,qty:2}]');
  assert.equal(run('subtotal()'),23700);
  assert.ok(run('meetMin()&&!cartStockIssue()'));
  run('state.cart=[]');
}
const nightKey=run('clearanceKey()');
run('state.catalog[ids[2]].stock=18');
at('2026-12-20T00:00:00');
assert.notEqual(run('clearanceKey()'),nightKey);
assert.equal(run('linePrice({pid:apple.id,oi:0})'),12800);
assert.match(run('rowHtml(apple)'),/가정용 경산 부사사과.*3kg/);
assert.match(run('dealCardHtml(apple)'),/가정용 경산 부사사과/);
assert.equal(run('byId("apple-15-1218").name'),'부사사과');
assert.equal(run('clearanceOf(apple.id)'),null);
assert.deepEqual(json('berryList()'),before);
assert.deepEqual(json('ids.slice(1).map(id=>priceOf(byId(id),0))'),[7900,22800]);
assert.ok(run('!orderableOption(byId(ids[0]),0)&&stockOf(byId(ids[2]))===18'));
assert.ok(run('stockOf(byId("strawberry-kingsberry-1kg-1218"))===6&&isSold(byId("strawberry-shushu-34-1217"))'));
for (const t of ['00:00:00','10:00:00','19:59:59','20:59:59']){
  at('2026-12-20T'+t);
  ctx.state.mode='delivery';
  for (const zone of ['city','outer','business']){
    ctx.state.zone=zone;
    assert.ok(run('weekendDeliveryOff()'),t+' '+zone);
  }
}
console.log('PASS: 12/19 KST three strawberries, 22:00 apple offer, pickup totals, midnight restoration, remaining stock and Sunday delivery block.');
