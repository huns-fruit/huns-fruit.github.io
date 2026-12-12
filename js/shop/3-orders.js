/* shop/3-orders.js — 받는 시간·일요일 규칙, 주문 저장소, 입금·토스 결제, 새 주문 알림
   shop 화면 코드를 나눈 3/6번째 파일. 모두 전역 함수이고, HTML 에서 1→6 순서로 불러온다. */
/* ── 받는 시간 선택 ── */
function ctxKey(){ return state.mode === "pickup" ? "pickup" : "delivery_" + state.zone; }
/* ── 일요일은 배달 쉼 (2026-11-27 사장님: "일요일 항상 배달불가 · 직원이 없음") ──
   배달 날짜가 일요일이 되는 받는 시간은 빼고, 그 자리에 월요일 오전 배달을 넣는다. 포장은 그대로. */
var SLOT_DAY_OFFSET = {today_pm:0, tomorrow_am:1, dayafter_am:2};
function kstWeekday(){ return kstDate().getDay(); }          /* 0 = 일요일 */
function isSundayKst(){ return kstWeekday() === 0; }
function slotOnSunday(key){ var off = SLOT_DAY_OFFSET[key]; return off !== undefined && (kstWeekday() + off) % 7 === 0; }
/* 다음 배달 아침이 언제인지 — 토요일이면 일요일을 건너뛰어 '월요일' */
function nextDeliveryMorningWord(){ return kstWeekday() === 6 ? "월요일" : "내일"; }
/* ── 월요일 배달 막기 (2026-11-28 사장님: "일요일 배달 안 하니까 지금 재고를 월요일에 줄 수 없어") ──
   월요일이 아닌 날 들어오는 배달 주문은 월요일로 넘기지 않는다(금요일의 '월요일 오전'도 뺌).
   그래서 토요일 낮 12시 이후 ~ 일요일 하루는 배달 주문을 받지 않고 포장만. */
function slotLandsMonday(key){
  if (key === "monday_am") return true;
  var off = SLOT_DAY_OFFSET[key];
  return off !== undefined && (kstWeekday() + off) % 7 === 1;
}
/* ── 일요일 밤 9시 이후 월요일 오전 배달 예약 (2026-11-29 사장님 지시) ──
   일요일 밤 9시에 월요일 가격·재고를 올리고 나면 내일(월요일) 오전 배달 예약 주문을 받는다.
   일요일 00:00~20:59 는 지금처럼 배달(오늘·월요일 모두) 불가, 매장 포장만. */
