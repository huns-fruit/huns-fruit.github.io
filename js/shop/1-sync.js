/* shop/1-sync.js — 상품·주문 상태를 공용 DB와 맞추기, 배달 권역, 상태값
   shop 화면 코드를 나눈 1/6번째 파일. 모두 전역 함수이고, HTML 에서 1→6 순서로 불러온다. */
/* shop.js — 손님 화면(단구점 소매몰). 공용 코드는 core.js·catalog.js 에 있습니다. */

/* 공용 모듈 연결 — 상태 문구와 등급 칩은 core.js 한 곳에서 만든다 */
function statusLabel(o){ return coreStatusLabel(o, false); }
function gradeChipHtml(p, oi, small){ return coreGradeChip(gradeOf(p, oi), small); }

/* 새 주문을 사장님 폰으로 푸시 (ntfy 앱으로 이 주제를 구독) — 실패해도 주문 흐름은 그대로 */
var NTFY_URL = "https://ntfy.sh/hoonie-dangu-order-914288";

var ZONES = {
  pickup: { key:"pickup", name:"포장(매장픽업)", short:"포장", icon:"🏪", min:0,
    hint:"단구로 398, 상가동2동 1층 101호 · 최소주문 없음 · 포장 09:00~20:00 (일요일 10:00~20:00)", eta:"포장 가능 시간 09:00~20:00 (일요일 10:00~20:00) · 준비되면 바로 수령" },
  city:   { key:"city", name:"원주 시내권 배달", short:"원주 시내권", icon:"🛵", min:30000,
    hint:"30,000원 이상 무료배달 · 낮 12시 마감", eta:"낮 12시 이전 주문 → 당일 또는 익일 배달" },
  outer:  { key:"outer", name:"기업도시·태장·우산동·흥업면 배달", short:"기업·태장·우산동·흥업면", icon:"🚛", min:50000,
    hint:"50,000원 이상 무료배달 · 전날 발주 → 다음날 오전배송", eta:"전날 주문 → 다음날 오전 배송" }
};

/* (삭제) 딸기 3×4 포장 추가구매 조건 — 4만 원 2kg 박스 행사 때만 쓰던 규칙이라,
   11/26부터 3×4를 정상 1팩(11,800원)으로 되돌리면서 함께 없앴다. 일반 상품과 같이 최소주문 없이 담긴다. */
/* 사과 10kg 특가 — 다른 상품 30,000원 이상을 함께 담아야 주문되고,
   사과 금액은 최소주문금액 계산에서 완전히 빠진다 (배달·포장 공통). */
var APPLE_DEAL_ID = "apple-10kg-deal";
var APPLE_ADDON_MIN = 30000;
/* 행사 계란 — 계란 카테고리(cats 에 "egg" 가 든 상품) 금액은 배달 최소주문금액(시내 3만 원·외곽 5만 원)과
   계산에서 빠진다 (2026-11-26 사장님 지시 "계란도 지금행사니까 3만원최소주문금액에서 빼버려").
   계란만 할인가로 담아 무료배달 최소주문을 채우는 것을 막는 것이 목적이다.
   포장(매장픽업)은 원래 최소주문이 없어 계란만 담아도 되고, 사과 10kg 조건만 그대로 둔다. */
var EGG_CAT = "egg";
var EGG_MIN_NOTE = "계란 금액은 배달 최소주문금액에서 빠져요";
/* ── 상품 정보(가격·품절·수량·코멘트·등급) 공유 ── */
function catalogDoc(){
  try {
    var d = JSON.parse(localStorage.getItem(CATALOG_KEY) || "{}");
    if (d && d.items) return d;
  } catch(e){}
  return { items:{}, updatedAt: 0 };
}
function writeCatalogDoc(doc){
  try { localStorage.setItem(CATALOG_KEY, JSON.stringify(doc)); } catch(e){}
  state.catalog = doc.items || {};
}
/* 카탈로그(app_state)는 사장님만 쓴다 — 손님 화면은 읽기만 하고,
   주문으로 줄어든 수량은 pushStockPatch() 의 DB 함수로만 알린다. */
