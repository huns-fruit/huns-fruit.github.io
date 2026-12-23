const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const from = '2026-12-23T21:00:00', to = '2026-12-24T00:00:00';
const times = ['2026-12-23T20:59:59', from, '2026-12-23T23:59:59', to, '2026-12-24T09:00:00'];
let instant = 0;
class Clock extends Date {
  constructor(...a) { super(...(a.length ? a : [instant])); }
  static now() { return instant; }
}
const hold = [
  ['strawberry-schi-3-1223',null,20000,22000], ['strawberry-schi-45-1223',null,17800,18800],
  ['persimmon-4rows-1223',null,null,9900], ['persimmon-5rows-1223',null,9900,null]
];
const promo = [
  ['strawberry-yanggu-punchbowl-1223',null,27000,29800],
  ['strawberry-3x4-2dan',13800,12800,13800],
  ['strawberry-schi-dessert-1220',28800,25000,28800],
  ['strawberry-chungju-35-1222',12800,12000,12800],
  ['strawberry-trendyfarmer-1223',14800,12000,14800],
  ['strawberry-chiaksan-34-1223',13800,12000,13800],
  ['cherry-chile-small-1223',null,8900,9900],
  ['blueberry-chile-19-1220',5500,5000,5500],
  ['blueberry-chile-14-1220',5000,4500,5000],
  ['yanggu-apple-2kg-1216',15000,12800,15000],
  ['pear-chuhwang-1218',9900,null,9900],
  ['pear-chuhwang-10-1223',null,9900,null],
  ['shine-red-1221',16800,14800,16800],
  ['egg-large-20261125',5000,4500,5000],
  ['shine-normal-2kg-3-1206',12800,12800,12800],
  ['lettuce-event-1216',4000,4000,4000],
  ['lettuce-case-1204',45000,45000,45000],
  ['tomato-lee-5kg-1204',16800,16800,16800],
  ['cherry-chile-1pack-1215',13800,13800,13800],
  ['persimmon-fuyu-3rows-1207',5000,5000,5000],
  ['strawberry-kingsberry-34-1223',14800,14800,14800]
];
for (const enable of [false, true]) {
  instant = Date.parse(times[0] + '+09:00');
  const c = vm.createContext({Date:Clock, console, window:{}, document:{}, localStorage:{getItem:()=>null},
    location:{search:'',href:'https://test.invalid/'},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
  for (const f of ['js/core.js','js/catalog.js','js/shop.js']) {
    let src=fs.readFileSync(f,'utf8').replace(/\ninit\(\);\nif \(typeof Business[^\n]+/,'\n');
    if (f==='js/catalog.js') src=src.replace(/var DANGU1223_CONFIRMED_DOMESTIC = (false|true)/, 'var DANGU1223_CONFIRMED_DOMESTIC = '+enable);
    vm.runInContext(src,c,{filename:f});
  }
  assert.equal(new Set(c.PRODUCTS.map(p=>p.id)).size,c.PRODUCTS.length);
  const all=promo.concat(enable?hold:[]);
  c.state.catalog=Object.fromEntries(all.filter(r=>r[1]!=null).map(([id,p])=>[id,{price:p,priceExplicit:true,priceRevision:"20261129-retail2"}]));
  c.state.catalog['strawberry-chiaksan-34-1223'].stock=8;
  assert.equal(c.byId('strawberry-yanggu-punchbowl-1223').unit,'1kg · 1박스');
  assert.equal(c.IMG['strawberry-yanggu-punchbowl-1223'],'assets/img/strawberry-yanggu-punchbowl-1223.jpg');
  if (!enable) for (const [id] of hold) assert.ok(!c.byId(id),id);
  else for(const [id] of hold) assert.equal(c.byId(id).origin,"국내산");
  for (let i=0;i<times.length;i++) {
    instant = Date.parse(times[i] + '+09:00');
    const active=i===1||i===2, which=i===0?1:active?2:3;
    for (const mode of ['delivery','pickup']) {
      c.state.mode=mode;
      for (const r of all) {
        const p=c.byId(r[0]), expected=r[which], visible=c.matches(p);
        assert.equal(visible,expected!==null,[times[i],mode,r[0]].join(' '));
        if (visible) {
          assert.equal(c.priceOf(p,0),expected,[times[i],mode,r[0]].join(' '));
          c.state.cart=[{pid:r[0],qty:1,oi:0}];
          assert.equal(c.subtotal(),expected,[times[i],mode,r[0],'cart'].join(' '));
          assert.ok(c.rowHtml(p).includes(c.money(expected)+'원'));
          assert.ok(!c.rowHtml(p).includes('새입고'));
          c.state.cart=[];
        }
      }
    }
    for(const id of ['strawberry-3x4-2dan','strawberry-schi-dessert-1220','strawberry-chungju-35-1222','strawberry-trendyfarmer-1223','strawberry-chiaksan-34-1223'])
      assert.equal(c.rowHtml(c.byId(id)).includes('>재고<'),active,id);
    assert.equal(c.byId(active?'pear-chuhwang-10-1223':'pear-chuhwang-1218').unit,active?'10개':'7개');
    if(enable) assert.equal(c.byId(active?'persimmon-5rows-1223':'persimmon-4rows-1223').unit,active?'5줄':'4줄');
    const top=c.dangu1218Sort(c.PRODUCTS.filter(p=>c.matches(p)))[0];
    if(active) assert.equal(top.id,'strawberry-yanggu-punchbowl-1223');
  }
  assert.equal(c.stockOf(c.byId("strawberry-chiaksan-34-1223")),8);
  c.state.cart=[{pid:'strawberry-chiaksan-34-1223',qty:9,oi:0}]; assert.ok(c.cartStockIssue());
  c.state.cart[0].qty=8; assert.ok(!c.cartStockIssue());
}
console.log('PASS Dec 23 retail, both modes, gate off/on, listing/cart prices, variants, 21:00/midnight, 8-pack Chiaksan');