var SUNDAY_NIGHT_OPEN_H = 21;
function sundayNightOpen(){ return kstWeekday() === 0 && kstDate().getHours() >= SUNDAY_NIGHT_OPEN_H; }
function slotAllowed(key){
  var wd = kstWeekday();
  if (sundayNightOpen()) return slotLandsMonday(key);
  if (wd !== 1 && slotLandsMonday(key)) return false;
  /* 토·일요일 주문은 그날 받는 배달만 (일요일 재고를 화요일로 넘기지도 않음) */
  if ((wd === 6 || wd === 0) && SLOT_DAY_OFFSET[key] !== 0) return false;
  return true;
}
function weekendDeliveryOff(){
  if (ctxKey() === "pickup") return false;
  return slotListRaw().filter(function(s){ return slotAllowed(s.key); }).length === 0;
}
function slotList(){
  var list = slotListRaw();
  if (ctxKey() === "pickup") return list;
  if (kstWeekday() !== 1){
    list = list.filter(function(s){ return slotAllowed(s.key); });
    /* 고를 배달 시간이 없으면 자리만 남긴다(주문은 blockReason 이 막음) */
    if (!list.length) list = [{key:"none", label:"배달 쉼", sub:"일요일 밤 9시부터 월요일 배달 예약", eta:"배달 쉼"}];
  }
  return list;
}
function slotListRaw(){
  if (ctxKey() === "pickup") return pickupSlots();
  var outer = ctxKey() === "delivery_outer";
  var list = SLOT_DEF[ctxKey()] || SLOT_DEF.delivery_city;
  /* 낮 12시가 지나면 오늘 오후 배달은 받지 않고 내일 오전 배송으로 접수한다 */
  if (ctxKey() === "delivery_city" && deliveryClosed()){
    list = list.filter(function(s){ return s.key !== "today_pm"; });
  }
  var hadSunday = list.some(function(s){ return slotOnSunday(s.key); });
  list = list.filter(function(s){ return !slotOnSunday(s.key); });
  if (kstWeekday() === 6){
    /* 토요일: '모레 오전'은 월요일이니 헷갈리지 않게 요일로 적는다 */
    list = list.map(function(s){
      return s.key === "dayafter_am" ? {key:"monday_am", label:"월요일 오전 배송", sub:"일요일은 배달 쉬어요", eta:"월요일 오전 배송"} : s;
    });
  }
  var hasMonday = list.some(function(s){
    if (s.key === "monday_am") return true;
    var off = SLOT_DAY_OFFSET[s.key];
    return off !== undefined && (kstWeekday() + off) % 7 === 1;
  });
  if (hadSunday && !hasMonday){
    var w = outer ? "배송" : "배달";
    list = list.concat([{key:"monday_am", label:"월요일 오전 " + w, sub:"일요일은 배달 쉬어요", eta:"월요일 오전 " + w}]);
  }
  return list;
}
function sundayBannerHtml(){
  var t = isSundayKst() ? "일요일은 배달을 쉬어요 · 밤 9시 이후부터 월요일 오전 배달 예약이 열려요" : "내일(일요일)은 배달을 쉬어요";
  return '<div class="banner closed"><b><span class="bn-ico">🗓️</span>' + t + '</b>'
    + '<small>재고가 맞지 않아 월요일 배달 주문은 일요일 밤 9시부터 받아요 · 매장 포장은 ' + pickupHoursAt(isSundayKst() ? 0 : 1) + ' 가능해요</small>'
    + '<div class="chips"><button data-mode="pickup">🏪 포장으로 바꾸기</button></div></div>';
}
/* 일요일 밤 9시 이후 — 월요일 오전 배달 예약 안내 */
function sundayNightBannerHtml(){
  return '<div class="banner closed"><b><span class="bn-ico">🌙</span>월요일 오전 배달 예약 주문을 받고 있어요</b>'
    + '<small>일요일은 배달을 쉬어요 · 지금 주문하시면 내일(월요일) 오전에 배달해 드려요</small></div>';
}
/* ── 현금영수증 표기 ── */
function receiptLabel(t){
  if (t === "income") return "소득공제(휴대폰번호)";
  if (t === "expense") return "지출증빙(사업자번호)";
  return "";
}
function rcptHtml(){
  var f = state.form, t = f.receiptType || "none";
  function c(k, label){ return '<button data-rcpt="' + k + '"' + (t === k ? ' class="on"' : '') + ' aria-pressed="' + (t === k) + '">' + label + '</button>'; }
  var h = '<div class="rcpt" id="rcptBox"><div class="rcpt-h"><b>🧾 현금영수증 신청 (선택)</b>'
    + '<small>현금·계좌이체로 보내실 때 발급해 드려요 · 카드 결제는 자동 발급</small></div><div class="chips">'
    + c("none", "안 함") + c("income", "소득공제 · 휴대폰번호") + c("expense", "지출증빙 · 사업자번호")
    + '</div>';
  if (t !== "none"){
    h += '<div class="field"><label for="ckRcptNo">' + (t === "expense" ? "사업자번호" : "휴대폰번호") + '</label>'
      + '<input id="ckRcptNo" inputmode="numeric" value="' + esc(f.receiptNo) + '" placeholder="' + (t === "expense" ? "123-45-67890" : "010-0000-0000") + '">'
      + '<span class="fhint">현금영수증을 발급할 번호예요</span></div>';
  }
  return h + '</div>';
}
function curSlot(){
  var list = slotList(), want = state.slots[ctxKey()];
  for (var i=0;i<list.length;i++) if (list[i].key === want) return list[i];
  return list[0];
}
function slotBoxHtml(inBanner){
  var list = slotList(), cur = curSlot(), h = "";
  h += '<div class="slotbox' + (inBanner ? ' inbanner' : '') + '">'
    +  '<div class="ct">🕞 받는 시간 <em>' + (state.mode === "pickup" ? "매장 픽업 · " + pickupHoursNow() : "배달 일정") + '</em></div>'
    +  '<div class="slots">';
  for (var i=0;i<list.length;i++){
    var s = list[i];
    h += '<button class="slot' + (s.key === cur.key ? ' on' : '') + '" data-slot="' + s.key + '" aria-pressed="' + (s.key === cur.key) + '">'
      + '<b>' + s.label + '</b><small>' + s.sub + '</small></button>';
  }
  return h + '</div></div>';
}

