const fs=require('fs'), vm=require('vm'), assert=require('node:assert/strict');
const c={console,localStorage:{getItem:()=>null},window:{},document:{},location:{search:"",href:"https://test.invalid/"}};
vm.createContext(c);
for (const file of ['js/core.js','js/catalog.js','js/shop.js']) vm.runInContext(fs.readFileSync(file,'utf8').replace(/\ninit\(\);\nif \(typeof Business[^\n]+/,'\n'),c,{filename:file});
vm.runInContext(`
  setQAClock = function(t){ koreanStamp = function(){return t;}; };
  var ids=Object.keys(DANGU1218_DEALS);
  var prices=[18800,21800,6900,7500,15000,17800];
  var regular=[18800,22800,6900,7900,15000,18800];
  var stocks=[30,30,null,null,20,10];
  ids.forEach(function(id,i){ state.catalog[id]={price:regular[i],priceExplicit:true,stockRevision:PRICE_REVISION}; if(stocks[i]!==null)state.catalog[id].stock=stocks[i]; });
  state.filter="all";state.q="";
`,c);
const v=(s)=>vm.runInContext(s,c);
v('setQAClock("2026-12-18 20:59")');
assert.equal(v('ids.filter((id,i)=>i%2===0).every(id=>!productAvailable(byId(id)))'),true);
v('setQAClock("2026-12-18 21:00")');
assert.equal(v('JSON.stringify(dangu1218Sort(PRODUCTS.filter(matches)).slice(0,6).map(p=>p.id))'),v('JSON.stringify(ids)'));
assert.equal(v('JSON.stringify(dealProducts().slice(0,6).map(p=>p.id))'),v('JSON.stringify(ids)'));
for(const mode of ['delivery','pickup']){
 v('state.mode='+JSON.stringify(mode));
 assert.equal(v('JSON.stringify(ids.map(id=>priceOf(byId(id),0)))'),v('JSON.stringify(prices)'));
 assert.equal(v('ids.every(id=>!isSold(byId(id)))'),true);
}
v('setQAClock("2026-12-18 23:59")');
assert.equal(v('linePrice({pid:ids[1],oi:0})'),21800);
v('setQAClock("2026-12-19 00:00")');
assert.equal(v('ids.filter((id,i)=>i%2===0).every(id=>isSold(byId(id)))'),true);
assert.equal(v('dangu1218Sort(PRODUCTS.slice()).map(p=>p.id).join()'),v('PRODUCTS.map(p=>p.id).join()'));
assert.equal(v('ids.every((id,i)=>i%2===0||priceOf(byId(id),0)===regular[i])'),true);
assert.equal(v('byId("shine-normal-2kg-3-1206").price'),12800);
console.log('PASS: 6 products first in menu and deals, prices in both modes, cart price, exact midnight expiry and return to normal.');
