// 상품 화면과 서버 가격표만 대조한다. 주문이나 결제 요청은 보내지 않는다.
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
let now = Date.parse("2026-12-26T10:40:00+09:00");
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now(){ return now; }
}
const c = vm.createContext({
  Date:Clock,console,window:{},document:{},localStorage:{getItem:()=>null},
  location:{search:"",href:"https://test.invalid/"},
  PurchaseWait:{waiting:()=>false,enabled:()=>true}
});
for(const file of ["js/core.js","js/catalog.js","js/shop.js"]){
  const source=fs.readFileSync(file,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n");
  vm.runInContext(source,c,{filename:file});
}
const sql=fs.readFileSync("supabase/migrations/20261226013849_dangu_schi_123.sql","utf8");
const items=JSON.parse(sql.match(/additions constant jsonb := '([^']+)'/)[1]);
const rows=[1,2,3].map((n,i)=>["strawberry-schi-"+n+"-1226","스치딸기 "+n+"번",[28000,27000,24000][i]]);
assert.deepEqual(items,Object.fromEntries(rows.map(([id,,price])=>[id,price])));
assert.equal(new Set(c.PRODUCTS.map(p=>p.id)).size,c.PRODUCTS.length);
for(const file of ["admin.html","index.html"]){
  assert.ok(fs.readFileSync(file,"utf8").includes("js/catalog.js?v=20261226-schi123"));
}
const overrides=Object.fromEntries(rows.map(([id,,price])=>[id,{
  price,priceRevision:"20261129-retail2",priceExplicit:true,soldout:false,stockRevision:"20261129-retail2"
}]));
for (const stamp of ["2026-12-26T10:40","2026-12-26T21:30","2026-12-27T10:30"]){
  now=Date.parse(stamp+":00+09:00");
  for(const mode of ["delivery","pickup"]){
    c.state.mode=mode;
    for(const catalog of [{},overrides]){
      c.state.catalog=catalog;
      c.state.cart=[];
      c.state.q="";
      c.state.filter="all";
      const corner=c.cornerList().find(x=>x.key==="strawberry");
      for(const [pid,name,price] of rows){
        const p=c.byId(pid);
        assert.ok(p && c.isStrawberryProduct(p));
        assert.equal(c.PRODUCTS.filter(x=>x.name===name).length,1);
        assert.deepEqual([p.name,p.origin,p.unit,p.price],[name,"국내산","1kg",price]);
        assert.ok(corner.items.includes(p));
        assert.ok(!c.isSold(p)&&!c.isPickupOnly(p,0));
        assert.equal(c.priceOf(p,0),price);
        c.state.filter="fruit";
        for(const q of [name,name.replace(" ",""),"스치"]){
          c.state.q=q;
          assert.ok(c.matches(p),q);
        }
        const html=c.crateHtml(p);
        for(const label of [name,"국내산","1kg",c.money(price)+"원"]){
          assert.ok(html.replace(/<[^>]+>/g,"").includes(label),label);
        }
        if (p.img){
          assert.ok(fs.existsSync(c.IMG[p.img]) && html.includes(c.IMG[p.img]));
        }else assert.ok(html.includes("예시"));
        const line={pid,oi:0,qty:1};
        c.state.cart.push(line);
        assert.ok(c.cartRowHtml(line).includes(c.money(price)+"원"));
      }
      assert.equal(c.cartStockIssue(),"");
      assert.equal(c.subtotal(),79000);
      assert.equal(c.priceOf(c.byId("strawberry-schi-5-1226"),0),18800);
      assert.equal(c.priceOf(c.byId("strawberry-schi-3-1223"),0),22000);
    }
  }
}
console.log("통과 | 스치딸기 1~3번, 각 1kg 합계 79,000원 | 포장·배달, 검색·사진·장바구니, 기존 상품, 서버 가격표");