/* ── 주문 저장소 (사장님 페이지와 공유) ── */
function myOrderNos(){
  try { var d = JSON.parse(localStorage.getItem(MINE_KEY) || "[]"); return Array.isArray(d) ? d : []; }
  catch(e){ return []; }
}
function rememberMyOrder(no){
  var list = myOrderNos();
  if (list.indexOf(no) < 0) list.unshift(no);
  try { localStorage.setItem(MINE_KEY, JSON.stringify(list.slice(0, 50))); } catch(e){}
}
function loadOrders(){
  try { var d = JSON.parse(localStorage.getItem(ORDERS_KEY) || "[]"); state.orders = Array.isArray(d) ? d : []; }
  catch(e){ state.orders = []; }
  state.orders.forEach(function(o){ if (o) o.status = oStatus(o); });
  /* 이 화면은 손님용 — 사장님이 같은 브라우저로 열어 받아 둔 다른 손님 주문은 보여주지 않는다
     (주문한 적 없는 기기에서도 사장님 화면이 캐시한 다른 손님 주문이 새지 않도록 항상 내 주문만 남긴다) */
  var mine = myOrderNos();
  state.orders = state.orders.filter(function(o){ return o && mine.indexOf(o.no) > -1; });
}
function saveOrders(){
  try {
    var all = JSON.parse(localStorage.getItem(ORDERS_KEY) || "[]");
    all = Array.isArray(all) ? all : [];
    /* 이 화면은 내 주문만 들고 있다 — 사장님이 같은 기기에서 받아 둔 다른 주문은 지우지 않고 그대로 남긴다 */
    var mine = {};
    state.orders.forEach(function(o){ if (o && o.no) mine[o.no] = 1; });
    var others = all.filter(function(o){ return o && o.no && !mine[o.no]; });
    localStorage.setItem(ORDERS_KEY, JSON.stringify(state.orders.concat(others)));
  } catch(e){}
}
function lastOrder(){ return state.orders.length ? state.orders[0] : null; }

