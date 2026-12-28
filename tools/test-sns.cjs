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
const mockDate = (time="2026-12-28T14:55:00Z") => async (url,opts)=>{
  assert.equal(url,"/js/order-source.js");
  assert.equal(opts.method,"HEAD");
  assert.equal(opts.credentials,"omit");
  assert.equal(opts.referrerPolicy,"no-referrer");
  return {ok:true,headers:{get:key=>key==="date"?new Date(time).toUTCString():null}};
};
function context(options={},withSource=true,announced="2026-12-01") {
  const c = vm.createContext({URL,URLSearchParams,console,setTimeout,clearTimeout,sessionStorage:store(),
    performance:{now:()=>0}, fetch:mockDate(),
    localStorage:store(), document:{referrer:""}, location:{search:"",pathname:"/",hash:""},
    scrollTo:noop, history:{replaceState:noop}, ...options});
  c.window = c;
  if (withSource) vm.runInContext(read("js/order-source.js")
    .replace(/const noticeDay = "[\d-]*";/,'const noticeDay = "'+announced+'";'),c);
  return c;
}
async function visit(search,referrer,sessionStorage=store(),time) {
  const c = context({location:{search},document:{referrer},sessionStorage,fetch:mockDate(time)});
  await c.HunineSource.capture();
  return c.HunineSource.current();
}
test("출처 표시 우선, 도메인 경계, 카페 구분, 출처 누락·결제 복귀",async()=>{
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
    ["","https://naver.com/","ref:other"],["","https://map.naver.com/","ref:other"],
    ["","https://www.google.co.kr/","ref:other"],["","https://www.google.com/","ref:other"],
    ["","https://m.daum.net/","ref:other"],["","https://badgoogle.com/","unknown"],
    ["","android-app://com.sample","unknown"],["?utm_source=qr","","link:qr"],
    ["","broken","unknown"],["","","unknown"]
  ]) assert.equal(await visit(q,ref),value,q+" "+ref);
});
test("같은 탭 첫 홍보 링크 우선, 주소·주문번호 미저장, 자정 통과와 3시간 만료, 저장소 차단",async()=>{
  const mem = store();
  assert.equal(await visit("","https://m.search.naver.com/",mem),"ref:naversearch");
  const first = await visit("?utm_source=band&name=BAD","https://m.blog.naver.com/BAD",mem);
  assert.equal(first,"link:band");
  assert.equal(await visit("?utm_source=threads","",mem),first);
  assert.equal(await visit("?payment=success&orderId=BAD","",mem),first);
  assert.equal(mem.data.size,1);
  assert.doesNotMatch([...mem.data.values()][0],/BAD|https|orderId/);
  assert.equal(await visit("","",mem,"2026-12-28T15:05:00Z"),first);
  assert.equal(await visit("","",mem,"2026-12-28T17:55:00Z"),"unknown");
  assert.equal(mem.data.size,0);
  const broken = {getItem(){throw Error()},removeItem(){throw Error()},setItem(){throw Error()}};
  assert.equal(await visit("?utm_source=band","",broken),"link:band");
  let elapsed=0;
  const c = context({location:{search:"?utm_source=soso"},performance:{now:()=>elapsed}});
  await c.HunineSource.capture();
  elapsed=3*3600000;
  assert.equal(c.HunineSource.current(),"unknown");
});
test("공지 전·날짜 오류·서버 시각 미확인 시 기록 금지, 연말 공지 뒤 만 7일이 지난 다음 날 한국 0시 시행",async()=>{
  for (const [day,clock,active] of [
    ["",mockDate(),false],["2026-02-30",mockDate(),false],
    ["2026-12-28",async()=>{throw Error("offline")},false],
    ["2026-12-28",async()=>({ok:true,headers:{get:()=>null}}),false],
    ["2026-12-28",mockDate("2027-01-04T14:59:59Z"),false],
    ["2026-12-28",mockDate("2027-01-04T15:00:00Z"),true]
  ]) {
    const c=context({location:{search:"?utm_source=band"},fetch:clock},true,day);
    vm.runInContext("Date.now=()=>Date.parse('2050-01-01T00:00:00Z')",c);
    await c.HunineSource.capture();
    assert.equal(c.HunineSource.current(),active?"link:band":undefined);
    assert.equal(c.sessionStorage.data.size,active?1:0);
    if(day==="2026-12-28")assert.equal(c.HunineSource.notice.effective,"2027-01-05");
  }
});
test("개인정보처리방침 공지·시행일과 실제 기록 기준 일치, 기존 공지 보존",()=>{
  for(const published of ["","2026-12-28"]) {
    const c=context({},true,published);
    for(const file of ["core","catalog","shop"])vm.runInContext(read("js/"+file+".js").replace("\ninit();","\n"),c);
    const body=c.POLICIES.privacy.body;
    assert.match(body,/2026년 12월 31일 \(2026년 12월 24일 공지/);
    if(!published)assert.doesNotMatch(body,/주문별 유입 경로 안내|주문 시\(자동\)/);
    else {
      assert.match(body,/2026년 12월 28일 공지 · 2027년 1월 5일 오전 0시/);
      assert.match(body,/주문 시\(자동\).*유입 채널과 확인 방식/);
      assert.match(body,/최대 3시간/);
      assert.match(body,/주문 기록과 함께 삭제/);
    }
  }
});
test("공지일 준비는 임시 복사본에서만 시험, 한국 날짜와 세 화면 버전 일치, 최초 날짜 덮어쓰기 금지",async t=>{
  const {prepare}=await import("./prepare-sns-notice.mjs");
  const path=require("node:path");
  const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"sns-notice-fixture-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.mkdirSync(path.join(dir,"js"));
  const pages=["index.html","admin.html","parcel.html"];
  for (const name of pages) fs.writeFileSync(path.join(dir,name),read(name));
  const file=path.join(dir,"js/order-source.js");
  fs.writeFileSync(file,read("js/order-source.js").replace(/const noticeDay = "[\d-]*";/,'const noticeDay = "";'));
  const now=Date.parse("2026-12-27T15:00:00Z");
  assert.equal(prepare(dir,now),"2026-12-28");
  for(const name of pages) assert.match(read(path.join(dir,name)),/js\/order-source\.js\?v=20261228-sns-notice"/);
  const c=context({location:{search:"?utm_source=qr"},fetch:mockDate("2027-01-04T15:00:00Z")},false);
  vm.runInContext(read(file),c);
  await c.HunineSource.capture();
  assert.equal(c.HunineSource.notice.effective,"2027-01-05");
  assert.equal(c.HunineSource.current(),"link:qr");
  assert.throws(()=>prepare(dir,now+86400000),/최초 공지일/);
  assert.match(read(file),/const noticeDay = "2026-12-28"/);
});
test("공개 공지 버튼과 처리방침 날짜, 시행 1초 전·직후, 서버 시각 누락",async()=>{
  assert.match(read("index.html"),/id="sourceNotice" data-policy="privacy"/);
  const real=read("js/order-source.js").match(/const noticeDay = "([\d-]+)";/)[1];
  assert.equal(real,"2026-12-28");
  for (const [time,enabled] of [["2027-01-04T14:59:59Z",false],["2027-01-04T15:00:00Z",true],[null,false]]) {
    const banner={hidden:true}, caption={};
    const c=context({document:{referrer:"https://l.threads.com",getElementById:id=>id==="sourceNotice"?banner:caption},
      fetch:time?mockDate(time):async()=>({ok:true,headers:{get:()=>null}})},true,real);
    for(const f of ["core","catalog","shop"])vm.runInContext(read("js/"+f+".js").replace("\ninit();","\n"),c);
    c.showSourceNotice();
    await c.HunineSource.capture();
    assert.equal(banner.hidden,enabled);
    assert.match(caption.textContent,/1월 5일 시행/);
    assert.match(c.POLICIES.privacy.body,/2026년 12월 28일 공지 · 2027년 1월 5일 오전 0시/);
    assert.equal(c.HunineSource.current(),enabled?"ref:threads":undefined);
  }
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
  assert.equal(c.testFns.classify(row(20,{status:"canceled",refundStatus:"CANCELED",refundAt:"mock"})).kind,"canceled");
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
  for (const [method,src,day] of [["bank",true],["card",true],["bank",false],["bank",true,""],["card",true,""]]) {
    const c = context({PurchaseWait:{waiting:()=>false,linked:()=>false,orderFields:async()=>({}),clearOrder:noop},
      location:{search:"?utm_source=soso"},alert:msg=>assert.fail(msg)},src,day);
    if (!src) assert.equal(vm.runInContext("window.HunineSource",c),undefined);
    for (const file of ["core","catalog","shop"]) vm.runInContext(read("js/"+file+".js").replace("\ninit();","\n"),c);
    if(src)await c.HunineSource.capture();
    const tracked=src && day!=="";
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
      assert.equal(ord.snsSource,tracked?"link:soso":undefined);
      c.location.search = "?payment=success&paymentKey=mock&orderId="+ord.no+"&amount=30000";
      await c.tossReturn();
    }
    assert.equal(captured.snsSource,tracked ? "link:soso" : undefined);
    assert.equal(Object.hasOwn(captured,"snsSource"),tracked);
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
  for (const id of ["snsFrom","snsTo","snsNotice","snsStatus","snsResults","snsForm","snsPeriods","snsLinks"]) {
    assert.ok(read("admin.html").includes('id="'+id+'"'));
    elements[id]=new Element();
  }
  for (const n of [0,1,7,30]) {
    const b=new Element();b.dataset.period=""+n;elements.snsPeriods.appendChild(b);
  }
  const doc = {getElementById:id=>elements[id], createElement:()=>new Element()};
  const c = report({document:doc,sbCallBounded:async()=>[row(1,{status:"done"}),row(2,{paid:false}),row(3,{snsSource:"ref:threads"})]});
  await c.SnsReport.open();
  const out=elements.snsResults;
  assert.match(out.textContent,/결제 2건 중 출처 확인 2건/);
  assert.match(out.nodes[0].textContent,/결제 확인 금액/);
  assert.equal(out.nodes[0].nodes[1].textContent,"60,000원");
  assert.match(out.nodes[0].nodes[2].textContent,/토스나 계좌로 직접 환불한 금액은 이 합계에서 빠지지 않았어요/);
  assert.match(out.textContent,/60,000원/);
  assert.match(out.textContent,/미입금 1건/);
  assert.match(out.textContent,/스레드/);
  const links=elements.snsLinks.nodes.map(div=>div.nodes[0].value);
  assert.ok(links.includes("https://wonjuhunine.com/?utm_source=soso"));
  assert.ok(links.includes("https://wonjuhunine.com/?utm_source=navercafe"));
  assert.ok(links.includes("https://wonjuhunine.com/?utm_source=qr"));
  for (const link of links) {
    assert.doesNotMatch(link,/daangn|threads/);
    assert.equal(await visit(new URL(link).search,""),"link:"+new URL(link).searchParams.get("utm_source"));
  }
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
    await visit("",ref,mem);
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
test("택배는 공지 전에는 기존 명시 링크 세 종류 외에 새 출처를 기록하지 않는다",async()=>{
  for (const [search,expected] of [["",null],["?utm_source=threads","threads"],["?utm_source=qr",null]]) {
    let source;
    const c=context({location:{search},document:{getElementById:()=>({}),addEventListener:noop,referrer:"https://instagram.com/"},
      MutationObserver:class{observe(){}},sbRpc:async(_,arg)=>{
        if(arg.op==="visit"){source=arg.x.source;return {sid:"mock"};}
        return {ok:true};
      }},true,"");
    vm.runInContext(read("js/parcel-checkout.js"),c);
    await c.ParcelCheckout.submit({});
    assert.equal(source,expected);
    assert.equal(c.sessionStorage.getItem("hunine_entry_v3"),null);
  }
});
