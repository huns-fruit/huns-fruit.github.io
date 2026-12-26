// 실제 결제, 주문 전송, 외부 사이트 접속 없이 완료 화면만 그린다.
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const body = {};
const c = vm.createContext({
  console, document:{}, window:{scrollTo(){}}, location:{search:"",href:"https://test.invalid/"},
  localStorage:{getItem:()=>null}, PurchaseWait:{waiting:()=>false,enabled:()=>true}
});
for (const f of ["js/core.js","js/catalog.js","js/shop.js"]) {
  vm.runInContext(fs.readFileSync(f,"utf8").replace(/\ninit\(\);\r?\nif \(typeof Business[^\n]+/,"\n"),c,{filename:f});
}
c.$ = id => id === "#doneBody" ? body : {addEventListener(){}};
c.$$ = () => [];
c.showView = view => assert.equal(view,"done");
c.bindBankCopy = () => {};
for (const mode of ["pickup","delivery"]) {
  const order = {no:"DEMO-123",mode,zone:mode === "pickup" ? "pickup" : "city",
    name:"테스트",addr:"예시",phone:"",pay:"카드",items:[],sub:0,total:0,status:"received"};
  for (const status of ["received","accepted",mode === "pickup" ? "ready" : "delivering","done","canceled","refunded"]) {
    c.state.orders = [{...order,status}];
    c.showDone(order);
    c.showDone(order);
    const html = body.innerHTML;
    assert.match(html,/id="doneOk"/);
    assert.match(html,/id="doneAgain"/);
    if (status === "canceled" || status === "refunded") {
      assert.doesNotMatch(html,/cafe\.naver\.com/);
      continue;
    }
    const links = [...html.matchAll(/<a class="done-cafe"[^>]*>.*?<\/a>/g)];
    assert.equal(links.length,1);
    assert.match(links[0][0],/href="https:\/\/cafe\.naver\.com\/wonjuhunine" target="_blank" rel="noopener noreferrer"/);
    assert.match(links[0][0],/네이버 카페 가입하기/);
    assert.doesNotMatch(links[0][0],/DEMO|테스트|예시/);
  }
  c.state.orders = [];
  c.showDone({...order,pay:"무통장입금"});
  assert.ok(body.innerHTML.indexOf("무통장") < body.innerHTML.indexOf("done-cafe"));
}
for (const title of ["결제 확인 중","결제를 취소했어요","결제를 마치지 못했어요"]) {
  c.tossDoneHead("!",title,"","");
  assert.doesNotMatch(body.innerHTML,/cafe\.naver\.com/);
}
console.log("포장·배달, 상태 변경, 입금, 결제 대기·취소·실패, 카페 링크 검증 통과");