/* 주문으로 줄어든 남은 수량만 서버에 알린다.
   서버가 최신 문서 위에 얹어 쓰기 때문에 사장님이 고른 가격·코멘트·등급을 덮지 않고,
   여러 명이 동시에 주문해도 서버 값 보다 커지지 않는다(늘어나지 않게). */
function pushStockPatch(patch){
  if (!sbOn()) return Promise.resolve();
  return sbRpc("decrement_catalog_stock", { patch: patch }).catch(function(){});
}
/* 5초마다 전체 상품 문서를 받지 않고, 먼저 updatedAt 숫자만 물어본 뒤 바뀌었을 때만 전체를 받는다.
   (가벼운 조회가 실패하면 예전처럼 전체를 받아 비교한다) */
function catalogStamp(){
  return sbCall("app_state?key=eq." + SB_CATALOG + "&select=u:value->updatedAt").then(function(rows){
    var u = rows && rows[0] && rows[0].u;
    return (u === null || u === undefined) ? null : Number(u);
  }).catch(function(){ return null; });
}
function pullCatalog(){
  if (!sbOn()) return Promise.resolve();
  return catalogStamp().then(function(u){
    if (u !== null && isFinite(u) && u === Number(catalogDoc().updatedAt || 0)) return undefined;
    return corePullCatalogValue();
  }).then(function(v){
    if (!v) return;
    var local = catalogDoc();
    if (Number(v.updatedAt || 0) === Number(local.updatedAt || 0)) return;
    writeCatalogDoc(v);
    renderAll();
    if (state.view === "cart") renderCart();
    maintCheck();
  }).catch(function(e){ console.warn("Catalog sync failed", e && e.status ? e.status : "network"); });
}


/* 내 기기에 있는 주문의 상태만 사장님 화면에서 바뀐 값으로 맞춘다.
   (다른 손님 주문은 이 화면으로 끌어오지 않는다) */
/* 끝난 주문(완료·취소)은 더 바뀌지 않으므로 묻지 않는다 — 진행 중인 주문이 없으면 요청 자체를 하지 않는다.
   (취소된 주문을 사장님이 되돌리는 일은 드물고, 그때는 화면을 다시 열면 맞춰진다) */
var ORDER_POLL_MAX_AGE = 3 * 24 * 3600 * 1000;
function pollOrderIds(){
  var now = Date.now();
  return state.orders.slice(0, 20).filter(function(o){
    return o && o.no && isLiveStatus(oStatus(o)) && (now - Number(o.at || 0)) < ORDER_POLL_MAX_AGE;
  }).map(function(o){ return o.no; });
}
function pullOrderStatus(){
  if (!sbOn() || !state.orders.length) return Promise.resolve();
  var ids = pollOrderIds();
  if (!ids.length) return Promise.resolve();
  /* 로그인 없이: 내 주문번호의 상태·취소사유만 돌려주는 DB 함수 */
  return sbRpc("get_customer_order_statuses", { order_ids: ids }).then(function(rows){
    rows = rows || [];
    var byNo = {}, present = [];
    rows.forEach(function(r){
      byNo[r.id] = { status: r.status, cancelReason: r.cancel_reason, cancelAt: tsMs(r.cancel_at) };
      present.push(r.id);
    });
    var changed = false;
    /* 사장님이 공용 DB에서 지운 주문(결제 실패·중복)은 이 기기 목록에서도 뺀다 */
    var split = splitDeletedOrders(state.orders, present, ids);
    if (split.dead.length){ state.orders = split.kept; changed = true; }
    state.orders.forEach(function(o){
      var r = byNo[o.no];
      if (!r) return;
      var st = normStatus(r.status, o.mode);
      if (st && st !== oStatus(o)){ o.status = st; o.statusAt = Date.now(); changed = true; }
      /* 사장님이 취소한 경우 사유도 같이 받아 온다 */
      if (oStatus(o) === "canceled"){
        if (r.cancelReason && r.cancelReason !== o.cancelReason){ o.cancelReason = r.cancelReason; changed = true; }
        if (r.cancelAt && r.cancelAt !== tsMs(o.cancelAt)){ o.cancelAt = r.cancelAt; changed = true; }
      } else if (o.cancelReason){
        clearCancelFields(o); changed = true;
      }
    });
    if (!changed) return;
    saveOrders();
    renderOrderStrip();
    if (state.view === "done" && state.order) showDone(state.order);
  }).catch(function(){});
}