/* ── 무통장입금 계좌 박스 · 복사 버튼 ─────────────────────── */
function bankBoxHtml(total){
  return '<div class="bankbox" id="bankBox">'
    + '<div class="bbt"><span class="bbi">🏦</span>무통장입금 계좌</div>'
    + '<div class="bbno"><b>' + BANK.bank + '</b>' + BANK.no + '</div>'
    + '<div class="bbh">예금주: ' + BANK.holder + '</div>'
    + '<div class="bbwarn">입금이 확인된 후 상품 준비 및 배달이 출발합니다.</div>'
    + '<button type="button" class="bbcopy" id="bankCopy">📋 계좌번호 복사</button>'
    + (total ? '<p class="bbnote">입금하실 금액: <b>' + money(total) + '원</b> · 입금자명을 주문자 이름과 같게 적어 주세요.</p>'
             : '<p class="bbnote">입금자명을 주문자 이름과 같게 적어 주세요.</p>')
    + '</div>';
}
function copyBank(){
  var no = BANK.no;
  function done(){ toast("계좌번호 " + no + " 복사했어요"); }
  function fallback(){
    try {
      var ta = document.createElement("textarea");
      ta.value = no; ta.setAttribute("readonly", "");
      ta.style.position = "fixed"; ta.style.top = "-1000px"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, no.length);
      document.execCommand("copy"); document.body.removeChild(ta); done();
    } catch(e){ toast("계좌번호: " + no); }
  }
  if (navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(no).then(done).catch(fallback);
  } else fallback();
}
function bindBankCopy(){
  var b = $("#bankCopy");
  if (b) b.addEventListener("click", copyBank);
}

/* ── 카드·간편결제(토스페이먼츠) 안내 박스 ── */
function tossBoxHtml(){
  return '<div class="warn green" style="margin-top:2px">💳 <b>카드·간편결제 (토스페이먼츠)</b><br>'
    + '주문하기를 누르면 <b>토스페이먼츠 결제창</b>이 열립니다. 결제창에서 카드 또는 간편결제를 골라 결제해 주세요.'
    + '<span style="display:block;margin-top:6px;color:#5E8C89">지금은 카드 결제 정식 오픈 전(토스페이먼츠 심사 중)이라 '
    + '<b>테스트 결제창</b>이 열리고 실제 카드 청구·주문 접수는 되지 않아요. 그전에는 무통장입금을 이용해 주세요.</span></div>';
}

/* ── 토스페이먼츠 결제창 여는 함수 ──
   결제창(팝업/오버레이)을 띄우고, 손님이 결제창에서 결제하기를 누르면 requestPayment 로 넘긴다.
   성공·실패는 successUrl·failUrl 로 돌아와 tossReturn() 이 안내한다. */
function tossSdk(){
  return (window.TossPayments && typeof window.TossPayments === "function") ? window.TossPayments : null;
}
function tossOrderName(){
  var first = state.cart.length ? byId(state.cart[0].pid) : null;
  var rest = state.cart.length - 1;
  return ((first ? first.name : STORE.name) + (rest > 0 ? " 외 " + rest + "건" : "")).slice(0, 100);
}
function tossOrderId(){
  var n = new Date();
  return "HN" + n.getFullYear() + String(n.getMonth()+1).padStart(2,"0") + String(n.getDate()).padStart(2,"0")
    + "-T" + String(Math.floor(Math.random()*900000)+100000);
}
function tossInitWidgets(){
  var SDK = tossSdk();
  if (!SDK) return null;
  if (!tossWidgets) tossWidgets = SDK(TOSS_CLIENT_KEY).widgets({ customerKey: (SDK.ANONYMOUS || TOSS_ANONYMOUS) });
  return tossWidgets;
}
function tossPay(amount, orderName){
  return new Promise(function(resolve, reject){
    var w;
    try { w = tossInitWidgets(); } catch(e){ reject(e); return; }
    if (!w){ reject({ code: "toss_sdk", message: "토스페이먼츠 SDK를 불러오지 못했어요" }); return; }
    var base = location.origin + location.pathname;
    var req = {
      orderId: tossOrderId(),
      orderName: orderName,
      successUrl: base + "?payment=success",
      failUrl: base + "?payment=fail",
      customerName: String(state.form.name || "").slice(0, 100),
      customerMobilePhone: String(state.form.phone || "").replace(/[^0-9]/g, "").slice(0, 15)
    };
    /* 앞서 열린 결제창이 남아 있으면 닫고 새로 연다(한 번에 하나만 그릴 수 있다) */
    if (tossWindow){ try { tossWindow.destroy(); } catch(e){} tossWindow = null; }
    w.setAmount({ currency: "KRW", value: amount }).then(function(){
      return w.renderPaymentWindow({ orderName: orderName });
    }).then(function(win){
      tossWindow = win;
      win.on("paymentRequest", function(){
        w.requestPayment(req).catch(function(err){ tossFailMsg(err); });
      });
      win.on("cancel", function(){
        try { win.destroy(); } catch(e){}
        if (tossWindow === win) tossWindow = null;
        if (state.view === "checkout") updatePayBtn();
      });
      resolve(true);
    }).catch(function(err){ reject(err); });
  });
}
function tossFailMsg(err){
  var code = (err && (err.code || err.errorCode)) || "";
  if (code === "toss_sdk"){ toast("토스페이먼츠 결제창을 불러오지 못했어요 · 잠시 뒤 다시 시도해 주세요"); return; }
  if (code === "USER_CANCEL" || code === "PAY_PROCESS_CANCELED"){ toast("결제를 취소했어요 · 장바구니는 그대로예요"); return; }
  try { console.warn("[toss]", code, (err && (err.message || err.errorMessage)) || ""); } catch(e){}
  toast("결제창을 열지 못했어요" + (code ? " (" + code + ")" : "") + " · 무통장입금으로 주문해 주세요");
}

