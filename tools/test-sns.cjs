// node --test tools/test-sns.cjs · 외부 통신, 실제 주문, 결제 및 개인 정보 없이 시험한다.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = path => fs.readFileSync(path,"utf8").replace(/\r/g,"");
const noop = () => {};
const store = () => {
  const data = new Map();
  return {getItem:k=>data.get(k) ?? null, setItem:(k,v)=>data.set(k,v), removeItem:k=>data.delete(k), data};
};
function context(options={},withSource=true) {
  const c = vm.createContext({URL,URLSearchParams,console,setTimeout,clearTimeout,sessionStorage:store(),
    localStorage:store(), document:{referrer:""}, location:{search:"",pathname:"/",hash:""},
    scrollTo:noop, history:{replaceState:noop}, ...options});
  c.window = c;
  if (withSource) vm.runInContext(read("js/order-source.js"),c);
  return c;
}
function visit(search,referrer,sessionStorage=store()) {
  const c = context({location:{search},document:{referrer},sessionStorage});
  c.HunineSource.capture();
  return c.HunineSource.current();
}
test("출처 표시 우선, 도메인 경계, 카페 구분, 출처 누락·결제 복귀",()=>{
  for (const [q,ref,value] of [
    ["?utm_source=Instagram","https://l.threads.com","link:instagram"],
    ["?utm_source=naver-blog","","link:naverblog"],["?utm_source=navercafe","","link:navercafe"],
    ["?utm_source=soso","https://m.cafe.naver.com","link:soso"],
    ["?utm_source=__proto__","","unknown"],["?utm_source=bad&utm_source=threads","","unknown"],
    ["","https://l.threads.com/?post=x","ref:threads"],["","https://www.threads.net/","ref:threads"],
    ["","https://m.cafe.naver.com/","ref:cafe"],["","https://cafe.naver.com/wonjuhunine/1","ref:navercafe"],
    ["","https://cafe.naver.com/wonjusmallmarket/1","ref:soso"],
    ["","https://m.blog.naver.com/","ref:naverblog"],["","https://m.place.naver.com/","ref:naverplace"],
    ["","https://www.band.us/page/1","ref:band"],["","https://m.search.naver.com/","ref:naversearch"],
    ["","https://badthreads.com/","unknown"],["","https://instagram.com.invalid/","unknown"],
    ["","https://payment-gateway.tosspayments.com/","unknown"],["","https://wonjuhunine.com","unknown"],
    ["?payment=success&utm_source=instagram","https://l.threads.com","unknown"],
    ["","https://naver.com/","unknown"],["","broken","unknown"],["","","unknown"]
  ]) assert.equal(visit(q,ref),value,q+" "+ref);
});
test("같은 탭 첫 출처 유지, 주소·주문번호 미저장, 한국 날짜 변경 및 저장소 차단",()=>{
  const mem = store();
  const first = visit("?utm_source=band&name=BAD","https://m.blog.naver.com/BAD",mem);
  assert.equal(visit("?utm_source=threads","",mem),first);
  assert.equal(visit("?payment=success&orderId=BAD","",mem),first);
  assert.equal(mem.data.size,1);
  assert.doesNotMatch([...mem.data.values()][0],/BAD|https|orderId/);
  mem.setItem("hunine_entry_v2",JSON.stringify({value:first,day:"1998-01-01"}));
  assert.equal(visit("","",mem),"unknown");
  const broken = {getItem(){throw Error()},removeItem(){throw Error()},setItem(){throw Error()}};
  assert.equal(visit("?utm_source=band","",broken),"link:band");
  const c = context({location:{search:"?utm_source=soso"}});
  vm.runInContext("Date.now=()=>Date.parse('2026-12-28T14:59:59Z')",c);
  c.HunineSource.capture();
  vm.runInContext("Date.now=()=>Date.parse('2026-12-28T15:00:00Z')",c);
  assert.equal(c.HunineSource.current(),"unknown");
});
function report(options={}) {
  const c = context({ROLE:"admin",historyDate:()=> "2026-12-28",...options});
  // 집계 내부 함수는 이 시험 환경에만 노출한다.
  vm.runInContext(read("js/sns-report.js").replace("window.SnsReport =", "window.testFns={classify,aggregate,range,load,search};window.SnsReport ="),c);
  return c;
}
const row = (id,extra={})=>({id,paid:true,paidBy:"manual",status:"received",total:30000,snsSource:"link:band",...extra});
test("접수와 결제 분리, 전액·부분 취소, 확인 대기, 중복 제거 및 출처별 금액",()=>{
  const c = report();
  const data = c.testFns.aggregate([
    row(1),row(1),row(2,{paid:false,status:"done"}),row(3,{status:"canceled"}),
    row(4,{status:"cancelled",paid:false}),row(5,{refundStatus:"CANCELED"}),
    row(6,{refundStatus:"PARTIAL_CANCELED",remaining:19000}),
    row(7,{refundStatus:"PARTIAL_CANCELED",refundAmount:4000}),row(8,{paid:"true"}),
    row(9,{snsSource:"ref:threads",paidBy:"card",approval:"mock",cardAmount:30000}),
    row(10,{snsSource:"unknown"}),row(11,{snsSource:null}),row(12,{total:"invalid"}),
    row(13,{paid:false,cardAmount:30000}),row(14,{refundAt:"mock"}),row(15,{balance:0})
  ]);
  assert.equal(data.all.orders,15);
  assert.equal(data.all.paid,5);
  assert.equal(data.all.net,139000);
  assert.equal(data.all.waiting,2);
  assert.equal(data.all.canceled,4);
  assert.equal(data.all.partial,1);
  assert.equal(data.all.review,4);
  assert.equal(data.known,3);
  assert.equal(data.list[0].net,49000);
  assert.equal(data.list[0].links,2);
  assert.equal(data.list.length,4);
  assert.equal(c.SnsReport.label("ref:<img>"),"출처 미확인");
  assert.equal(c.SnsReport.label(null),"기록 없음");
  assert.equal(c.testFns.classify(row(16,{cardAmount:12000})).kind,"review");
  assert.equal(c.testFns.classify(row(17,{refundStatus:"PARTIAL_CANCELED",remaining:34000})).kind,"review");
  assert.equal(c.testFns.classify(row(18,{refundStatus:"PENDING",remaining:1000})).kind,"review");
  assert.equal(c.testFns.classify(row(19,{remaining:3000,balance:1000})).kind,"review");
});
test("한국시간 범위, 100건 이후 페이지, 주문 조회용 최소 필드, 실패 시 불완전 합산 금지",async()=>{
  const c = report(), f = c.testFns;
  const range = f.range("2026-12-27","2026-12-28");
  assert.equal(decodeURIComponent(range),"&created_at=gte.2026-12-26T15:00:00.000Z&created_at=lt.2026-12-28T15:00:00.000Z");
  assert.equal(f.range("2026-12-28","2026-12-29"),null);
  assert.equal(f.range("2026-11-01","2026-12-28"),null);
  assert.equal(f.range("2026-12-28","2026-12-27"),null);
  const pages = [];
  c.sbCallBounded = async path=>{
    assert.doesNotMatch(path,/phone|addr|paymentKey|->pg,|->refund,|name|items|gate|memo/);
    assert.match(path,/data->>mode=in\.\(delivery,pickup\)/);
    const offset = Number(path.split("offset=")[1]);
    pages.push(offset);
    return Array.from({length:offset ? 6 : 100},(_,i)=>row(i+1+offset));
  };
  const r = await f.load(range,()=>true);
  assert.deepEqual(pages,[0,100]);
  assert.equal(r.all.paid,106);
  c.sbCallBounded = async ()=>{throw Error("offline")};
  await assert.rejects(f.load(range,()=>true));
});
test("주문 작성부터 무통장 접수와 카드 복귀까지, 추적 코드가 없어도 주문 가능",async()=>{
  for (const [method,src] of [["bank",true],["card",true],["bank",false]]) {
    const c = context({PurchaseWait:{waiting:()=>false,linked:()=>false,orderFields:async()=>({}),clearOrder:noop},
      location:{search:"?utm_source=soso"},alert:msg=>assert.fail(msg)},src);
    if (!src) assert.equal(vm.runInContext("window.HunineSource",c),undefined);
    for (const file of ["core","catalog","shop"]) vm.runInContext(read("js/"+file+".js").replace("\ninit();","\n"),c);
    const no = ()=>false, price = ()=>30000;
    const slot = {key:"test",date:"2026-12-28",label:"테스트"};
    let captured;
    Object.assign(c,{
      CARD_PAYMENT_ENABLED:true,orderPaused:no,$:()=>({}),syncHeungeopZone:no,cartHasSameDayItem:no,
      cartStockIssue:no,pickupOnlyIssue:no,meetMin:()=>true,curSlot:()=>slot,qtyOf:no,updatePayBtn:noop,
      blockReason:no,selectedDeliveryFreshness:no,businessCheckout:no,byId:()=>({id:"example",name:"모의"}),
      optOf:no,linePrice:price,subtotal:price,payable:price,pickupDealOf:()=>null,stockOf:()=>null,
      corePullCatalogValue:async()=>null,saveRecent:noop,decStock:noop,showDone:noop,sbOn:()=>true,
      sbRpc:async (fn,{p_order})=>{
        if (fn==="retail_card_prepare") return {ready:true,no:p_order.no};
        assert.equal(fn,"place_order");
        captured = p_order;
        return {ok:true,code:"ok",no:p_order.no,notified:true};
      },
      tossPay:async (sum,title,order)=>c.tossPendingSave(order),tossOrderName:()=>"test",tossDoneHead:noop,
      fetch:async (url,opt)=>{assert.equal(url,c.TOSS_CONFIRM_URL);captured=JSON.parse(opt.body).order;return {json:async()=>({ok:true})}}
    });
    Object.assign(c.state,{view:"checkout",mode:"pickup",zone:"pickup",cart:[{pid:"example",qty:1,oi:0}],
      form:{name:"테스트",phone:"0000000000",agree:true,pay:method}});
    await c.pay();
    if (method==="card") {
      const {ord} = JSON.parse(c.localStorage.getItem(c.TOSS_PENDING_KEY));
      assert.equal(ord.snsSource,"link:soso");
      c.location.search = "?payment=success&paymentKey=mock&orderId="+ord.no+"&amount=30000";
      await c.tossReturn();
    }
    assert.equal(captured.snsSource,src ? "link:soso" : undefined);
    assert.equal(captured.total,30000);
    assert.equal(captured.paid,undefined);
  }
});
test("통계 스크립트 연결, 이전 방문 로그 비활성 및 직원 진입 제한",()=>{
  for (const [file,after] of [["index.html","shop.js"],["admin.html","sns-report.js"],["parcel.html","parcel-checkout.js"]]) {
    const html=read(file);
    assert.ok(html.includes("js/order-source.js?") && html.indexOf("js/order-source.js?") < html.indexOf("js/"+after));
    assert.doesNotMatch(html,/js\/channel\.js/);
  }
  assert.match(read("js/admin.js"),/t === "sns" && \(ROLE !== "admin"/);
  assert.match(read("admin.html"),/id="snsTabBtn" hidden/);
  const c = report({ROLE:"staff",sbCallBounded:()=>assert.fail("staff")});
  assert.equal(c.SnsReport.open(),undefined);
});
test("관리자 화면 합계·홍보 링크·통신 실패·탭 이탈 직후 응답",async()=>{
  class Element {
    constructor(){ this.nodes=[];this.dataset={};this.attrs={};this.value="";this.txt=""; }
    get textContent(){return this.txt+this.nodes.map(x=>x.textContent).join("");}
    set textContent(t){this.txt=t;this.nodes=[];}
    appendChild(c){this.nodes.push(c);}
    setAttribute(k,v){this.attrs[k]=v;}
    querySelectorAll(){return this.nodes;}
  }
  const elements = {};
  for (const id of ["snsFrom","snsTo","snsStatus","snsResults","snsForm","snsPeriods","snsLinks"]) {
    assert.ok(read("admin.html").includes('id="'+id+'"'));
    elements[id]=new Element();
  }
  for (const n of [0,1,7,30]) {
    const b=new Element();b.dataset.period=""+n;elements.snsPeriods.appendChild(b);
  }
  const doc = {getElementById:id=>elements[id], createElement:()=>new Element()};
  const c = report({document:doc,sbCallBounded:async()=>[row(1),row(2,{paid:false}),row(3,{snsSource:"ref:threads"})]});
  await c.SnsReport.open();
  const out=elements.snsResults;
  assert.match(out.textContent,/전체 결제 2건 중 출처 확인 2건/);
  assert.match(out.textContent,/60,000원/);
  assert.match(out.textContent,/미입금 1건/);
  assert.match(out.textContent,/스레드/);
  const links=elements.snsLinks.nodes.map(div=>div.nodes[0].value);
  assert.ok(links.includes("https://wonjuhunine.com/?utm_source=soso"));
  assert.ok(links.includes("https://wonjuhunine.com/?utm_source=navercafe"));
  assert.ok(links.every(link=>!link.includes("daangn")&&!link.includes("threads")&&
    visit(new URL(link).search,"")==="link:"+new URL(link).searchParams.get("utm_source")));
  c.sbCallBounded=async()=>{throw Error()};
  await elements.snsPeriods.nodes[1].onclick();
  assert.match(elements.snsStatus.textContent,/불러오지 못했어요/);
  assert.equal(out.textContent,"");
  let release;
  c.sbCallBounded=()=>new Promise(resolve=>{release=resolve});
  const task=c.SnsReport.open();
  c.SnsReport.close(); release([row(1)]); await task;
  assert.equal(out.textContent,"");
  assert.equal(elements.snsLinks.nodes.length,links.length);
});
test("택배는 기존 3개 코드만 이어받고 네이버 카페 공통 도메인·지원 밖 출처를 단정하지 않는다",async()=>{
  for(const [ref,expected] of [["https://l.threads.com","threads"],["https://instagram.com","instagram"],
    ["https://cafe.naver.com/wonjuhunine/1","navercafe"],["https://cafe.naver.com/",null],["https://band.us",null]]) {
    const mem = store();
    visit("",ref,mem);
    let value;
    const c=context({sessionStorage:mem,document:{getElementById:()=>({}),addEventListener:noop,referrer:"https://wonjuhunine.com/"},
      MutationObserver:class{observe(){}},
      sbRpc:async(_,arg)=>{
        if(arg.op==="visit"){value=arg.x.source;return {sid:"sample"};}
        return {ok:true};
      }});
    vm.runInContext(read("js/parcel-checkout.js"),c);
    await c.ParcelCheckout.submit({});
    assert.equal(value,expected);
  }
});