/* ── 사진 접수 ── */
function pushClaim(c){
  if (!sbOn()) return Promise.resolve();
  /* 사진 접수도 '넣기'만 — 손님(anon)은 이 테이블을 조회할 수 없다 */
  return sbCall("retail_claims", {
    method: "POST",
    headers: { "Prefer": "return=minimal" },
    body: JSON.stringify([{
      id: c.no, data: c, status: c.status || "checking",
      created_at: new Date(c.at || Date.now()).toISOString()
    }])
  }).catch(function(){});
}
function pullClaimStatus(){
  var list = loadClaims();
  if (!sbOn() || !list.length) return Promise.resolve();
  /* 보상 완료·확인 완료된 접수는 더 묻지 않는다 */
  var ids = list.slice(0, 12).filter(function(c){ return c.status !== "done" && c.status !== "rejected"; })
                .map(function(c){ return c.no; });
  if (!ids.length) return Promise.resolve();
  /* 로그인 없이: 내가 올린 접수번호의 처리 상태만 돌려주는 DB 함수 */
  return sbRpc("get_customer_claim_statuses", { claim_ids: ids }).then(function(rows){
    if (!rows || !rows.length) return;
    var byNo = {};
    rows.forEach(function(r){ byNo[r.id] = r.status; });
    var changed = false;
    list.forEach(function(c){
      var st = byNo[c.no];
      if (st && st !== (c.status || "checking")){ c.status = st; c.statusAt = Date.now(); changed = true; }
    });
    if (!changed) return;
    saveClaims(list);
    renderClaimBadge();
    if (state.view === "cart") renderCart();
  }).catch(function(){});
}

function syncPullAll(){
  if (!sbOn() || document.hidden) return;
  pullCatalog();
  pullOrderStatus();
  pullClaimStatus();
}
function syncStart(){
  if (!sbOn()) return;
  syncPullAll();
  clearInterval(sbTimer);
  sbTimer = setInterval(syncPullAll, SB_POLL_MS);
  document.addEventListener("visibilitychange", syncPullAll);
  window.addEventListener("online", syncPullAll);
}

/* 결제 수단 — ① 무통장입금(기본값, 기존 그대로) ② 카드·간편결제(토스페이먼츠 결제창)
   2026-11-30 토스페이먼츠 PG 심사 보완: 결제창을 토스페이먼츠 결제창으로 연동했다. */
var PAY_ONLY = "bank";          /* 기본 결제수단 = 무통장입금 */
var CARD_PAYMENT_ENABLED = false; // PG 정식 승인 전 고객 결제 차단
var PAYS = [
  {key:"bank", label:"무통장입금", icon:"🏦"},
  {key:"card", label:"카드·간편결제", icon:"💳", toss:true}
].filter(function(p){ return CARD_PAYMENT_ENABLED || p.key === "bank"; });

/* ── 토스페이먼츠 결제창 ──────────────────────────────
   결제창형(팝업/오버레이) SDK — index.html 이 https://js.tosspayments.com/v2/standard 를 불러온다.
   지금은 전자결제 계약 전이라 토스페이먼츠 문서에 공개된 테스트 클라이언트 키를 쓴다.
   테스트 환경에서는 카드가 실제로 청구되지 않는다.
   계약이 끝나면 TOSS_CLIENT_KEY 를 개발자센터의 라이브 키(live_gck_…)로 바꾸고,
   successUrl 로 돌아온 paymentKey 로 결제 승인을 붙이면 실제 카드 결제가 완성된다.
   그전까지 카드·간편결제는 결제창 연동 확인용으로만 열리고 주문은 접수하지 않는다(무통장입금은 그대로). */