/* ── 토스페이먼츠 결제창에서 돌아온 화면 (?payment=success|fail) ──
   계약 전에는 테스트 결제라 실제 승인·주문 접수를 하지 않고, 결제창 연동이 된 것만 확인해 준다.
   계약 뒤에는 여기서 paymentKey·amount·orderId 로 결제 승인을 부르고 주문을 접수하면 된다. */
function tossReturn(){
  var q, res;
  try { q = new URLSearchParams(location.search); res = q.get("payment"); } catch(e){ return false; }
  if (res !== "success" && res !== "fail") return false;
  var amount = q.get("amount"), orderId = q.get("orderId") || "";
  var code = q.get("code") || "", msg = q.get("message") || "";
  /* 새로고침·뒤로가기 때 안내가 다시 뜨지 않게 주소를 정리한다 */
  try { history.replaceState(null, "", location.pathname + (location.hash || "")); } catch(e){}
  var h;
  if (res === "success"){
    h = '<div class="dchk">💳</div>'
      + '<h1>토스페이먼츠 결제창 연결 확인</h1>'
      + '<p class="sub">토스페이먼츠 결제창이 정상적으로 열렸고, 결제 정보'
      + (amount ? ' <b>' + money(Number(amount)) + '원</b>' : '') + '까지 돌아왔어요.</p>'
      + '<div class="dcard">'
      + (orderId ? '<div class="drow no"><span>주문번호</span><b>' + esc(orderId) + '</b></div>' : '')
      + (amount ? '<div class="drow big"><span>결제 금액</span><b>' + money(Number(amount)) + '원</b></div>' : '')
      + '<div class="dmsg">지금은 PG 계약 전 <b>테스트 결제</b>라 실제 카드 청구와 주문 접수는 되지 않았어요.</div></div>'
      + '<div class="dguide">무통장입금으로 주문하시면 바로 접수돼요. 담아 둔 장바구니는 그대로 남아 있습니다.</div>'
      + '<button class="cta" data-tossgo="cart">장바구니로 돌아가기</button>'
      + '<button class="ghost" data-tossgo="shop">쇼핑 계속하기</button>'
      + '<p class="dfoot">훈이네과일야채 단구점 · ' + STORE.addr + '<br>문의 ' + STORE.tel + '</p>';
  } else {
    h = '<div class="dchk cx">✕</div>'
      + '<h1>결제를 마치지 않았어요</h1>'
      + '<p class="sub">토스페이먼츠 결제창에서 결제가 취소되었거나 끝나지 않았어요.<br>주문은 접수되지 않았습니다.</p>'
      + (code ? '<div class="dcard"><div class="dmsg">' + esc(code) + (msg ? '<br>' + esc(msg) : '') + '</div></div>' : '')
      + '<div class="dguide">장바구니는 그대로예요. 다시 결제하시거나 무통장입금으로 주문해 주세요.</div>'
      + '<button class="cta" data-tossgo="cart">장바구니로 돌아가기</button>'
      + '<button class="ghost" data-tossgo="shop">쇼핑 계속하기</button>'
      + '<p class="dfoot">훈이네과일야채 단구점 · ' + STORE.addr + '<br>문의 ' + STORE.tel + '</p>';
  }
  $("#doneBody").innerHTML = h;
  showView("done");
  window.scrollTo(0, 0);
  $$("[data-tossgo]").forEach(function(b){
    b.addEventListener("click", function(){
      var to = b.getAttribute("data-tossgo");
      if (to === "cart"){ openCart(); return; }
      showView("shop"); renderAll(); window.scrollTo(0,0);
    });
  });
  return true;
}

