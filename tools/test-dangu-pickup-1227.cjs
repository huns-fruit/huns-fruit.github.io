// 실제 고객 화면 코드를 가상 시계로 실행한다. 네트워크와 주문 전송은 사용하지 않는다.
const fs = require("node:fs"), vm = require("node:vm"), a = require("node:assert/strict");
let now = Date.parse("2026-12-26T15:00:00+09:00");
class Clock extends Date {
  constructor(...args){ super(...(args.length ? args : [now])); }
  static now(){return now;}
}
const c=vm.createContext({Date:Clock,console,document:{},window:{},location:{search:"",href:"https://test.invalid/"},
  localStorage:{getItem:()=>null},PurchaseWait:{waiting:()=>false,enabled:()=>true}});
for (const f of ["js/core.js","js/catalog.js","js/shop.js"]){
  vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n"),c,{filename:f});
}
const {base,off,deals,blue,one}={
  "base": {
    "strawberry-schi-1-1226": 25000,
    "strawberry-schi-2-1226": 22000,
    "strawberry-schi-3-1226": 19800
  },
  "off": [
    "strawberry-schi-3-1223",
    "strawberry-nonsan-35-fresh-1224"
  ],
  "deals": {
    "tangerine-seogwipo-s": [
      16800,
      14800
    ],
    "tangerine-seogwipo-m": [
      15000,
      12800
    ],
    "tangerine-seogwipo-b-l-1224": [
      11800,
      9900
    ],
    "tangerine-seogwipo-b-2l-1224": [
      9900,
      7900
    ],
    "pear-chuhwang-1218": [
      9900,
      7900
    ],
    "pear-singo-bag-1218": [
      9900,
      7900
    ],
    "daebong-10-1214": [
      7900,
      6900
    ]
  },
  "blue": "blueberry-chile-14-3pack-1227",
  "one": "blueberry-chile-14-1220"
};
const sql=fs.readFileSync('supabase/migrations/20261226210600_dangu_pickup_1227.sql','utf8');
a.ok(sql.includes(JSON.stringify(deals)));
a.equal(new Set(c.PRODUCTS.map(p=>p.id)).size,c.PRODUCTS.length);
const items=Object.entries(base).concat(Object.entries(deals).map(([k,v])=>[k,v[0]]));
const ov=Object.fromEntries(items.map(([k,v])=>[k,{price:v,priceRevision:'20261129-retail2',priceExplicit:true}]));
for(const overrides of [{},ov]) for(const mode of ['pickup','delivery']){
  c.state.catalog=overrides;c.state.mode=mode;c.state.q='';c.state.filter='all';
  for(const [stamp,on] of [['26T23:59:59',false],['27T00:00:00',true],['27T10:00:00',true],
      ['27T19:59:59',true],['27T20:00:00',false],['27T21:00:00',false],['28T10:00:00',false]]){
    now=Date.parse('2026-12-'+stamp+'+09:00');
    const evening=stamp>='27T20:00:00', night=stamp>='27T21:00:00' && stamp<'28T00:00:00';
    const updated={'tangerine-seogwipo-m':14800,'tangerine-seogwipo-b-l-1224':9900,'daebong-10-1214':6900};
    if(evening && overrides===ov){
      c.state.catalog={...ov};
      for(const [id,price] of Object.entries(updated)) c.state.catalog[id]={...ov[id],price};
    }
    const price=k=>c.priceOf(c.byId(k),0);
    for(const [k,v] of Object.entries(base)){
      a.equal(price(k),night?c.DANGU1227_DEALS[k][0]:v,k); a.ok(c.matches(c.byId(k)));
    }
    for(const k of off){
      a.ok(!c.matches(c.byId(k)));c.state.cart=[{pid:k,oi:0,qty:1}];a.ok(c.cartStockIssue());
    }
    a.equal(price('pear-singo-home-5kg-1225'),9900);
    a.equal(price(one),stamp.startsWith('26')?4000:5000);
    a.equal(price('blueberry-chile-19-1220'),5500);
    a.equal(c.matches(c.byId(blue)),on || evening);
    a.equal(c.matches(c.byId(one)),!evening);
    for(const [k,[was,special]] of Object.entries(deals)){
      const p=c.byId(k);
      a.equal(price(k),on?special:(evening && updated[k] || was),k);
      a.equal(c.isPickupOnly(p,0),on);
      a.equal(c.timedSaleOf(p)?.price,on?special:undefined);
      if(on){
        a.ok(c.dealProducts().includes(p),k);
        a.ok(c.crateHtml(p).includes(special.toLocaleString('en-US')),k);
        c.state.cart=[{pid:k,oi:0,qty:1}];a.equal(c.payable(),special);
      }
    }
    const pack=c.byId(blue);
    c.state.cart=[{pid:blue,oi:0,qty:2}];
    a.equal(!c.cartStockIssue(),on || evening);
    if(evening) a.equal(c.isPickupOnly(pack,0),false);
    if(!on)continue;
    a.ok(c.isPickupOnly(pack,0));a.equal(c.payable(),19800);
    a.ok(c.crateHtml(pack).includes('9,900'));
    c.state.cart.push({pid:one,oi:0,qty:1});a.equal(c.payable(),24800);
    if(stamp==='27T10:00:00') a.match(c.dealTimerText(),/10시간/);
    if(stamp==='27T00:00:00') a.match(c.pickupSlots()[0].label,/10시/);
  }
}
console.log('PASS 12/27: 3 base, 2 retired, 7 pickup prices + bundle, timer, other packs, cart & closing');