var TOSS_CLIENT_KEY = "test_gck_docs_Ovk5rk1EwkEbP0W43n07xlzm";
var TOSS_ANONYMOUS = "ANONYMOUS";
var tossWidgets = null, tossWindow = null;

/* ────────────────────────────────────────────────
   2. 상태
   ──────────────────────────────────────────────── */
var KEY = "hoonie_retail_v2";
var state = {
  cart: [],          // [{pid, oi, qty}]
  mode: "delivery",  // delivery | pickup
  zone: "city",      // city | outer
  filter: "all",
  q: "",
  view: "shop",      // shop | cart | checkout | done
  form: {name:"", phone:"", addr:"", gate:"", memo:"", pay:"bank", agree:false, depositor:"", receiptType:"none", receiptNo:""},
  order: null,
  opt: null,         // {pid, oi, qty}
  slots: {},         // 받는 시간 선택 {pickup:"soon30", delivery_city:"today_pm", delivery_outer:"tomorrow_am"}
  recent: null,      // 최근 주문자 {name, phone, addr, at}
  catalog: {},       // 사장님 페이지가 고친 상품 정보 {pid:{price,opts,soldout,stock,comment}}
  orders: []         // 이 기기에 접수된 주문 (최신순)
};
/* 당일 픽업 주문은 08:00~20:00 접수, 실제 픽업은 09:00~20:00.
   2026-11-28 사장님: "일요일 영업시간 10시~20시" — 일요일(day 0)만 접수·픽업 모두 10:00~20:00, 평일·토요일은 그대로 둔다. */
var PICKUP_CLOSE_H = 20;
/* 기준 날짜가 일요일인가 — off 0 = 오늘, 1 = 내일 */
function pickupSundayAt(off){ return (kstWeekday() + (off || 0)) % 7 === 0; }
function pickupOrderOpenHAt(off){ return pickupSundayAt(off) ? 10 : 8; }   /* 픽업 주문 접수 시작 */
function pickupOpenHAt(off){ return pickupSundayAt(off) ? 10 : 9; }         /* 실제 픽업 시작 */
function pickupOrderHoursAt(off){ return pickupSundayAt(off) ? "10:00~20:00" : "08:00~20:00"; }
function pickupHoursAt(off){ return pickupSundayAt(off) ? "10:00~20:00" : "09:00~20:00"; }
var SLOT_DEF = {
  delivery_city: [
    {key:"today_pm",    label:"오늘 오후 배달", sub:"낮 12시 이전 주문", eta:"오늘 오후 배달"},
    {key:"tomorrow_am", label:"내일 오전 배달", sub:"낮 12시 넘었어도 접수", eta:"내일 오전 배달"}
  ],
  delivery_outer: [
    {key:"tomorrow_am",  label:"내일 오전 배송", sub:"오늘 주문 · 전날 발주", eta:"내일 오전 배송"},
    {key:"dayafter_am",  label:"모레 오전 배송", sub:"하루 여유 있게", eta:"모레 오전 배송"}
  ]
};
/* 무료배달 채우기 추천 (1,500~3,000원 채소) */
var FILL_IDS = ["perilla", "aehobak", "daepa", "cheongyang"];
/* 원터치 요청사항 칩 */
var REQ_DELIVERY = ["문 앞에 두고 문자 주세요", "벨 누르지 마세요", "도착 전 전화 주세요"];
/* 공동현관 비밀번호 — ‘없음’ 칩이 넣는 값 */
var GATE_NONE = "없음";
/* 포장 요청사항 칩 — 영업 전에는 '오늘 오후', 접수 마감 뒤에는 '내일 오전'으로 */
function reqPickupChips(){
  return pickupOpenNow()
    ? ["30분 뒤에 갈게요", "봉투에 담아 주세요", "계산대에서 바로 받을게요"]
    : (pickupSameDayOrderable()
        ? ["오늘 오후에 갈게요", "봉투에 담아 주세요", "계산대에서 바로 받을게요"]
        : [pickupDayWord() + " 오전에 갈게요", "봉투에 담아 주세요", "계산대에서 바로 받을게요"]);
}