/* ── 새 주문을 사장님 폰으로 푸시 (ntfy) ────────────────────
   주문 저장 뒤 비동기로 보낸다. 실패해도 주문 완료 화면과 저장은 그대로. */
function pushNewOrderAlert(ord){
  try {
    if (!ord || !window.fetch) return;
    var body = "새 주문이 접수됐어요. 사장님 페이지에서 확인해 주세요.";
    fetch(NTFY_URL, {
      method: "POST",
      headers: {
        "Title": "Hoonie Dangu New Order",   /* ntfy Title 헤더는 ASCII 만 허용 */
        "Priority": "high",
        "Tags": "bell,strawberry"
      },
      body: body
    }).catch(function(){});
  } catch(e){}          /* 알림 실패가 주문을 막지 않는다 */
}

function statusMsg(o){
  var st = oStatus(o), pick = o.mode === "pickup";
  if (st === "canceled") return "가게에서 주문을 취소했어요" + (o.cancelReason ? " · 사유: " + o.cancelReason : "");
  if (st === "done") return pick ? "픽업이 끝났어요. 맛있게 드세요!" : "배달이 끝났어요. 맛있게 드세요!";
  if (st === "ready") return "매장에서 바로 받아 가세요!";
  if (st === "delivering") return "기사님이 출발했어요!";
  if (st === "accepted") return "가게에서 주문을 확인했어요.";
  return "가게에서 확인 중이에요.";
}
function statusHead(o, st){
  st = st || oStatus(o);
  var pick = o.mode === "pickup";
  if (st === "canceled") return "❌ 주문이 취소되었어요";
  if (st === "done") return pick ? "✅ 픽업 완료" : "✅ 배달 완료";
  if (st === "ready") return "🛍️ 픽업 가능해요";
  if (st === "delivering") return "🚚 배달이 시작됐어요";
  if (st === "accepted") return "주문을 확인했어요";
  return "주문이 접수됐어요";
}

/* ── 최근 주문자 기억 ── */
function loadRecent(){
  try { var d = JSON.parse(localStorage.getItem(CUSTOMER_KEY) || "null"); if (d && d.name) state.recent = d; } catch(e){}
}
function saveRecent(){
  var f = state.form;
  if (!f.name || !f.phone) return;
  state.recent = {name: f.name, phone: f.phone, addr: f.addr || "", gate: f.gate || "", at: Date.now()};
  try { localStorage.setItem(CUSTOMER_KEY, JSON.stringify(state.recent)); } catch(e){}
}
function applyRecent(){
  var r = state.recent; if (!r) return;
  if (!state.form.name)  state.form.name  = r.name  || "";
  if (!state.form.phone) state.form.phone = r.phone || "";
  if (!state.form.addr)  state.form.addr  = r.addr  || "";
  if (!state.form.gate)  state.form.gate  = r.gate  || "";
}
