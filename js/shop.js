/* shop.js — 손님 화면(단구점 소매몰). 공용 코드는 core.js·catalog.js 에 있습니다. */

/* 공용 모듈 연결 — 상태 문구와 등급 칩은 core.js 한 곳에서 만든다 */
function statusLabel(o){ return coreStatusLabel(o, false); }
function gradeChipHtml(p, oi, small){ return coreGradeChip(gradeOf(p, oi), small); }

/* 새 주문을 사장님 폰으로 푸시 (ntfy 앱으로 이 주제를 구독) — 실패해도 주문 흐름은 그대로 */
var NTFY_URL = "https://ntfy.sh/hoonie-dangu-order-914288";

var ZONES = {
  pickup: { key:"pickup", name:"포장(매장픽업)", short:"포장", icon:"🏪", min:20000,
    hint:"단구로 398, 상가동 101호 · 온라인 포장 20,000원부터 · 포장 09:00~20:00 (일요일 10:00~20:00)", eta:"포장 가능 시간 09:00~20:00 (일요일 10:00~20:00) · 준비되면 바로 수령" },
  city:   { key:"city", name:"원주 시내권 배달", short:"원주 시내권", icon:"🛵", min:30000,
    hint:"30,000원 이상 무료배달 · 낮 12시 마감", eta:"낮 12시 이전 주문 → 당일 또는 익일 순차 배달" },
  business: { key:"business", name:"원주 기업도시 배달", short:"기업도시", icon:"🚛", min:50000,
    hint:"50,000원 이상 무료배달 · 오전 7시 마감 · 오후 1회", eta:"오전 7시 마감 · 오후 1회 배달" },
  outer:  { key:"outer", name:"태장·우산동·흥업면 배달", short:"태장·우산동·흥업면", icon:"🚛", min:50000,
    hint:"50,000원 이상 무료배달 · 전날 주문 → 다음날 순차 배달", eta:"전날 주문 → 다음날 순차 배달" }
};

/* (삭제) 딸기 3×4 포장 추가구매 조건 — 4만 원 2kg 박스 행사 때만 쓰던 규칙이라,
   11/26부터 3×4를 정상 1팩(11,800원)으로 되돌리면서 함께 없앴다. 별도 추가구매 조건 없이 일반 상품처럼 담긴다. */
/* 사과 10kg 특가 — 다른 상품 30,000원 이상을 함께 담아야 주문되고,
   사과 금액은 최소주문금액 계산에서 완전히 빠진다 (배달·포장 공통). */
var APPLE_DEAL_ID = "apple-10kg-deal";
var APPLE_ADDON_MIN = 30000;
/* 행사 계란 — 계란 카테고리(cats 에 "egg" 가 든 상품) 금액은 배달 최소주문금액(시내 3만 원·외곽 5만 원)과
   계산에서 빠진다 (2026-11-26 사장님 지시 "계란도 지금행사니까 3만원최소주문금액에서 빼버려").
   계란만 할인가로 담아 무료배달 최소주문을 채우는 것을 막는 것이 목적이다.
   포장 최소주문금액에는 행사 계란도 포함된다. */
/* 공동현관 없음 버튼이 사용하는 값 */
var GATE_NONE = "없음";
var EGG_CAT = "egg";
var EGG_MIN_NOTE = "계란 금액은 배달 최소주문금액에서 빠져요";
/* ── 상품 정보(가격·품절·수량·코멘트·등급) 공유 ── */
function catalogDoc(){
  return coreCachedCatalog();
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
function claimRpc(name,args,signal){
  return sbCall("rpc/" + name,{method:"POST",cache:"no-store",signal:signal,body:JSON.stringify(args)});
}
function pushClaim(ticket, payload){
  if (!sbOn()) return Promise.reject(new Error("receipt_unconfirmed"));
  return ClaimFlow.send(claimRpc,ticket,payload);
}
async function pullClaimStatus(){
  if (!sbOn() || !window.ClaimFlow || claimStatusBusy || Date.now()-claimStatusPollAt<30000) return;
  var list=loadClaims().filter(function(c){ return c.status==="checking" && ClaimFlow.isTicket(c); }).slice(0,3);
  if (!list.length) return;
  claimStatusBusy=true; claimStatusPollAt=Date.now();
  try {
    for (var c of list) {
      try {
        var r=await ClaimFlow.status(claimRpc,c,3500);
        if(ClaimFlow.saved(c,r) && r.status!==c.status) { rememberClaim(c,r); renderClaimBadge(); if(state.view==="cart") renderCart(); }
      } catch(ignore) {}
    }
  } finally { claimStatusBusy=false; }
}

/* 구경하는 화면은 15초, 장바구니·주문서·주문 확인 화면은 5초마다 맞춘다 (서버 전송량 절약).
   주문 직전에는 이 주기와 상관없이 가격·재고를 다시 확인한다. */
var SHOP_VIEW_POLL_MS = 14000, syncPulledAt = 0;
function syncTick(){
  if (state.view === "shop" && Date.now() - syncPulledAt < SHOP_VIEW_POLL_MS) return;
  syncPullAll();
}
function syncPullAll(){
  if (!sbOn() || document.hidden) return;
  syncPulledAt = Date.now();
  pullCatalog();
  pullOrderStatus();
  pullClaimStatus();
}
function syncStart(){
  if (!sbOn()) return;
  syncPullAll();
  clearInterval(sbTimer);
  sbTimer = setInterval(syncTick, SB_POLL_MS);
  document.addEventListener("visibilitychange", syncPullAll);
  window.addEventListener("online", syncPullAll);
}

/* 결제 수단 — ① 무통장입금(기본값, 기존 그대로) ② 카드·간편결제(토스페이먼츠 결제창)
   2026-11-30 토스페이먼츠 PG 심사 보완: 결제창을 토스페이먼츠 결제창으로 연동했다. */
var PAY_ONLY = "bank";          /* 기본 결제수단 = 무통장입금 */
/* 2026-12-16: 토스페이먼츠 카드·간편결제 오픈. 끄려면 false (그러면 무통장입금만 뜬다) */
var CARD_PAYMENT_ENABLED = true;
var PAYS = [
  {key:"bank", label:"무통장입금", icon:"🏦"},
  {key:"card", label:"카드·간편결제", icon:"💳", toss:true}
].filter(function(p){ return CARD_PAYMENT_ENABLED || p.key === "bank"; });

/* ── 토스페이먼츠 결제창 ──────────────────────────────
   결제창형(팝업/오버레이) SDK — index.html 이 https://js.tosspayments.com/v2/standard 를 불러온다.
   2026-12-16 라이브 키로 전환했다 — 실제 카드 청구가 일어난다.
   테스트로 되돌리려면 TOSS_CLIENT_KEY 를 test_gck_c19ASrZ1nRL7LxpNi0XMOsoisAysZ38MZh 로,
   서버(toss-confirm)의 TOSS_SECRET_KEY 도 테스트 시크릿 키로 함께 바꿔야 한다(키가 서로 맞아야 승인된다). */
var TOSS_CLIENT_KEY = "live_gck_c19ASrZj1LrtiOA9uvZ3gQ16yn06nn5sEj";   /* 2026-12-16 라이브 키 (실결제) */
var TOSS_CONFIRM_URL = "https://hiulxicbowkffoxjtvye.supabase.co/functions/v1/toss-confirm";
var TOSS_PENDING_KEY = "hoonie_toss_pending_v1";   /* 결제창에 넘긴 주문서를 돌아올 때까지 들고 있는 자리 */
var TOSS_TAX_FREE = true;                          /* 결제 전액을 면세(taxFreeAmount)로 보낸다 (2026-12-16 사장님 지시: 면세 전환) */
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
function pickupHoursAt(off){ return pickupSundayAt(off) ? "10:00~20:00" : "09:00~20:00"; }
var SLOT_DEF = {
  delivery_city: [
    {key:"today_pm",    label:"오늘 오후 배달", sub:"낮 12시 이전 주문", eta:"오늘 오후 배달"},
    {key:"tomorrow_am", label:"내일 오전 배달", sub:"낮 12시 넘었어도 접수", eta:"내일 오전 배달"}
  ],
  delivery_outer: [
    {key:"today_pm", label:"오늘 배달", sub:"낮 12시 이전 주문", eta:"오늘 순차 배달"},
    {key:"tomorrow_am",  label:"내일 오전 배송", sub:"오늘 주문 · 전날 발주", eta:"내일 오전 배송"},
    {key:"dayafter_am",  label:"모레 오전 배송", sub:"하루 여유 있게", eta:"모레 오전 배송"}
  ]
};
/* 무료배달 채우기 추천 (1,500~3,000원 채소) */
var FILL_IDS = ["perilla", "aehobak", "daepa", "cheongyang"];
/* 원터치 요청사항 칩 */
/* ── 사장님 페이지가 고친 상품 정보 반영 ── */
function catItems(){
  return catalogDoc().items;
}
function loadCatalog(){ state.catalog = catItems(); }

/* 시간 정해 둔 떨이 표(CLEARANCE)는 사장님 화면도 함께 쓰도록 catalog.js 에 있다 */
function timesaleOn(){ return Object.keys(CLEARANCE).some(function(id){ var c = clearanceOf(id); return c && c.pickupOnly; }); }
function kstStamp(){ var d = kstDate(); return d.getFullYear() + "-" + pad2(d.getMonth()+1) + "-" + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()); }
function clearanceOf(id){
  var p = byId(id);
  if (id === SUNDAY_HADONG_BUNDLE && sundayPickupSaleOn()) return {price:singlePrice(p, ov(id)), pickupOnly:true, flag:"특가"};
  if (p && (p.regularPickupOnly === true || ov(id).pickupOnly === true || (id === "chestnut-1kg-1201" && p.pickupOnly === true))) return {price:singlePrice(p, ov(p.id)), pickupOnly:true};
  var promo = danguNightDeal(id);
  if (promo) return promo;
  var c = CLEARANCE[id];
  if (!c) return null;
  var now = kstStamp();
  return (now >= c.from && now < c.to) ? c : null;
}
function clearanceKey(){ return Object.keys(CLEARANCE).filter(clearanceOf).join(",") + "|" + Object.keys(danguNightDeals() || {}).join(","); }

/* 채팅으로 바꾼 가격(PRICE_SUPERSEDE)은 catalog.js 의 singlePrice() 가 사장님 화면과 똑같이 계산한다 */
/* 배달 가격 — 포장가 행사와 관계없는 원래 가격 */
function deliveryPriceOf(p, oi){
  var cl = clearanceOf(p.id);
  if (cl && !p.opts) return cl.price;
  var o = ov(p.id);
  if (p.opts) return optionPrice(p, o, oi);
  return singlePrice(p, o);
}
/* 포장(매장픽업) 행사가 — 떨이 시간 중에는 떨이 가격이 우선 (catalog.js pickupPriceOf) */
function pickupDealOf(p, oi){
  if (!p || (clearanceOf(p.id) && !p.opts)) return null;
  return pickupPriceOf(p, ov(p.id), oi || 0, deliveryPriceOf(p, oi || 0));
}
/* 손님이 내는 가격 — 포장을 고르면 포장가가 있는 품목만 포장가로 */
function regularPriceOf(p, oi){
  var d = deliveryPriceOf(p, oi);
  if (state.mode === "pickup"){
    var pk = pickupDealOf(p, oi);
    if (pk !== null) return pk;
  }
  return d;
}
function priceOf(p, oi){
  var regular = regularPriceOf(p, oi);
  if (businessCheckout()) return Business.price(p, oi, regular);
  return typeof Member === "undefined" ? regular : Member.price(p, oi, regular);
}
/* 회원가 표시: 회원이면 '회원가 적용', 아니면 '회원 ○원' 버튼 */
function memberTagHtml(p){
  return typeof Member === "undefined" || businessCheckout() || PurchaseWait.waiting() || isSold(p) ? "" : Member.tag(p, regularPriceOf(p, 0));
}
function memberSaveHtml(){
  if (typeof Member === "undefined" || businessCheckout()) return "";
  return Member.cartCard(state.cart.map(function(l){ var p = byId(l.pid); return {p:p, oi:l.oi, qty:l.qty, regular:regularPriceOf(p, l.oi)}; }));
}
function businessCheckout(){ return typeof Business !== "undefined" && Business.active(); }
function hasPickupDeal(p){
  if (!p) return false;
  if (!p.opts) return pickupDealOf(p, 0) !== null;
  for (var i=0;i<p.opts.length;i++) if (productAvailable(p.opts[i]) && pickupDealOf(p, i) !== null) return true;
  return false;
}
/* 목록·행사 카드 가격 아래 한 줄 — 배달 중엔 '포장하면 ○원', 포장 중엔 '배달가 ○원 → 포장가' */
function pickupTagHtml(p){
  if (!hasPickupDeal(p) || isSold(p)) return "";
  if (!p.opts && priceOf(p,0) < regularPriceOf(p,0)) return "";
  if (p.opts){
    return state.mode === "pickup"
      ? '<p class="pkdeal on">🏪 포장가 적용 중</p>'
      : '<p class="pkdeal">🏪 포장하면 더 싸요</p>';
  }
  var pk = pickupDealOf(p, 0), d = deliveryPriceOf(p, 0);
  return state.mode === "pickup"
    ? '<p class="pkdeal on">🏪 포장가 · 배달은 <s>' + money(d) + '원</s></p>'
    : '<p class="pkdeal">🏪 포장하면 <b>' + money(pk) + '원</b> <span>(' + money(d - pk) + '원↓)</span></p>';
}
/* 장바구니에서 포장으로 바꾸면 아끼는 금액 */
function pickupSaving(){
  var s = 0;
  state.cart.forEach(function(l){
    var p = byId(l.pid), pk = pickupDealOf(p, l.oi);
    if (pk !== null && priceOf(p,l.oi) === regularPriceOf(p,l.oi)) s += (deliveryPriceOf(p, l.oi) - pk) * l.qty;
  });
  return s;
}
function pickupSavingCardHtml(){
  var s = pickupSaving();
  if (!s) return "";
  if (state.mode === "pickup") return '<div class="pksave on">🏪 포장가 행사 적용 · 배달보다 <b>' + money(s) + '원</b> 아꼈어요</div>';
  return '<div class="pksave">🏪 포장(매장픽업)으로 받으시면 <b>' + money(s) + '원</b> 더 싸요'
    + '<button data-mode="pickup">포장으로 바꾸기</button></div>';
}
function basePrice(p){ return priceOf(p, 0); }
/* '부터' 가격 — 팔 수 있는 옵션 중 가장 싼 값 (옵션 1번이 항상 싼 것은 아니다) */
function fromPrice(p){
  if (!p.opts) return priceOf(p, 0);
  var best = null;
  for (var i=0;i<p.opts.length;i++){
    if (!productAvailable(p.opts[i])) continue;
    var v = priceOf(p, i);
    if (best === null || v < best) best = v;
  }
  return best === null ? basePrice(p) : best;
}
function optOf(p, oi){ return p.opts ? p.opts[oi] : null; }
function linePrice(l){ var p=byId(l.pid); return priceOf(p, l.oi); }
function lineKey(l){ return l.pid + "|" + l.oi; }

function stockOf(p){
  return catalogStock(p, ov(p.id));
}
/* 딸기 전체 품절 — 2026-11-27 밤 사장님: "내일 오전부터 딸기 주문 일단 완전 품절" (반곡점 납품 물량 부족)
   다시 팔 때는 STRAWBERRY_OFF_FROM 을 "" 로 비우면 됩니다. */
var STRAWBERRY_OFF_FROM = "";
function strawberryOff(p){ return !!STRAWBERRY_OFF_FROM && isStrawberryProduct(p) && kstStamp() >= STRAWBERRY_OFF_FROM; }
function isSold(p){ return !productAvailable(p) || strawberryOff(p) || coreIsSold(p, stockOf); }
function commentOf(p){ var cl = clearanceOf(p.id); if (cl && cl.comment) return cl.comment; var c = ov(p.id).comment; return c ? String(c).trim() : ""; }
/* ── 과일 등급 (사장님이 고친 등급이 있으면 그걸 우선) ── */
function gradeOf(p, oi){
  if (!p) return null;
  var cl = clearanceOf(p.id);
  if (cl && cl.grade && GRADES[cl.grade]) return cl.grade;
  var o = ov(p.id);
  if (o.grade && GRADES[o.grade]) return o.grade;
  if (oi !== undefined && oi !== null && p.ogrades && p.ogrades[oi]) return p.ogrades[oi];
  return p.grade || null;
}

/* ── 매장 포장만 (배달 불가) ──
   C급 상품은 상태가 고르지 않아 배달하지 않고 매장에서 받아 가시게 한다 (2026-11-27 사장님: "C급은 배달불가").
   등급은 사장님 페이지에서 바로 바뀌므로, C급을 빼면 다시 배달된다. */
function isPickupOnly(p, oi){
  if (!p) return false;
  var cl = clearanceOf(p.id);
  return !!(cl && cl.pickupOnly) || gradeOf(p, oi) === "C";
}
/* 포장 전용인 까닭 — C급 떨이 / 웹 주문 픽업 특가 */
function pickupOnlyWhy(p, oi){
  if (p && p.regularPickupOnly) return "픽업 전용 · 배달 불가";
  var cl = p && clearanceOf(p.id);
  return (cl && cl.pickupOnly) ? "픽업 전용 특가 · 배달 불가" : "C급 · 매장 포장만 (배달 불가)";
}
function pickupOnlyNames(){
  var names = [];
  for (var i=0;i<state.cart.length;i++){
    var p = byId(state.cart[i].pid);
    if (p && isPickupOnly(p, state.cart[i].oi) && names.indexOf(p.name) < 0) names.push(p.name);
  }
  return names;
}
function pickupOnlyIssue(){
  var n = pickupOnlyNames();
  return n.length ? n.join("·") + " 매장 포장만 주문할 수 있어요" : "";
}
/* 장바구니·주문서 공용 안내 카드 — 배달 모드에 포장 전용 상품이 담겼을 때 */
function pickupOnlyCardHtml(){
  if (state.mode !== "delivery") return "";
  var n = pickupOnlyNames();
  if (!n.length) return "";
  return '<div class="mincard"><b>🏪 배달이 안 되는 상품이 있어요 · ' + esc(n.join("·")) + '</b>'
    + '<p>' + (state.cart.some(function(l){ var p=byId(l.pid); return p && p.regularPickupOnly; }) ? '픽업 전용 상품은 매장에서 받아 가실 수 있어요. ' : 'C급 떨이·픽업 전용 특가 상품이라 매장에서 받아 가실 수 있어요. ') + '온라인 포장은 20,000원부터 가능해요. 그 미만은 매장에 오셔서 구매하실 수 있어요.<br>'
    + '배달로 받으시려면 장바구니에서 빼 주세요.</p>'
    + '<button data-mode="pickup">🏪 포장으로 변경하기</button></div>';
}


function stockBadgeHtml(p){
  if (isSold(p)) return "";
  var s = stockOf(p);
  if (s === null || (s > 5 && !p.showRemaining && ov(p.id).pickupOnly !== true)) return "";
  var unit = unitWord(p);
  return '<span class="stockb' + (s <= 2 ? '' : ' soon') + '">오늘 ' + s + unit + ' 남음</span>';
}

/* ── 낮 12시 마감 (한국 시간 Asia/Seoul 기준, 기기 시간대와 무관) ── */
function kstDate(){
  var d = new Date();
  return new Date(d.getTime() + d.getTimezoneOffset() * 60000 + 9 * 3600000);
}
function cleaningDeliveryDay(){ return todayStr() === "2026-12-15"; }
function deliveryCutoffLabel(){ return cleaningDeliveryDay() ? "오전 7시" : "낮 12시"; }
function jan2EarlyClose(){ return todayStr() === "2027-01-02" && kstDate().getHours() < 12; }
function deliveryClosed(){ return jan2EarlyClose() || kstDate().getHours() >= (cleaningDeliveryDay() ? 7 : 12); }
function jan2CloseBanner(){
  return '<div class="banner closed"><b>배달 주문이 많아 오늘 배달 접수를 조기 마감했어요.</b><small>매장 픽업은 가능해요. 월요일 배달 예약은 일요일 밤 9시부터 받아요.</small><div class="chips"><button data-mode="pickup">🏪 포장으로 바꾸기</button></div></div>';
}
/* 오후 8시~9시(한국 시간)는 사장님이 내일 팔 상품 가격을 고치는 시간 — 배달·포장 모두 주문을 받지 않는다 (2026-11-27 사장님 지시).
   9시가 되면 바뀐 가격으로 다시 주문을 받는다.
   하루만 9시 30분까지 늘려야 하면 PAUSE_EXTEND_DAY 에 그날 날짜("2026-11-27" 꼴)를 넣는다 (지난 11/27 연장은 비움). */
var ORDER_PAUSE_FROM_H = 20, ORDER_PAUSE_TO_H = 21;
var PAUSE_EXTEND_DAY = "";
function pauseExtendsToday(){ return !!PAUSE_EXTEND_DAY && todayStr() === PAUSE_EXTEND_DAY; }
function earlyOpenToday(){ return todayStr() === "2026-12-16"; }
function orderPauseToMin(){ return earlyOpenToday() ? 20*60 + 30 : pauseExtendsToday() ? 21*60 + 30 : ORDER_PAUSE_TO_H*60; }
function orderPaused(){ var d = kstDate(), m = d.getHours()*60 + d.getMinutes(); return m >= ORDER_PAUSE_FROM_H*60 && m < orderPauseToMin(); }
/* 안내 문구는 실제로 막혀 있는 시각을 그대로 쓴다 (오늘만 9시 30분) */
function pauseUntilText(){ return earlyOpenToday() ? "오후 8시 30분" : pauseExtendsToday() ? "오후 9시 30분" : "오후 9시"; }
function pauseUntilSubject(){ return earlyOpenToday() ? "오후 8시 30분이" : pauseExtendsToday() ? "오후 9시 30분이" : "오후 9시가"; }
function orderPauseRange(){ return earlyOpenToday() ? "오후 8시~8시 30분" : pauseExtendsToday() ? "오후 8시~9시 30분" : "오후 8시~9시"; }
function delivPauseRange(){ return earlyOpenToday() ? "오후 6시~8시 30분" : pauseExtendsToday() ? "오후 6시~9시 30분" : "오후 6시~9시"; }
/* 받침에 맞는 조사 — 9시(는) / 9시 30분(은) */
function pauseRangeParticle(){ return (earlyOpenToday() || pauseExtendsToday()) ? "은" : "는"; }
function orderPauseMsg(){ return orderPauseRange() + pauseRangeParticle() + " 내일 상품 준비 시간이라 주문을 잠시 쉬어요 · " + pauseUntilText() + "부터 다시 주문할 수 있어요"; }
/* 오후 6시~9시는 배달 주문을 받지 않는다 — 사장님이 재고를 확인하고 9시에 새 상품·가격을 올린다 (2026-11-27 사장님 지시: "재고가 안 맞을 가능성이 높아").
   포장은 평소대로(오후 8시까지), 8시~9시는 위의 전체 주문 쉼이 함께 걸린다. */
var DELIV_PAUSE_FROM_H = 18, DELIV_PAUSE_TO_H = 21;
function delivPauseToMin(){ return earlyOpenToday() ? 20*60 + 30 : pauseExtendsToday() ? 21*60 + 30 : DELIV_PAUSE_TO_H*60; }
function emergencyDeliveryPaused(){ return todayStr() === "2026-12-08" && kstMin() < 21*60; }
function deliveryPaused(){ var d = kstDate(), m = d.getHours()*60 + d.getMinutes(); return emergencyDeliveryPaused() || (m >= DELIV_PAUSE_FROM_H*60 && m < delivPauseToMin()); }
function delivPauseMsg(){ if (emergencyDeliveryPaused()) return "배달 주문 폭주로 오늘 배달 접수를 마감했어요. 매장 픽업은 가능합니다."; return delivPauseRange() + pauseRangeParticle() + " 재고 확인 시간이라 배달 주문을 잠시 받지 않아요 · " + pauseUntilText() + "부터 다시 배달 주문할 수 있어요"; }
function deliveryPauseBannerHtml(pad){
  if (emergencyDeliveryPaused()) return '<div class="banner closed"><b>배달 주문 폭주로 오늘 배달 접수 마감</b><small>매장 픽업은 정상적으로 이용하실 수 있어요. 배달 예약은 오후 9시부터 다시 가능합니다.</small><div class="chips"><button data-mode="pickup">🏪 포장으로 바꾸기</button></div></div>';
  return '<div class="banner closed"' + (pad === undefined ? '' : ' style="margin:' + (pad ? '12px 0 0' : '10px 16px 0') + '"') + '>'
    + '<b><span class="bn-ico">📦</span>지금은 배달 주문을 잠시 받지 않아요 (' + delivPauseRange() + ')</b>'
    + '<small>내일 배달할 상품의 재고를 확인하고 있어서 수량이 맞지 않을 수 있어요 · ' + pauseUntilText() + '부터 새 가격으로 다시 배달 주문할 수 있어요'
    + (orderPaused() ? '' : ' · 매장 포장은 오후 8시까지 가능해요') + '</small>'
    + (orderPaused() ? '' : '<div class="chips"><button data-mode="pickup">🏪 포장으로 바꾸기</button></div>') + '</div>';
}
function orderPauseBannerHtml(){
  return '<div class="banner closed"><b><span class="bn-ico">🌙</span>지금은 주문 준비 시간이에요 (' + orderPauseRange() + ')</b>'
    + '<small>내일 판매할 상품과 가격을 정리하고 있어요 · ' + pauseUntilText() + '부터 다시 주문할 수 있어요 · 장바구니에 담아 두셔도 돼요</small></div>';
}
/* 한국 시간 기준 지금이 몇 분인지 (00:00 = 0) */
function kstMin(){ var d = kstDate(); return d.getHours()*60 + d.getMinutes(); }
function pad2(n){ return String(n).padStart(2,"0"); }
function pickupSameDayOrderable(){ var m = kstMin(); return m >= pickupOrderOpenHAt(0)*60 && m < PICKUP_CLOSE_H*60; }
function pickupOpenNow(){ var m = kstMin(); return m >= pickupOpenHAt(0)*60 && m < PICKUP_CLOSE_H*60; }
/* 접수 시작 전이면 '오늘' 픽업이 아직 남아 있다(일요일은 10시부터) — 픽업 안내에서 오늘/내일을 고른다 */
function pickupDayWord(){ return kstMin() < pickupOrderOpenHAt(0)*60 ? "오늘" : "내일"; }
/* 다음에 픽업할 날의 안내 — 평일·토 '내일 오전 9시 / 09:00~20:00', 일요일 '오전 10시 / 10:00~20:00' */
function pickupNext(){
  var day = pickupDayWord(), off = (day === "내일" ? 1 : 0);
  var dayName = day + (off === 1 && pickupSundayAt(1) ? "(일요일)" : "");
  var when = dayName + " 오전 " + pickupOpenHAt(off) + "시";
  return {day:dayName, when:when, label:when + " 이후 픽업", sub:"포장 가능 시간 " + pickupHoursAt(off)};
}
/* 지금 안내할 픽업 시간 — 지금 픽업 중이면 오늘, 아니면 다음 픽업 날 기준(일요일 10:00~20:00) */
function pickupHoursNow(){ return pickupHoursAt(pickupOpenNow() ? 0 : (pickupDayWord() === "내일" ? 1 : 0)); }
/* 08:00(일요일은 10:00)부터 당일 픽업을 예약하고, 영업 전에는 오후 픽업만 보여 준다 */
function pickupSlots(){
  var m = kstMin(), closeM = PICKUP_CLOSE_H*60, list = [];
  if (!pickupSameDayOrderable()){
    var np = pickupNext();
    /* 영업 전 새벽 주문은 '오늘' 픽업 — tomorrow_am 으로 적으면 사장님 화면이 다음 날 매출에 한 번 더 센다 */
    return [{key:(pickupDayWord() === "오늘" ? "today_am" : "tomorrow_am"), label:np.label, sub:np.sub, eta:np.label}];
  }
  if (!pickupOpenNow()){
    return [{key:"today_pm", label:"오늘 오후 픽업",
             sub:"오후 4시~7시에 가져가기", eta:"오늘 오후 픽업"}];
  }
  if (m + 30 <= closeM){
    list.push({key:"soon30", label:"30분 뒤 바로 픽업",
               sub:"지금 바로 준비해 둘게요", eta:"30분 뒤 픽업"});
  } else {
    list.push({key:"today_close", label:"오늘 " + pad2(PICKUP_CLOSE_H) + ":00까지 픽업",
               sub:"매장 마감 전에 가져가기", eta:"오늘 " + pad2(PICKUP_CLOSE_H) + ":00까지 픽업"});
  }
  /* 오후 픽업(4시~7시)은 7시가 되기 전까지만 고를 수 있다 */
  if (m < 19*60){
    list.push({key:"today_pm", label:"오늘 오후 픽업",
               sub:(m < 16*60 ? "오후 4시~7시에 가져가기" : "지금부터 오후 7시 사이에 가져가기"),
               eta:"오늘 오후 픽업"});
  }
  return list;
}
function closedMsg(){
  return "오늘 당일 배달은 " + deliveryCutoffLabel() + "에 마감되었어요. 지금 주문하시면 " + nextDeliveryMorningWord() + " 순차 배달로 접수됩니다. ("
    + (pickupOpenNow() ? "매장 포장은 " + pickupHoursNow() + " 안에서 지금도 가능해요"
                       : "매장 포장은 영업시간 " + pickupHoursNow() + "에 가능해요") + ")";
}
function deliveryClosedBannerHtml(){
  return '<div class="banner closed" id="closedBanner">'
    + '<b><span class="bn-ico">⏰</span>오늘 배달은 ' + deliveryCutoffLabel() + '에 마감됐어요</b>'
    + '<small>' + closedMsg() + '</small>'
    + '<div class="chips"><button data-mode="pickup">🏪 포장으로 바꾸기</button></div></div>';
}
function deliveryClosedNote(pad){
  if (jan2EarlyClose()) return jan2CloseBanner();
  return '<div class="banner closed" style="margin:' + (pad ? '12px 0 0' : '10px 16px 0') + '">'
    + '<b><span class="bn-ico">⏰</span>' + deliveryCutoffLabel() + ' 마감 · ' + nextDeliveryMorningWord() + ' 순차 배달로 접수돼요</b>'
    + '<small>' + closedMsg() + '</small>'
    + '<div class="chips"><button data-mode="pickup">🏪 포장으로 바꾸기</button></div></div>';
}
/* 당일 픽업 주문 접수 시간(08:00~20:00, 일요일 10:00~) 밖일 때의 안내 — 주문은 되므로 '접수 시간'이라 쓰지 않는다. 주문 쉬는 시간(orderPaused)에는 된다고 말하지 않는다 */
function pickupClosedTitle(){
  return orderPaused() ? "다음 포장은 " + pickupNext().when + "부터예요" : "포장 주문은 지금도 돼요";
}
function pickupClosedText(){
  var n = pickupNext();
  return (orderPaused() ? "" : "지금 주문하시면 " + n.when + "부터 가져가실 수 있어요 · ") + n.sub;
}
function pickupClosedBannerHtml(){
  return '<div class="banner closed" id="pickupClosedBanner">'
    + '<b><span class="bn-ico">🏪</span>' + pickupClosedTitle() + '</b>'
    + '<small>' + pickupClosedText() + '</small></div>';
}
function pickupClosedNote(pad){
  return '<div class="banner closed" style="margin:' + (pad ? '12px 0 0' : '10px 16px 0') + '">'
    + '<b><span class="bn-ico">🏪</span>' + pickupClosedTitle() + '</b>'
    + '<small>' + pickupClosedText() + '</small></div>';
}

/* ── 받는 시간 선택 ── */
function ctxKey(){ return state.mode === "pickup" ? "pickup" : "delivery_" + state.zone; }
/* ── 일요일은 배달 쉼 (2026-11-27 사장님: "일요일 항상 배달불가 · 직원이 없음") ──
   배달 날짜가 일요일이 되는 받는 시간은 빼고, 그 자리에 월요일 오전 배달을 넣는다. 포장은 그대로. */
var SLOT_DAY_OFFSET = {today_pm:0, tomorrow_am:1, dayafter_am:2};
function kstWeekday(){ return kstDate().getDay(); }          /* 0 = 일요일 */
function sundayRestrictionsOn(){ var now = koreanStamp(); return now >= SUNDAY_PICKUP_SALE_START && now < SUNDAY_PICKUP_BLOCK_END; }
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
/* ── 일요일 밤 9시 이후 월요일 배달 예약 (2026-11-29 사장님 지시) ──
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
/* 기업도시는 오전 7시부터 다음 배달일로, 일요일은 기존 재고/예약 정책 적용. */
function businessDelivery(){ return state.mode === "delivery" && state.zone === "business"; }
function businessCutoffPassed(){ return kstMin() >= 7*60; }
function businessSlot(){
  var d = kstDate(), wd = d.getDay(), off = businessCutoffPassed() ? 1 : 0;
  if (wd === 0 && !sundayNightOpen() || wd === 6 && off)
    return {key:"none", label:"배달 쉼", sub:"일요일 밤 9시부터 월요일 오후 배달 예약", eta:"배달 쉼"};
  if (wd === 0) off = 1;
  d.setDate(d.getDate() + off);
  var iso = d.getFullYear() + "-" + pad2(d.getMonth()+1) + "-" + pad2(d.getDate());
  var shown = (d.getMonth()+1) + "/" + d.getDate() + "(" + "일월화수목금토"[d.getDay()] + ") 오후 · 기업도시";
  return {key:off ? "business_next_pm" : "business_today_pm", date:iso, label:shown, sub:"오전 7시 마감 · 오후 한 번 순차 배달", eta:shown};
}
function businessNotice(){
  return '<div class="banner deliv"><b>🚛 기업도시 · 오후 1회 배달</b><small>오전 7시 전에 주문하면 당일 오후, 오전 7시부터는 다음 배달 가능일 오후에 배달해요. 일요일은 쉬고, 일요일 밤 9시부터 월요일 오후 배달 예약을 받아요.</small></div>';
}
function weekendDeliveryOff(){
  if (businessDelivery()) return businessSlot().key === "none";
  if (ctxKey() === "pickup") return false;
  return slotListRaw().filter(function(s){ return slotAllowed(s.key); }).length === 0;
}
function cartHasSameDayItem(){
  return state.cart.some(function(line){ var p = byId(line.pid); return !!(p && p.sameDayOnly); });
}
var SAME_DAY_ITEM_NOTE = "당일 묶음은 오늘 픽업·오늘 배달만 가능해요";
function sameDaySlot(s){
  if (!s || (s.date && s.date !== todayStr())) return false;
  if (state.mode === "pickup") return ["today_am","today_pm","soon30","today_close"].indexOf(s.key) >= 0;
  return s.key === "today_pm" || s.key === "business_today_pm";
}
function slotList(){
  var slots = baseSlotList();
  if (!cartHasSameDayItem()) return slots;
  var todaySlots = slots.filter(sameDaySlot);
  return todaySlots.length ? todaySlots : [{key:"none",label:"오늘 수령 마감",sub:"묶음을 빼거나 다른 수령 방법을 확인해 주세요",eta:"오늘 수령 마감"}];
}
function baseSlotList(){
  if (businessDelivery()) return [businessSlot()];
  var list = slotListRaw();
  if (ctxKey() === "pickup") return list;
  if (kstWeekday() !== 1){
    list = list.filter(function(s){ return slotAllowed(s.key); });
    /* 고를 배달 시간이 없으면 자리만 남긴다(주문은 blockReason 이 막음) */
    if (!list.length) list = [{key:"none", label:"배달 쉼", sub:"일요일 밤 9시부터 월요일 배달 예약", eta:"배달 쉼"}];
  }
  return list.map(deliveryDateSlot);
}
function deliveryDateSlot(s){
  if (s.key === "none") return s;
  var day = {today_pm:"오늘", tomorrow_am:"내일", dayafter_am:"모레", monday_am:"월요일"}[s.key];
  if (sundayNightOpen()) day = "월요일";
  return day ? {key:s.key,label:day+" 배달",sub:"시간 지정 없이 순차 배달",eta:day+" 순차 배달"} : s;
}
function slotListRaw(){
  if (ctxKey() === "pickup") return pickupSlots();
  var outer = ctxKey() === "delivery_outer";
  var list = SLOT_DEF[ctxKey()] || SLOT_DEF.delivery_city;
  /* 낮 12시가 지나면 오늘 오후 배달은 받지 않고 내일 순차 배달로 접수한다 */
  if ((ctxKey() === "delivery_city" || outer) && deliveryClosed()){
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
  var t = isSundayKst() ? "일요일은 배달을 쉬어요 · 밤 9시 이후부터 월요일 배달 예약이 열려요" : "내일(일요일)은 배달을 쉬어요";
  return '<div class="banner closed"><b><span class="bn-ico">🗓️</span>' + t + '</b>'
    + '<small>재고가 맞지 않아 월요일 배달 주문은 일요일 밤 9시부터 받아요 · 매장 포장은 ' + pickupHoursAt(isSundayKst() ? 0 : 1) + ' 가능해요</small>'
    + '<div class="chips"><button data-mode="pickup">🏪 포장으로 바꾸기</button></div></div>';
}
/* 일요일 밤 9시 이후 — 월요일 배달 예약 안내 */
function sundayNightBannerHtml(){
  return '<div class="banner closed"><b><span class="bn-ico">🌙</span>월요일 배달 예약 주문을 받고 있어요</b>'
    + '<small>일요일은 배달을 쉬어요 · 지금 주문하시면 내일(월요일)에 순차 배달해 드려요</small></div>';
}
/* ── 현금영수증 표기 ── */
function receiptLabel(t){
  if (t === "income") return "소득공제(휴대폰번호)";
  if (t === "expense") return "지출증빙(사업자번호)";
  return "";
}
function rcptHtml(){
  if (businessCheckout()) return '<div class="rcpt" id="businessInvoiceNotice"><b>계산서 발행 요청</b>'
    + '<p>사업자 주문은 무통장입금만 가능합니다. 입금 확인 후 가입하신 사업자 정보로 계산서 발행을 진행합니다.</p></div>';
  var f = state.form, t = f.receiptType || "none";
  function c(k, label){ return '<button data-rcpt="' + k + '"' + (t === k ? ' class="on"' : '') + ' aria-pressed="' + (t === k) + '">' + label + '</button>'; }
  var h = '<div class="rcpt" id="rcptBox"><div class="rcpt-h"><b>🧾 현금영수증 자동 발급 신청 (선택)</b>'
    + '<small>무통장입금 주문에서 소득공제나 지출증빙을 선택하시면 이번 주문은 입금 확인 후 토스페이먼츠를 통해 자동 발급해요. 선택하지 않아도 주문할 수 있어요. 카드 결제는 카드 매출전표가 발급돼요.</small></div><div class="chips">'
    + c("none", "안 함") + c("income", "소득공제 · 휴대폰번호") + c("expense", "지출증빙 · 사업자번호")
    + '</div>';
  if (t !== "none"){
    h += '<div class="field"><label for="ckRcptNo">' + (t === "expense" ? "사업자번호" : "휴대폰번호") + '</label>'
      + '<input id="ckRcptNo" inputmode="numeric" value="' + esc(f.receiptNo) + '" placeholder="' + (t === "expense" ? "123-45-67890" : "010-0000-0000") + '">'
      + (t === "expense" ? '<span id="rcptExpenseHint" class="fhint" aria-live="polite">사업자등록번호 10자리를 입력해 주세요.</span>' : "")
      + '<span class="fhint">발급·조회·취소를 위해 토스페이먼츠에 신청 번호, 증빙 종류, 발급용 주문번호, 상품명과 거래·면세 금액을 전달해요. 매장 발급을 원하시면 자동 발급을 선택하지 말고 가게에 말씀해 주세요.</span></div>';
  }
  return h + '</div>';
}
function curSlot(){
  var list = slotList(), want = state.slots[ctxKey()];
  for (var i=0;i<list.length;i++) if (list[i].key === want) return list[i];
  return list[0];
}
function deliveryFreshnessDue(mode, wholesale, slot, minute){
  if (mode !== "delivery" || wholesale || !slot) return false;
  var offset = slot.key === "monday_am" ? (8 - kstWeekday()) % 7
    : slot.key === "business_next_pm" ? 1 : SLOT_DAY_OFFSET[slot.key];
  return offset >= 2 || (offset === 1 && minute >= 12*60 && minute < 21*60);
}
var DELIVERY_FRESHNESS_NOTE = "과일·채소는 보관 시간이 길어지면 일부 상품이 무르거나 신선도가 떨어질 수 있어요.";
function selectedDeliveryFreshness(){
  var slot = curSlot();
  return deliveryFreshnessDue(state.mode, businessCheckout(), slot, kstMin()) ? slot : null;
}
function deliveryFreshnessHtml(slot){
  return slot ? '<div class="warn" id="deliveryFreshnessNotice" style="margin-top:12px"><b>' + esc(slot.label)
    + ' · 신선도 안내</b><br>' + DELIVERY_FRESHNESS_NOTE + '</div>' : "";
}
function slotBoxHtml(inBanner){
  var list = slotList(), cur = curSlot(), h = "";
  h += '<div class="slotbox' + (inBanner ? ' inbanner' : '') + '">'
    +  '<div class="ct">' + (state.mode === "pickup" ? "🕞 받는 시간" : "🗓️ 배달 날짜") + ' <em>' + (state.mode === "pickup" ? "매장 픽업 · " + pickupHoursNow() : (businessDelivery() ? "기업도시 · 오후 1회" : "시간 지정 없이 순차 배달")) + '</em></div>'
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
    dropFinishedGates(state.orders);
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
    + '<span style="display:block;margin-top:6px;color:#5E8C89">결제가 끝나면 주문이 바로 접수됩니다. '
    + '무통장입금으로 받으시려면 위에서 <b>무통장입금</b>을 골라 주세요.</span></div>';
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
/* 결제창에 넘긴 주문서를 이 기기에 잠깐 저장한다 — 결제창에서 돌아오면 같은 주문서로 승인·접수한다.
   (결제 도중 새로고침해도 주문 내용을 잃지 않는다. 승인·저장이 끝나면 바로 지운다) */
function tossPendingSave(ord){
  try { localStorage.setItem(TOSS_PENDING_KEY, JSON.stringify({ ord: ord, at: Date.now() })); } catch(e){}
}
function tossPendingTake(orderId){
  try {
    var d = JSON.parse(localStorage.getItem(TOSS_PENDING_KEY) || "null");
    if (!d || !d.ord) return null;
    if (orderId && d.ord.no !== orderId) return null;
    localStorage.removeItem(TOSS_PENDING_KEY);
    return d.ord;
  } catch(e){ return null; }
}
function tossPendingDrop(){
  try { localStorage.removeItem(TOSS_PENDING_KEY); } catch(e){}
}
/* 카드 승인을 확인하는 동안 새로고침해도 안내가 사라지지 않게 이 탭에만 잠깐 적어 둔다.
   다시 열리면 승인을 또 부르지 않고 주문이 접수됐는지 읽기만 한다. */
var TOSS_CHECK_KEY = "hoonie_toss_checking_v1", TOSS_CHECK_MAX_AGE = 10 * 60 * 1000;
function tossCheckSave(ord, amount){
  try { sessionStorage.setItem(TOSS_CHECK_KEY, JSON.stringify({ ord: ord, amount: amount, at: Date.now() })); } catch(e){}
}
function tossCheckDrop(){
  try { sessionStorage.removeItem(TOSS_CHECK_KEY); } catch(e){}
}
async function tossResume(){
  var d = null;
  try { d = JSON.parse(sessionStorage.getItem(TOSS_CHECK_KEY) || "null"); } catch(e){}
  if (!d || !d.ord || !d.ord.no) return false;
  if (!(Date.now() - Number(d.at) < TOSS_CHECK_MAX_AGE)){ tossCheckDrop(); return false; }
  tossDoneHead("⏳", "결제를 확인하고 있어요", "잠시만 기다려 주세요 · 창을 닫지 마세요");
  if (await tossOrderSaved(d.ord.no, 10)){ tossCheckDrop(); tossAccepted(d.ord, null); return true; }
  tossCheckDrop();
  tossUnsure(d.ord.no, d.amount, false);
  return true;
}
/* 주문이 가게 기록에 들어왔는지 2초마다 확인한다 (읽기만) */
async function tossOrderSaved(orderId, tries){
  for (var t = 0; t < tries; t++){
    await new Promise(function(ok){ setTimeout(ok, 2000); });
    var rows = null;
    try { rows = await sbRpc("get_customer_order_statuses", { order_ids: [orderId] }); } catch(e){}
    if (rows && rows.some(function(x){ return x.id === orderId; })) return true;
  }
  return false;
}
function tossAccepted(ord, pay){
  ord.pg = pay || ord.pg || {};
  ord.pay = ord.pg.payLabel || "카드(토스페이먼츠)";
  ord.status = "received"; ord.statusAt = Date.now();
  state.order = ord;
  state.orders = state.orders.filter(function(o){ return o && o.no !== ord.no; });
  state.orders.unshift(ord);
  rememberMyOrder(ord.no);
  saveOrders();
  /* 새 주문 알림은 서버(place_order)가 보냈으므로 여기서 또 보내지 않는다 */
  saveRecent();
  decStock(false);        /* 서버가 이미 재고를 줄였다 — 이 기기 화면만 맞춘다 */
  showDone(ord);
}
/* 카드값이 나갔는지 확실하지 않을 때 — '청구 없음'이라고 하지 않는다 */
function tossUnsure(orderId, amount, approved){
  tossDoneHead("!", approved ? "결제는 됐는데 주문이 접수되지 않았어요" : "결제가 됐는지 확인하고 있어요",
    "<b>다시 결제하지 마세요.</b> 카드값이 이미 나갔을 수 있어요.<br>아래 번호로 전화 주시면 바로 확인해 드립니다.",
    '<div class="dcard"><div class="drow no"><span>주문번호</span><b>' + esc(orderId) + '</b></div>'
    + '<div class="drow big"><span>결제 금액</span><b>' + money(amount) + '원</b></div></div>'
    + '<button class="ghost" data-tossgo="shop">쇼핑 화면으로</button>');
}
function tossInitWidgets(){
  var SDK = tossSdk();
  if (!SDK) return null;
  if (!tossWidgets) tossWidgets = SDK(TOSS_CLIENT_KEY).widgets({ customerKey: (SDK.ANONYMOUS || TOSS_ANONYMOUS) });
  return tossWidgets;
}
function tossPay(amount, orderName, ord){
  return new Promise(function(resolve, reject){
    var w;
    try { w = tossInitWidgets(); } catch(e){ reject(e); return; }
    if (!w){ reject({ code: "toss_sdk", message: "토스페이먼츠 SDK를 불러오지 못했어요" }); return; }
    if (!ord || !ord.no){ reject({ code: "no_order", message: "주문서를 만들지 못했어요" }); return; }
    var base = location.origin + location.pathname;
    var req = {
      orderId: ord.no,                     /* 우리 주문번호 = 토스 주문번호 (승인·저장·중복방지에 같이 쓴다) */
      orderName: orderName,
      successUrl: base + "?payment=success",
      failUrl: base + "?payment=fail",
      customerName: String(state.form.name || "").slice(0, 100),
      customerMobilePhone: String(state.form.phone || "").replace(/[^0-9]/g, "").slice(0, 15)
    };
    if (TOSS_TAX_FREE) req.taxFreeAmount = amount;   /* 면세 상점이면 전액을 면세금액으로 */
    tossPendingSave(ord);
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

/* ── 토스페이먼츠 결제창에서 돌아온 화면 (?payment=success|fail)
   성공: 결제창이 준 paymentKey·orderId·amount 와 대기 주문서를 서버(toss-confirm)로 보내
        토스 승인 → 재고·차단 검사(place_order) → 주문 저장까지 끝낸 뒤에만 완료 화면을 보여 준다.
   실패: 안내만. 주문은 접수되지 않는다. */
function tossDoneHead(icon, title, sub, bodyHtml){
  $("#doneBody").innerHTML = '<div class="dchk">' + icon + '</div>'
    + '<h1>' + title + '</h1>'
    + '<p class="sub">' + sub + '</p>' + (bodyHtml || '')
    + '<p class="dfoot">훈이네과일야채 단구점 · ' + STORE.addr + '<br>문의 ' + STORE.tel + '</p>';
  showView("done");
  window.scrollTo(0, 0);
  $$("[data-tossgo]").forEach(function(b){
    b.addEventListener("click", function(){
      var to = b.getAttribute("data-tossgo");
      if (to === "cart"){ openCart(); return; }
      showView("shop"); renderAll(); window.scrollTo(0,0);
    });
  });
}
var TOSS_GO_BTNS = '<button class="cta" data-tossgo="cart">장바구니로 돌아가기</button>'
  + '<button class="ghost" data-tossgo="shop">쇼핑 계속하기</button>';
async function tossReturn(){
  var q, res;
  try { q = new URLSearchParams(location.search); res = q.get("payment"); } catch(e){ return false; }
  if (res !== "success" && res !== "fail") return tossResume();
  tossCheckDrop();
  var amount = Number(q.get("amount") || 0);
  var orderId = q.get("orderId") || "";
  var paymentKey = q.get("paymentKey") || "";
  var code = q.get("code") || "", msg = q.get("message") || "";
  /* 새로고침·뒤로가기 때 안내가 다시 뜨지 않게 주소를 정리한다 */
  try { history.replaceState(null, "", location.pathname + (location.hash || "")); } catch(e){}

  if (res !== "success"){
    tossPendingDrop();
    tossDoneHead("✕", "결제를 마치지 않았어요",
      "토스페이먼츠 결제창에서 결제가 취소되었거나 끝나지 않았어요.<br>주문은 접수되지 않았습니다.",
      (code ? '<div class="dcard"><div class="dmsg">' + esc(code) + (msg ? '<br>' + esc(msg) : '') + '</div></div>' : '')
      + '<div class="dguide">장바구니는 그대로예요. 다시 결제하시거나 무통장입금으로 주문해 주세요.</div>' + TOSS_GO_BTNS);
    return true;
  }

  tossDoneHead("⏳", "결제를 확인하고 있어요", "잠시만 기다려 주세요 · 창을 닫지 마세요");

  var ord = tossPendingTake(orderId);
  if (!ord){
    tossDoneHead("!", "주문 정보를 찾지 못했어요",
      "결제는 됐을 수 있지만 이 화면에서 주문서를 찾지 못했어요.<br>아래 번호로 전화 주시면 바로 확인해 드립니다.",
      '<div class="dcard"><div class="drow no"><span>주문번호</span><b>' + esc(orderId) + '</b></div>'
      + (amount ? '<div class="drow big"><span>결제 금액</span><b>' + money(amount) + '원</b></div>' : '')
      + '</div>' + TOSS_GO_BTNS);
    return true;
  }
  if (Number(ord.total) !== amount){
    tossDoneHead("!", "결제 금액이 주문 금액과 달라요",
      "결제를 마치지 못했어요. 가게로 전화 주시면 확인해 드립니다.",
      '<div class="dcard"><div class="drow big"><span>결제한 금액</span><b>' + money(amount) + '원</b></div>'
      + '<div class="drow"><span>주문 금액</span><b>' + money(ord.total) + '원</b></div></div>' + TOSS_GO_BTNS);
    return true;
  }

  tossCheckSave(ord, amount);
  var r = null;
  try {
    var resp = await fetch(TOSS_CONFIRM_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentKey: paymentKey, orderId: orderId, amount: amount, order: ord })
    });
    r = await resp.json();
  } catch(e){ r = null; }

  /* 응답이 끊겼으면 주문이 접수됐는지 가게 기록을 몇 번 확인한다 (읽기만 — 승인을 다시 부르지 않는다) */
  if (!r || typeof r.ok !== "boolean" || r.uncertain){
    if (await tossOrderSaved(orderId, 4)) r = { ok: true };
  }
  tossCheckDrop();

  if (r && r.ok){
    tossAccepted(ord, r.pay || { paymentKey: paymentKey });
    return true;
  }

  var refunded = !!(r && r.refunded);
  /* 카드값이 나갔는지 확실하지 않으면 '청구 없음'이라고 하지 않는다 */
  if (!refunded && (!r || r.ok !== false || r.uncertain || r.approved)){
    tossUnsure(orderId, amount, !!(r && r.approved));
    return true;
  }
  tossDoneHead("✕", refunded ? "결제를 취소했어요" : "결제를 마치지 못했어요",
    refunded ? "결제까지 끝났지만 주문을 접수할 수 없어 <b>결제를 자동으로 취소(환불)</b>했어요.<br>카드 청구는 없습니다."
      : "결제 승인이 되지 않았어요. 카드 청구는 없습니다.<br>다시 시도하시거나 무통장입금으로 주문해 주세요.",
    '<div class="dcard">'
    + '<div class="drow no"><span>주문번호</span><b>' + esc(orderId) + '</b></div>'
    + '<div class="drow big"><span>결제 금액</span><b>' + money(amount) + '원</b></div>'
    + (r && r.message ? '<div class="dmsg">' + esc(r.message) + '</div>' : '')
    + '</div>' + TOSS_GO_BTNS);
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

/* ────────────────────────────────────────────────
   3. 계산
   ──────────────────────────────────────────────── */
function count(){ var n=0; for (var i=0;i<state.cart.length;i++) n += state.cart[i].qty; return n; }
function subtotal(){ var s=0; for (var i=0;i<state.cart.length;i++) s += linePrice(state.cart[i]) * state.cart[i].qty; return s; }
/* ── 사과 10kg 특가 ─────────────────────────────
   사과 금액은 결제 금액에는 들어가지만, 최소주문금액 조건은
   '다른 상품' 합계(otherSubtotal)로만 본다. 사과를 담았으면 다른 상품 30,000원 이상이 조건이다. */
/* 계란(행사) 상품인지 — cats 에 "egg" 가 들어 있으면 계란으로 본다 */
function isEggProduct(p){ return !!p && (p.cats || []).indexOf(EGG_CAT) > -1; }
/* 사과 10kg 특가·행사 계란을 뺀 일반 상품 합계 —
   배달 최소주문금액(시내 3만 원·외곽 5만 원)은 이 금액으로 본다. */
function deliveryBaseSubtotal(){
  var s = 0;
  for (var i=0;i<state.cart.length;i++){
    var l = state.cart[i], p = byId(l.pid);
    if (!p || p.id === APPLE_DEAL_ID || isEggProduct(p)) continue;
    s += linePrice(l) * l.qty;
  }
  return s;
}
function otherSubtotal(){
  var s = 0;
  for (var i=0;i<state.cart.length;i++){
    if (state.cart[i].pid === APPLE_DEAL_ID) continue;
    s += linePrice(state.cart[i]) * state.cart[i].qty;
  }
  return s;
}
function appleRequirement(){
  var apple = 0;
  for (var i=0;i<state.cart.length;i++) if (state.cart[i].pid === APPLE_DEAL_ID) apple += linePrice(state.cart[i]) * state.cart[i].qty;
  var other = otherSubtotal();
  return { has: apple > 0, apple: apple, other: other,
           gap: apple > 0 ? Math.max(0, APPLE_ADDON_MIN - other) : 0 };
}
/* 사과 10kg 조건 안내 카드 (장바구니·주문서 공용) */
function appleDealNoticeHtml(){
  var req = appleRequirement();
  if (!req.has) return "";
  if (req.gap){
    return '<div class="mincard"><b>사과 10kg 특가는 다른 상품 ' + money(APPLE_ADDON_MIN) + '원 이상과 함께 주문할 수 있어요</b>'
      + '<p>다른 상품 ' + money(req.other) + '원 담김 · ' + money(req.gap) + '원 더 담아 주세요.<br>'
      + '사과 10kg 특가 ' + money(req.apple) + '원은 최소주문금액에 들어가지 않아요.'
      + (state.mode === "pickup" ? '<br>포장(픽업) 주문도 같은 조건이에요.' : '') + '</p></div>';
  }
  return '<div class="warn green" style="margin-top:12px">사과 10kg 특가 조건을 충족했어요 · 다른 상품 ' + money(req.other) + '원을 함께 주문해요</div>';
}
function zoneInfo(){ return state.mode === "pickup" ? ZONES.pickup : ZONES[state.zone]; }
/* 딸기 배달은 딸기 말고 다른 상품을 15,000원 이상 함께 담아야 한다 (딸기만으로 배달 최소금액 채우기 금지 — 2026-11-27 사장님) */
var STRAWBERRY_ADDON_MIN = 15000;
function isStrawberryProduct(p){ return !!p && (p.id === STRAWBERRY_BOX || String(p.id).indexOf("strawberry") === 0); }

var STRAWBERRY_TIP = "받은 당일 섭취 권장";
function strawberryCartNoticeHtml(){
  if (!state.cart.some(function(line){ return isStrawberryProduct(byId(line.pid)); })) return "";
  return '<div class="warn green"><b>🍓 딸기는 받은 당일에 드시는 걸 권장해요.</b><br>'
    + '쉽게 무를 수 있으니 바로 드시지 않을 때는 냉장 보관해 주세요.</div>';
}

function deliveryRequirements(){
  var hasBox = false, otherTotal = 0, egg = 0;
  state.cart.forEach(function(line){
    var p = byId(line.pid), amount = linePrice(line) * line.qty;
    /* 사과 10kg 특가 금액은 최소주문금액 계산에서 완전히 제외 — 조건은 appleRequirement() 가 따로 본다 */
    if (p.id === APPLE_DEAL_ID) return;
    /* 행사 계란 금액도 배달 최소주문금액에는 들어가지 않는다 (계란만 담아 무료배달을 채우지 못하게) */
    if (isEggProduct(p)){ egg += amount; otherTotal += amount; return; }
    if (p.id === STRAWBERRY_BOX) hasBox = true;   /* 2026-11-27 22:10 사장님: 일반 딸기 "다른 상품 15,000원" 조건 해제 (지난 2kg 박스 특가만 해당) */
    else otherTotal += amount;
  });
  var base = deliveryBaseSubtotal();
  var strawberryGap = hasBox ? Math.max(0, STRAWBERRY_ADDON_MIN - otherTotal) : 0;
  var notes = [];
  if (strawberryGap) notes.push("딸기 배달은 딸기 말고 다른 상품을 15,000원 이상 함께 주문해 주세요. 다른 상품 " + money(strawberryGap) + "원 더 담아 주세요.");
  var baseGap = Math.max(0, zoneInfo().min - base);
  return {
    base: base,
    egg: egg,
    baseGap: baseGap,
    strawberryGap: strawberryGap,
    gap: Math.max(baseGap, strawberryGap),
    notes: notes
  };
}

function pickupGap(){ return Math.max(0, ZONES.pickup.min - subtotal()); }
function remaining(){
  var appleGap = appleRequirement().gap;
  if (state.mode === "pickup") return Math.max(pickupGap(), appleGap);
  return Math.max(deliveryRequirements().gap, appleGap);
}
function meetMin(){
  /* 사과 10kg 특가를 담았으면 배달·포장 모두 다른 상품 30,000원 이상이어야 한다 */
  if (appleRequirement().gap) return false;
  if (state.mode === "pickup") return pickupGap() === 0;
  var req = deliveryRequirements();
  return req.gap === 0;
}
/* 주문 버튼이 잠긴 이유 (장바구니·주문서 공용) — 없으면 빈 문자열 */
function blockReason(){
  if (cartHasSameDayItem() && !sameDaySlot(curSlot())) return SAME_DAY_ITEM_NOTE;
  if (PurchaseWait.waiting()) return "가격·재고 확정 후 주문할 수 있어요";
  if (orderPaused()) return pauseUntilText() + "부터 주문할 수 있어요";
  if (state.mode === "delivery" && deliveryPaused()) return "배달 주문은 " + pauseUntilText() + "부터 가능해요";
  if (state.mode === "delivery" && weekendDeliveryOff()) return "배달 주문은 일요일 밤 9시부터 월요일 오전 예약으로 받아요 · 포장은 가능해요";
  /* 날짜 비교는 날짜를 보여 준 주문서에서만 한다. 다시 그린 뒤에도 품절·최소금액 검사는 이어서 한다 */
  if (state.view === "checkout" && state.mode === "delivery" && state.zone === "business" && !failedOrder && displayedBusinessDate !== curSlot().date){
    renderCheckout();
    toast("배달 날짜가 바뀌었어요. 날짜를 확인하고 다시 눌러 주세요.");
  }
  var issue = cartStockIssue();
  if (issue) return issue;
  var ap = appleRequirement();
  if (ap.gap) return "다른 상품 " + money(ap.gap) + "원 더 담아 주세요";
  if (state.mode === "pickup" && pickupGap()) return money(pickupGap()) + "원 더 담으면 포장 주문돼요";
  if (state.mode === "delivery"){
    var po = pickupOnlyIssue();
    if (po) return po;
    var req = deliveryRequirements();
    if (req.gap) return money(req.gap) + "원 더 담으면 배달돼요";
  }
  return "";
}
function minOrderHtml(){
  if (meetMin()) return "";
  if (state.mode === "pickup") {
    var gap = pickupGap();
    if (!gap) return "";
    return '<div class="mincard"><b>온라인 포장까지 ' + money(gap) + '원 남았어요</b>'
      + '<p>온라인 포장은 20,000원부터 준비해 드려요. 그 미만은 매장에 오셔서 바로 구매하실 수 있어요.</p></div>';
  }
  /* C급(포장 전용) 상품이 담겨 있으면 최소주문 안내 대신 pickupOnlyCardHtml() 이 포장 전환을 안내한다 */
  if (pickupOnlyNames().length) return "";
  var z = zoneInfo(), req = deliveryRequirements();
  if (req.gap === 0) return "";
  /* 시내권은 사과 10kg 조건(다른 상품 3만원)과 배달 최소주문이 같은 금액이라 안내가 겹칩니다 — 한 장만 보여 줍니다 */
  if (state.zone === "city" && appleRequirement().gap && !req.notes.length) return "";
  var title = z.short + " 배달까지 " + money(req.gap) + "원 남았어요";
  var notes = req.notes.slice();
  /* 계란 금액이 빠졌다는 것도 같이 알려 준다 — 왜 금액이 안 맞는지 손님이 알 수 있게 */
  if (req.egg) notes.push("계란 " + money(req.egg) + "원은 배달 최소주문금액에 들어가지 않아요.");
  if (!req.notes.length) notes.push(money(z.min) + "원부터 배달돼요.");
  return '<div class="mincard"><b>' + title + '</b><p>' + notes.join("<br>") + '</p>'
    + '<button data-mode="pickup">🏪 포장으로 변경하기</button></div>';
}
function todayStr(){ return koreanDateKey(); }
/* 배달 / 포장 전환 */
function setMode(mode){
  state.mode = (mode === "pickup") ? "pickup" : "delivery";
  save();
  renderAll();
}
function payable(){ return subtotal(); }

function save(){
  try {
    localStorage.setItem(KEY, JSON.stringify({cart: state.cart, mode: state.mode, zone: state.zone, slots: state.slots, outerSlotsV2: true}));
  } catch(e){}
}
/* 옵션 상품을 따로 나눈 경우 — 예전 장바구니·지난 주문의 (상품, 옵션 번호)를 새 상품으로 옮긴다
   딸기(2026-11-25) · 안동 부사사과 15개/10kg/A급 10kg(2026-11-26) */
var LEGACY_SPLITS = {
  strawberry: ["strawberry-4x5", "strawberry-3x5", "strawberry-3x4"],
  apple: ["apple-andong-10-1214", "apple-10kg", "apple-a-10kg"]
};
function migrateLegacyStrawberryLine(line){
  var ids = line && LEGACY_SPLITS[line.pid];
  if (!ids) return line;
  var oi = Number(line.oi || 0);
  if (!Number.isInteger(oi) || oi < 0 || oi >= ids.length) return null;
  return {pid:ids[oi], oi:0, qty:line.qty};
}
function load(){
  try {
    var raw = localStorage.getItem(KEY);
    if (raw) {
      var d = JSON.parse(raw);
      if (d && Array.isArray(d.cart)) {
        state.cart = d.cart.map(migrateLegacyStrawberryLine).filter(function(l){ var p = l && byId(l.pid); return p && l.qty > 0 && orderableOption(p, l.oi); });
      }
      if (d && d.mode === "pickup") state.mode = "pickup";
      else if (d && d.zone && ZONES[d.zone]) { state.mode = "delivery"; state.zone = d.zone; }
      if (d && d.slots && typeof d.slots === "object") {
        state.slots = d.slots;
        if (!d.outerSlotsV2) delete state.slots.delivery_outer;
      }
    }
    /* 2026-11-28 사장님: 포장 1,000원 쿠폰·바나나 100원 이벤트를 없애면서 기기에 남은 저장값도 지운다 */
    localStorage.removeItem("hoonie_retail_pickup_coupon_v1");
    localStorage.removeItem("hoonie_retail_banana_event_v1");
  } catch(e){}
}

/* ────────────────────────────────────────────────
   6. 배달 / 포장 탭 · 안내 배너
   ──────────────────────────────────────────────── */
function renderMode(){
  var cutoffLabel = deliveryCutoffLabel();
  var f = $("#heroDeliveryCutoff"), detail = $("#footerDeliveryCutoff");
  if (f) f.textContent = jan2EarlyClose() ? "오늘 배달 마감" : cutoffLabel + " 마감";
  if (detail) detail.textContent = jan2EarlyClose() ? "오늘 배달 마감" : "배달 " + cutoffLabel;
  $$("#modeTabs button").forEach(function(b){
    var on = b.getAttribute("data-mode") === state.mode;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  var el = $("#modeBanner");
  if (state.mode === "delivery" && jan2EarlyClose()){
    el.innerHTML = jan2CloseBanner();
    return;
  }
  if (PurchaseWait.waiting()){
    var maintenance = $("#maintenanceNotice");
    if (maintenance.open) maintenance.close();
    el.innerHTML = PurchaseWait.banner();
    return;
  }
  if (state.mode === "pickup") {
    el.innerHTML = (pickupSameDayOrderable() ? '' : pickupClosedBannerHtml())
      + '<div class="banner pick">'
      + '<b><span class="bn-ico">🏪</span>매장 포장 · 온라인 포장 20,000원부터</b>'
      + '<small>단구로 398 상가동 101호 · 포장 가능 ' + pickupHoursNow() + ' · 준비되면 바로 받아 가세요</small>'
      + slotBoxHtml(true)
      + '</div>';
  } else {
    var sunNote = (isSundayKst() && !sundayNightOpen()) || (kstWeekday() === 6 && deliveryClosed());
    el.innerHTML = (deliveryPaused() ? '' : businessDelivery() ? businessNotice() : (sundayNightOpen() ? sundayNightBannerHtml() : (sunNote ? sundayBannerHtml() : (deliveryClosed() ? deliveryClosedBannerHtml() : ''))))
      + '<div class="banner deliv">'
      + '<b><span class="bn-ico">🛵</span>무료배달 최소주문</b>'
      + '<small>원주 시내 30,000원 이상 · 기업도시 및 외곽 50,000원 이상 · 계란 금액 제외 · 일요일 배달 쉼</small>'
      + '<div class="chips">'
      +   '<button data-zone="city"' + (state.zone === "city" ? ' class="on"' : '') + '>원주 시내권 <em>3만원 이상</em></button>'
      +   '<button data-zone="business"' + (state.zone === "business" ? ' class="on"' : '') + '>기업도시 <em>5만원 이상</em></button>'
    +   '<button data-zone="outer"' + (state.zone === "outer" ? ' class="on"' : '') + '>태장·우산동·흥업면 <em>5만원 이상</em></button>'
      + '</div>'
      + slotBoxHtml(true)
      + '</div>';
  }
  if (orderPaused()){
    if (!pauseExtendsToday()) el.insertAdjacentHTML("afterbegin", orderPauseBannerHtml());
  } else if (state.mode === "delivery" && deliveryPaused()){
    el.insertAdjacentHTML("afterbegin", deliveryPauseBannerHtml());
  }
}

/* ────────────────────────────────────────────────
   7. 카테고리 · 메뉴 목록
   ──────────────────────────────────────────────── */
// 대상 가격을 서버에서 받은 뒤에만 시간 한정 표시
function nightDeal1217(p){
  var o = ov(p.id);
  return o.night1217 === true && koreanStamp() >= "2026-12-17 21:00" && koreanStamp() < "2026-12-18 00:00" && o.price === NIGHT_PRICES_1217[p.id];
}
var NIGHT_PRICES_1217 = {"strawberry-schi-1kg":18800,"cherry-chile-1pack-1215":11800,"lemon-115":45000,"banana-sumifru-1212":2500,"pineapple":6000,"cafe-grapefruit-case-1211":38000,"cafe-white-dragonfruit-case-1211":20000,"strawberry-nonsan-35-1217":7500,"strawberry-chungju-35-1217":7900,"gyullo-b-m-1217":9900,"strawberry-schi-34-1kg-1208":9000,"mango-gold-14-1217":58000,"strawberry-shushu-1-1217":11800,"strawberry-shushu-34-1217":11800,"avocado-chile-18-1217":22000,"pear-15kg-1217":40000};
function matches(p){
  if (isSold(p)) return false;
  if (state.filter !== "all" && p.cats.indexOf(state.filter) < 0
      && !(state.filter === "deal" && (nightDeal1217(p) || (clearanceOf(p.id) && clearanceOf(p.id).deal)))) return false;
  var q = state.q.trim().toLowerCase();
  if (!q) return true;
  var hay = p.name + " " + p.unit + " " + (p.origin||"") + " " + (p.desc||"") + " " + (p.tags||[]).join(" ");
  return hay.toLowerCase().indexOf(q) > -1;
}
function qtyOf(pid){
  var n = 0;
  for (var i=0;i<state.cart.length;i++) if (state.cart[i].pid === pid) n += state.cart[i].qty;
  return n;
}
/* 첫 화면 코너 (2026-12-26) — 위 사진을 누르면 그 코너로 내려간다.
   상품은 위에서부터 처음 맞는 코너 한 곳에만 들어간다. rows 는 한 줄 목록으로 짧게 보여준다. */
var CORNERS = [
  {key:"strawberry", label:"딸기", rows:true, test:function(p){ return isStrawberryProduct(p); }},
  {key:"deal", label:"오늘 특가"},
  {key:"box", label:"대용량 박스", rows:true, last:true, test:function(p){ return p.cats.indexOf("cafe-box") > -1; }},
  {key:"egg", label:"계란", rows:true, late:true, test:function(p){ return isEggProduct(p); }},
  {key:"citrus", label:"귤·한라봉", test:function(p){ return isFruit(p) && /귤|만다린|한라봉|천혜향|레드향|황금향/.test(p.name); }},
  {key:"apple", label:"사과·배", test:function(p){ return isFruit(p) && /사과|시나노골드|배$|감$|곶감|반건시|건대추/.test(p.name); }},
  {key:"grape", label:"포도·베리", test:function(p){ return isFruit(p) && /샤인|포도|캠벨|블루베리|체리/.test(p.name); }},
  {key:"world", label:"키위·수입과일", test:function(p){ return isFruit(p); }},
  {key:"tofu", label:"두부·콩나물", rows:true, test:function(p){ return /두부|콩나물|숙주|곱슬이|묵$/.test(p.name); }},
  {key:"veg", label:"채소", rows:true, test:function(){ return true; }}
];
var CORNER_ORDER = ["strawberry","deal","citrus","apple","grape","world","veg","tofu","egg","box"];
var cornerNow = "", catsHtml = "", cornerOpen = {}, CORNER_SHOW = 8;   /* 코너마다 8개까지 먼저 보여주고 나머지는 "더 보기" */
function isFruit(p){ return p.cats.indexOf("fruit") > -1; }
function cornersOn(){ return !PurchaseWait.waiting() && state.filter === "all" && !state.q.trim(); }
function cornerList(){
  var got = {}, all = PRODUCTS.filter(function(p){ return !isSold(p); });
  all.forEach(function(p){
    for (var i=0;i<CORNERS.length;i++) if (CORNERS[i].test && CORNERS[i].test(p)){
      (got[CORNERS[i].key] = got[CORNERS[i].key] || []).push(p); return;
    }
  });
  if (!danguNightDeals()) got.deal = dealProducts();   /* 밤 행사 때는 맨 위 행사 칸에 이미 나온다 */
  return CORNER_ORDER.map(function(key){
    var c = CORNERS.filter(function(x){ return x.key === key; })[0];
    var items = pricierFirst(got[key] || []);
    /* 코너 맨 앞에 먼저 보일 상품 (한라봉·천혜향은 12/26 사장님 요청) */
    (key === "grape" ? [/샤인/] : key === "citrus" ? [/천혜향/, /한라봉/] : key === "world" ? [/토마토/] : []).forEach(function(re){
      items = items.filter(function(p){ return re.test(p.name); }).concat(items.filter(function(p){ return !re.test(p.name); }));
    });
    return {key:key, label:c.label, rows:c.rows, items:items};
  }).filter(function(c){ return c.items.length; });
}
function renderCats(){
  var on = !PurchaseWait.waiting();
  $(".cats").hidden = !on;
  if (!on) return;
  var html = cornerList().map(function(c){
    var p = (c.key === "strawberry" && leadStrawberry(c.items)) || c.items.filter(function(x){ return IMG[x.img] && String(IMG[x.img]).indexOf("examples") < 0; })[0]
      || c.items.filter(function(x){ return IMG[x.img]; })[0];
    if (c.key === "deal") p = null;
    return '<button type="button" data-corner="' + c.key + '">'
      + '<span class="cn-ph">' + (p ? '<img src="' + IMG[p.img] + '" alt="" decoding="async">' : '<b>특가</b>') + '</span>'
      + '<span class="cn-t">' + c.label + '</span></button>';
  }).join("");
  if (html !== catsHtml){ catsHtml = html; $("#catIn").innerHTML = html; cornerNow = ""; }
}
function markCorner(){
  var secs = document.querySelectorAll("#menuList .corner"), now = "";
  for (var i=0;i<secs.length;i++) if (secs[i].getBoundingClientRect().top < 120) now = secs[i].getAttribute("data-corner-sec");
  if (now === cornerNow) return;
  cornerNow = now;
  document.querySelectorAll("#catIn [data-corner]").forEach(function(b){
    var on = b.getAttribute("data-corner") === now, box = $("#catIn");
    b.classList.toggle("on", on);
    if (on) box.scrollLeft = b.offsetLeft - (box.clientWidth - b.offsetWidth) / 2;
  });
}
function goCorner(key){
  if (state.q){ state.q = ""; $("#q").value = ""; $("#qClear").hidden = true; }
  if (state.filter !== "all") state.filter = "all";
  renderDeals(); renderMenu();
  var sec = document.querySelector('[data-corner-sec="' + key + '"]');
  if (sec) window.scrollTo(0, sec.getBoundingClientRect().top + window.scrollY - 46);
  markCorner();
}
function rowAction(p){
  var q = qtyOf(p.id);
  if (p.opts){
    return '<button class="madd" data-add="' + p.id + '" aria-label="' + esc(p.name) + ' 옵션 담기">담기</button>';
  }
  if (q > 0){
    return '<span class="mstp">'
      + '<button data-dec="' + p.id + '" aria-label="' + esc(p.name) + ' 수량 줄이기">−</button>'
      + '<b>' + q + '</b>'
      + '<button data-inc="' + p.id + '" aria-label="' + esc(p.name) + ' 수량 늘리기">+</button>'
      + '</span>';
  }
  return '<button class="madd" data-add="' + p.id + '" aria-label="' + esc(p.name) + ' 담기">담기</button>';
}
/* 사진이 등록되지 않은 상품은 같은 과일의 예시 사진을 쓰고 "예시"라고 밝힌다 */
function cratePhoto(p){
  if (IMG[p.img]) return thumb(p);
  var key = isStrawberryProduct(p) ? "strawberry" : /감귤/.test(p.name) ? "tangerine" : /신고배/.test(p.name) ? "ai-pear" : /^체리/.test(p.name) ? "ai-cherry" : "";
  return IMG[key] ? '<img src="' + IMG[key] + '" alt="' + esc(p.name) + ' (예시)" loading="lazy" decoding="async"><span class="ct-ex">예시</span>'
    : '<span class="ct-none">사진 준비 중</span>';
}
/* 첫 화면 상품 칸 — 큰 사진 아래 이름과 가격. lead 는 맨 앞에 크게 놓는 상품 (2026-12-26) */
function crateHtml(p, lead){
  var sold = isSold(p), waiting = PurchaseWait.waiting(), clb = clearanceOf(p.id), egg = isEggProduct(p);
  var tip = isStrawberryProduct(p) ? STRAWBERRY_TIP : p.tip, cmt = commentOf(p), q = qtyOf(p.id);
  var badges = gradeChipHtml(p);
  if (!sold && nightDeal1217(p)) badges += '<span class="bdg hot">밤 12시까지</span>';
  var bs = ((clb && clb.badges) || p.badges || []).slice(0, 2);
  if (sundayPickupSaleOn() && SUNDAY_SALE_IDS.indexOf(p.id) !== -1 && !bs.some(function(b){ return b[0] === "특가"; })) bs.unshift(["특가","hot"]);
  bs.forEach(function(b){ badges += '<span class="bdg ' + b[1] + '">' + b[0] + '</span>'; });
  var price = waiting ? '<span class="ct-wait">가격 확정 전</span>'
    : (clb && clb.was && !p.opts ? '<s class="was">' + money(clb.was) + '원</s>' : '')
      + '<strong>' + money(p.opts ? fromPrice(p) : priceOf(p, 0)) + '<i>원' + (p.opts ? '부터' : '') + '</i></strong>';
  var action = !sold ? rowAction(p)
    : PurchaseWait.enabled() && productAvailable(p)
      ? '<button class="madd" data-wait-restock="' + esc(p.id) + '">입고 알림</button>'
      : '<button class="madd sold" disabled aria-label="' + esc(p.name) + ' 품절">품절</button>';
  return '<article class="crate' + (lead ? ' lead' : '') + (sold ? ' sold' : '') + '" data-id="' + p.id + '">'
    + '<div class="ct-img">' + cratePhoto(p) + (p.opts && q ? '<span class="ct-cnt">' + q + '개 담음</span>' : '') + '</div>'
    + '<div class="ct-act">' + action + '</div>'
    + '<div class="ct-box"><div class="ct-tag">'
    +   (badges ? '<div class="mbadges">' + badges + '</div>' : '')
    +   '<h3>' + esc(p.name) + '</h3>'
    +   '<p class="ct-meta">' + (p.origin ? '<span>' + esc(p.origin) + '</span> ' : '') + '<span>' + esc(p.unit) + '</span>'
    +     (p.opts ? ' <span>옵션 ' + p.opts.filter(productAvailable).length + '가지</span>' : '') + '</p>'
    +   price
    +   (waiting ? '' : stockBadgeHtml(p) + pickupTagHtml(p))
    +   (!waiting && businessCheckout() && priceOf(p, 0) < regularPriceOf(p, 0) ? '<p class="business-price">사업자 가격 적용</p>' : '') + memberTagHtml(p)
    +   (egg ? '<p class="ct-note">' + esc(EGG_MIN_NOTE) + '</p>' : (p.id === STRAWBERRY_BOX || p.id === APPLE_DEAL_ID) && p.desc ? '<p class="ct-note">' + esc(p.desc) + '</p>' : '')
    +   (isPickupOnly(p, 0) ? '<p class="ct-note">' + pickupOnlyWhy(p, 0) + '</p>' : '')
    +   (!sold && tip ? '<p class="ct-note">' + esc(tip) + '</p>' : '')
    +   (cmt ? '<p class="ct-note">사장님: ' + esc(cmt) + '</p>' : '')
    + '</div></div></article>';
}
function renderReorder(){
  var btn = $("#reorderBtn"), o = lastOrder();
  if (!btn) return;
  if (!o || !o.items || !o.items.length){ btn.hidden = true; return; }
  btn.hidden = false;
  btn.innerHTML = '지난번 시킨 거 그대로 담기 <span style="font-weight:800;color:#125A34">(' + o.items.length + '종)</span>';
}
function dangu1218Sort(list){
  var deals = danguNightDeals();
  if (!deals) return list;
  var ids = Object.keys(deals);
  function rank(p){
    var i = ids.indexOf(p.id);
    return i >= 0 ? i : isStrawberryProduct(p) ? ids.length : ids.length + 1;
  }
  return list.sort(function(a,b){ return rank(a)-rank(b); });
}
/* 같은 과일끼리는 비싼 것부터 보여준다. 과일 종류의 자리는 그대로 두고 그 안에서만 순서를 바꾼다 */
var FRUIT_FAMILIES = [/딸기/, /샤인/, /감귤|귤/, /사과|시나노골드/, /배$/, /^체리/, /키위|참다래/, /아보카도/, /용과/, /블루베리/];
function fruitFamily(p){
  if (p.cats.indexOf("fruit") < 0) return -1;
  for (var i=0;i<FRUIT_FAMILIES.length;i++) if (FRUIT_FAMILIES[i].test(p.name)) return i;
  return -1;
}
function pricierFirst(list){
  var groups = {}, price = function(p){ return p.opts ? fromPrice(p) : priceOf(p, 0); };
  list.forEach(function(p){ var f = fruitFamily(p); if (f >= 0) (groups[f] = groups[f] || []).push(p); });
  Object.keys(groups).forEach(function(f){
    groups[f].sort(function(a,b){ return (isSold(a) ? 1 : 0) - (isSold(b) ? 1 : 0) || price(b) - price(a); });
  });
  return list.map(function(p){ var f = fruitFamily(p); return f >= 0 ? groups[f].shift() : p; });
}
/* 맨 앞에 크게 놓을 딸기: 가게에서 찍은 사진이 있고 지금 살 수 있는 것만 (예시 사진은 크게 쓰지 않는다) */
function leadStrawberry(list){
  return list.filter(function(p){
    return isStrawberryProduct(p) && !isSold(p) && IMG[p.img] && p.img !== "strawberry" && String(IMG[p.img]).indexOf("examples") < 0;
  })[0] || null;
}
function renderMenu(){
  var box = $("#menuList"), corners = cornersOn() ? cornerList() : null, h = "", n = 0;
  if (corners && corners.length){
    var kept = box.querySelector('[data-corner-sec="deal"] .cn-items'), left = kept ? kept.scrollLeft : 0;
    corners.forEach(function(c){
      var lead = c.key === "strawberry" && !danguNightDeals() ? leadStrawberry(c.items) : null;
      var rest = c.items.filter(function(p){ return p !== lead; });
      var more = c.key === "deal" || cornerOpen[c.key] || rest.length <= CORNER_SHOW + 2 ? 0 : rest.length - CORNER_SHOW;
      if (more) rest = rest.slice(0, CORNER_SHOW);
      h += '<section class="corner' + (c.rows ? ' rows' : '') + '" data-corner-sec="' + c.key + '"><h3 class="cn-h">' + c.label + '</h3>'
        + (lead ? crateHtml(lead, true) : '')
        + (rest.length ? '<div class="cn-items">' + rest.map(function(p){ return crateHtml(p); }).join("") + '</div>' : '')
        + (more ? '<button type="button" class="cn-more" data-more="' + c.key + '">' + c.label + ' ' + more + '개 더 보기</button>' : '') + '</section>';
      n += c.items.length;
    });
    box.className = "corners";
    box.innerHTML = h;
    var deal = box.querySelector('[data-corner-sec="deal"] .cn-items');
    if (deal) deal.scrollLeft = left;
  } else {
    var list = dangu1218Sort(PRODUCTS.filter(matches));
    if (!PurchaseWait.waiting() && !danguNightDeals()) list = pricierFirst(list);
    n = list.length;
    box.className = "";
    box.innerHTML = list.map(function(p){ return crateHtml(p); }).join("");
  }
  renderCats(); markCorner();
  $("#empty").hidden = n > 0;
  $("#viewShop .mhead").hidden = box.className === "corners";
  var cat = null;
  for (var k=0;k<CATS.length;k++) if (CATS[k].key === state.filter) cat = CATS[k];
  $("#menuTitle").textContent = state.q ? "‘" + state.q + "’ 검색 결과" : (cat ? cat.title : "오늘 입고 상품");
  $("#menuCount").textContent = n + "개 상품";
}

/* ── 오늘의 행사 (메뉴 목록 위 가로 카드) ─────────
   행사(cats:deal) 품목을 사진·가격이 크게 보이는 카드로 먼저 보여 준다.
   검색 중이거나 다른 카테고리를 골랐을 때는 메뉴 목록에 집중하도록 숨긴다. */
function dealProducts(){
  var sunday = sundayPickupSaleOn();
  var list = PRODUCTS.filter(function(p){
    var cl = clearanceOf(p.id);
    return !isSold(p) && (nightDeal1217(p) || p.cats.indexOf("deal") > -1 || (cl && cl.deal)
      || (sunday && SUNDAY_SALE_IDS.indexOf(p.id) !== -1));
  });
  if (danguNightDeals()) return dangu1218Sort(list);
  if (sunday) return list.sort(function(a,b){
    var ai = SUNDAY_SALE_IDS.indexOf(a.id), bi = SUNDAY_SALE_IDS.indexOf(b.id);
    return Number(ai < 0) - Number(bi < 0) || (ai < 0 ? 0 : ai - bi);
  });
  /* 시간 정해 둔 픽업 특가를 맨 앞으로 */
  var ts = list.filter(function(p){ var c = clearanceOf(p.id); return nightDeal1217(p) || (c && c.deal); });
  return ts.concat(list.filter(function(p){ return ts.indexOf(p) < 0; }));
}
function dealCardHtml(p){
  var q = qtyOf(p.id);
  var price = p.opts
    ? money(fromPrice(p)) + '원<span class="from">부터</span>'
    : money(priceOf(p, 0)) + '원';
  var dcl = clearanceOf(p.id);
  var flag = (dcl && dcl.flag) ? dcl.flag : ((p.badges && p.badges[0]) ? p.badges[0][0] : "행사");
  if (nightDeal1217(p)) flag = "밤 12시까지";
  if (dcl && dcl.was && !p.opts) price = '<s class="was">' + money(dcl.was) + '원</s>' + price;
  if (sundayPickupSaleOn() && SUNDAY_SALE_IDS.indexOf(p.id) !== -1) flag = "특가";
  var lastDay = p.endsOnDate && p.endsOnDate === todayStr();
  return '<article class="dcard" data-id="' + p.id + '">'
    + '<div class="dimg">' + thumb(p)
    +   '<span class="dflag">' + esc(flag) + '</span>'
    +   (lastDay ? '<span class="dlast">오늘까지</span>' : '')
    +   (q ? '<span class="dcnt">' + q + '</span>' : '') + '</div>'
    + '<div class="dt"><h3>' + esc(p.name) + '</h3>'
    +   '<p>' + esc((p.origin ? p.origin + " · " : "") + p.unit) + '</p>'
    +   (isStrawberryProduct(p) ? '<p>' + esc(STRAWBERRY_TIP) + '</p>' : '')
    +   (businessCheckout() && priceOf(p,0) < regularPriceOf(p,0) ? '<p class="business-price">사업자 가격 적용</p>' : '') + memberTagHtml(p)
    +   (dcl && dcl.pickupOnly ? '<p>🏪 픽업 전용</p>' : '')
    +   '<div class="dprice">' + price + (dcl && dcl.pickupOnly ? stockBadgeHtml(p) : '') + '</div>' + pickupTagHtml(p) + '</div>'
    + '<div class="dact">' + rowAction(p) + '</div>'
    + '</article>';
}
/* 밤 9시~자정 행사 — 화면 맨 위에 한 줄씩 모아 옆으로 밀지 않아도 다 보이게 한다 (2026-12-25 사장님) */
function nightEventProducts(){
  var deals = danguNightDeals();
  if (!deals || !(typeof DANGU1225_DEALS !== "undefined" && deals === DANGU1225_DEALS
      || typeof DANGU1227_DEALS !== "undefined" && deals === DANGU1227_DEALS
      || typeof DANGU1228_DEALS !== "undefined" && deals === DANGU1228_DEALS
      || typeof DANGU1229_DEALS !== "undefined" && deals === DANGU1229_DEALS
      || typeof DANGU1230_DEALS !== "undefined" && deals === DANGU1230_DEALS
      || typeof DANGU1231_DEALS !== "undefined" && deals === DANGU1231_DEALS)) return [];
  return dealProducts().filter(function(p){ return deals[p.id]; });
}
var NIGHT_HERO = "strawberry-schi-3-1223";   /* 매장에서 찍은 실제 사진이 있는 상품을 크게 */
function nightPhoto(p){
  if (IMG[p.img]) return thumb(p);
  if (p.id === "cheonhyehyang-3kg-10-1209") return '<span aria-hidden="true" style="display:grid;place-items:center;height:100%;background:#fff5dc;font-size:3rem">🍊</span>';
  if (/곶감|반건시/.test(p.name)) return '<span aria-hidden="true" style="display:grid;place-items:center;height:100%;background:#fff5dc;color:#8a4b12;font-weight:700">' + (/반건시/.test(p.name) ? "반건시" : "곶감") + '</span>';
  var key = isStrawberryProduct(p) ? "strawberry" : /감귤|귤/.test(p.name) ? "tangerine" : "";
  return key ? '<img src="' + IMG[key] + '" alt="" loading="lazy" decoding="async">' : "";
}
function nightPriceHtml(p){
  var cl = clearanceOf(p.id), now = priceOf(p, 0), was = cl && cl.was > now ? cl.was : 0;
  return (was ? '<s>' + money(was) + '원</s>' : '')
    + '<div class="npr">' + (was ? '<em>' + Math.floor((was - now) * 100 / was) + '%</em>' : '') + '<b>' + money(now) + '원</b></div>';
}
function nightIsCitrus(p){ return /귤/.test(p.name); }
function nightRowHtml(p, kind){
  var recommend = (p.badges || []).some(function(b){return b[0] === "강력추천";}) ? " [강력추천]" : "";
  var pack3 = p.id === "blueberry-chile-14-3pack-1225" ? '<span class="n1">1팩에 ' + money(Math.round(priceOf(p, 0) / 3)) + '원꼴</span>' : "";
  return '<article class="dcard nrow ' + kind + '" data-id="' + p.id + '">' + (kind === "nline" ? "" : '<div class="ni">' + nightPhoto(p) + '</div>')
    + '<div class="nt"><h3>' + esc(p.name) + recommend + '</h3><p>' + esc(kind === "nline" ? p.unit.replace("5kg · ", "") + "사이즈 · " + p.origin : (p.origin ? p.origin + " · " : "") + p.unit) + '</p>'
    + (kind === "nline" ? stockBadgeHtml(p) : "") + '</div><div class="np">' + pack3 + nightPriceHtml(p) + (kind === "nline" ? "" : stockBadgeHtml(p)) + '</div><div class="na">' + rowAction(p) + '</div></article>';
}
function renderNight(){
  var sec = $("#nightSec");
  if (!sec) return;
  var list = PurchaseWait.waiting() || state.q.trim() || state.filter !== "all" ? [] : nightEventProducts();
  var deals = danguNightDeals();
  var examplePhotos = typeof DANGU1228_DEALS !== "undefined" && deals === DANGU1228_DEALS
    || typeof DANGU1229_DEALS !== "undefined" && deals === DANGU1229_DEALS
    || typeof DANGU1230_DEALS !== "undefined" && deals === DANGU1230_DEALS
    || typeof DANGU1231_DEALS !== "undefined" && deals === DANGU1231_DEALS;
  var tonight = examplePhotos || typeof DANGU1227_DEALS !== "undefined" && deals === DANGU1227_DEALS;
  var hero = list.filter(function(p){ return p.id === (typeof DANGU1231_DEALS !== "undefined" && deals === DANGU1231_DEALS ? "strawberry-schi-23-1231" : tonight ? "strawberry-schi-45-1223" : NIGHT_HERO); });
  var citrus = list.filter(nightIsCitrus);
  var rest = list.filter(function(p){ return hero.indexOf(p) < 0 && citrus.indexOf(p) < 0; });
  function rows(items, kind){ return items.map(function(p){ return nightRowHtml(p, kind); }).join(""); }
  sec.hidden = !list.length;
  sec.innerHTML = list.length ? '<div class="nh"><h2>오늘 밤 싸게 드려요</h2><p>9시부터 12시까지</p><span id="nightTimer">' + dealTimerText() + '</span></div>'
    + rows(hero, "nhero")
    + (citrus.length ? '<div class="ncit"><img src="' + IMG.tangerine + '" alt="" decoding="async"><div><h3>귤 5kg 박스</h3>' + (citrus.length > 1 ? '<p>크기별로 골라 담으세요</p>' : '') + '</div></div>' + rows(citrus, "nline") : "")
    + (rest.length ? '<div class="ngrid">' + rows(rest, "ncard") + '</div>' : "")
    + '<p class="nn">' + (examplePhotos ? "사진은 상품 예시예요" : tonight ? "딸기와 감귤 사진은 상품 예시예요" : "귤, 충주 딸기, 블루베리 사진은 상품 예시예요") + '</p>' : "";
}
function renderDeals(){
  renderNight();
  var sec = $("#dealSec");
  if (!sec) return;
  /* 행사 상품은 아래 상자 진열 맨 앞에 나온다. 가로 칸은 시간 특가와 일요일 픽업 특가 때만 쓴다 */
  if (PurchaseWait.waiting() || !(timesaleOn() || sundayPickupSaleOn())){ sec.hidden=true; sec.innerHTML=""; return; }
  if (state.q.trim() || state.filter !== "all"){ sec.hidden = true; sec.innerHTML = ""; return; }
  var night = nightEventProducts();
  var list = dealProducts().filter(function(p){ return !isSold(p) && night.indexOf(p) < 0; });
  if (pickup1227Active()) list = list.filter(function(p){
    var c = clearanceOf(p.id);
    return c && c.pickupOnly && c.to === PICKUP1227_TO;
  });
  if (!list.length){ sec.hidden = true; sec.innerHTML = ""; return; }
  var endsToday = timesaleOn() || list.some(function(p){ return p.endsOnDate && p.endsOnDate === todayStr(); });
  var sunday = sundayPickupSaleOn();
  var h = '<div class="dh"><h2>' + (sunday ? '🔥 일요일 픽업 특가' : '🔥 오늘의 행사') + '</h2><span>' + (sunday ? '12/6(일) 10:00~20:00 매장 픽업 · 일요일 배달 없음' : list.length + '개 · 오늘만 이 가격') + '</span>' 
        + (endsToday ? '<em class="dtimer" id="dealTimer">' + dealTimerText() + '</em>' : '')
        + '</div>'
        + (timesaleOn() ? '<p class="tsnote">⏰ ' + esc(pickup1227Active() ? "12/27(일) 20시까지 · 매장 픽업 10~20시" : TIMESALE_NOTE) + '</p>' : '')
        + '<div class="dlist" id="dealList">';
  for (var i=0;i<list.length;i++) h += dealCardHtml(list[i]);
  /* 담기·수량을 누를 때마다 다시 그려도 옆으로 넘겨 보던 위치가 처음으로 튀지 않게 */
  var old = $("#dealList"), x = old ? old.scrollLeft : 0;
  sec.innerHTML = h + '</div>';
  sec.hidden = false;
  if (x) $("#dealList").scrollLeft = x;
}
/* 하루 특가(endsOnDate 가 오늘) 마감까지 남은 시간 — 한국 시간 자정 기준 */
function dealTimerText(){
  var left = 86400000 - ((Date.now() + 9 * 3600000) % 86400000);
  /* 픽업 타임세일 중이면 오후 4시까지 남은 시간 */
  if (timesaleOn()){
    var endMs = Date.parse((pickup1227Active() ? PICKUP1227_TO : TIMESALE_TO).replace(" ", "T") + ":00+09:00");
    if (endMs > Date.now()) left = endMs - Date.now();
  }
  var hh = Math.floor(left / 3600000), mm = Math.floor(left % 3600000 / 60000);
  return "⏰ 마감까지 " + (hh ? hh + "시간 " : "") + mm + "분";
}

/* ────────────────────────────────────────────────
   8. 담기 · 수량
   ──────────────────────────────────────────────── */
function add(pid, oi, qty){
  if (PurchaseWait.addDraft(pid, oi, qty)) return;
  var p = byId(pid);
  if (!p) return;
  oi = oi || 0;
  qty = qty || 1;
  if (!orderableOption(p, oi) || isSold(p)){ toast("지금은 담을 수 없는 상품이에요"); return; }
  var stockIssue = stockLimitIssue(p, qty);
  if (stockIssue){
    toast(stockIssue);
    return;
  }
  var qtyIssue = maxQtyIssue(p, qty);
  if (qtyIssue){
    toast(qtyIssue);
    return;
  }
  var found = null;
  for (var i=0;i<state.cart.length;i++){
    if (state.cart[i].pid === pid && state.cart[i].oi === oi){ found = state.cart[i]; break; }
  }
  if (found) found.qty += qty;
  else state.cart.push({pid: pid, oi: oi, qty: qty});
  save();
  renderAll();
  var nm = p.name + (p.opts ? " · " + p.opts[oi].label : "");
  toast(isPickupOnly(p, oi) && state.mode === "delivery"
    ? nm + (p.regularPickupOnly ? " · 픽업 전용이라 배달이 안 돼요" : clearanceOf(p.id) && clearanceOf(p.id).pickupOnly ? " · 픽업 전용 특가라 배달이 안 돼요 (매장 포장만)" : " · C급이라 배달이 안 돼요 (매장 포장만)")
    : nm + " 담았어요");
}
function setQty(key, delta){
  for (var i=0;i<state.cart.length;i++){
    var l = state.cart[i];
    if (lineKey(l) === key){
      var waiting = PurchaseWait.waiting();
      if (waiting && l.qty + delta > 20) return;
      var stockIssue = !waiting && delta > 0 && stockLimitIssue(byId(l.pid), delta);
      if (stockIssue){
        toast(stockIssue);
        return;
      }
      var qtyIssue = !waiting && delta > 0 && maxQtyIssue(byId(l.pid), delta);
      if (qtyIssue){
        toast(qtyIssue);
        return;
      }
      l.qty += delta;
      if (l.qty <= 0) state.cart.splice(i,1);
      break;
    }
  }
  save();
  renderAll();
}
function removeLine(key){
  state.cart = state.cart.filter(function(l){ return lineKey(l) !== key; });
  save();
  renderAll();
}
function bump(pid, delta){
  var key = pid + "|0";
  var has = false;
  for (var i=0;i<state.cart.length;i++) if (lineKey(state.cart[i]) === key){ has = true; break; }
  if (!has){ if (delta > 0) add(pid, 0, 1); return; }
  setQty(key, delta);
}

/* ────────────────────────────────────────────────
   9. 하단 장바구니 바
   ──────────────────────────────────────────────── */
/* 무료배달까지 남은 금액 — 계산은 장바구니와 같은 deliveryRequirements()·remaining() 을 쓴다 */
function barInfo(){
  var n = count(), pickup = state.mode === "pickup", min = zoneInfo().min, won = min / 10000 + "만 원";
  var where = pickup ? "" : state.zone === "city" ? "원주 시내" : zoneInfo().short;
  if (PurchaseWait.waiting()) return { msg: n ? n + "개 담았어요" : "먼저 담아두세요", sub: "가격 확정 전", pct: 0 };
  if (!n) return { msg: won + (pickup ? "부터 포장 주문" : "부터 무료배달"), sub: pickup ? "단구동 매장에서 받아요" : where + " 기준, 계란 제외", pct: 0 };
  var sub = n + "개 " + money(payable()) + "원", gap = remaining(), pct = Math.max(0, Math.min(100, (min - gap) / min * 100));
  if (!pickup && pickupOnlyNames().length) return { msg: "포장만 되는 상품이 있어요", sub: sub, pct: 0 };
  if (appleRequirement().gap) return { msg: "다른 상품 " + money(appleRequirement().gap) + "원 더 필요해요", sub: sub, pct: pct };
  if (!pickup && deliveryRequirements().egg) sub += ", 계란은 빼고 계산";
  else if (!pickup && state.zone !== "city") sub += ", " + where;
  if (gap) return { msg: money(gap) + "원 더 담으면 " + (pickup ? "포장 주문" : "무료배달"), sub: sub, pct: pct };
  return { msg: pickup ? "포장 주문할 수 있어요" : "무료배달 돼요", sub: sub, pct: 100, ok: true };
}
function renderBar(){
  var show = state.view === "shop", bar = $("#cartbar");
  bar.hidden = !show;
  document.body.classList.toggle("hasbar", show);
  if (!show) return;
  var b = barInfo(), n = count();
  bar.disabled = !n;
  bar.classList.toggle("ok", !!b.ok);
  $("#cbFill").style.width = b.pct + "%";
  $("#cbMsg").textContent = b.msg;
  $("#cbAmt").textContent = b.sub;
  $("#cbGo").textContent = b.ok && !orderPaused() && !(state.mode === "delivery" && deliveryPaused()) ? "주문하기" : "장바구니";
}

/* ────────────────────────────────────────────────
   10. 장바구니 화면
   ──────────────────────────────────────────────── */
function modeSegHtml(){
  return '<div class="seg">'
    + '<button data-mode="delivery"' + (state.mode==="delivery" ? ' class="on"' : '') + '>🛵 배달</button>'
    + '<button data-mode="pickup"' + (state.mode==="pickup" ? ' class="on"' : '') + '>🏪 포장</button>'
    + '</div>';
}
function zoneChipsHtml(){
  return '<div class="chips carts">'
    + '<button data-zone="city"' + (state.zone==="city" ? ' class="on"' : '') + '>원주 시내권 <em>3만원 이상</em></button>'
    + '<button data-zone="business"' + (state.zone==="business" ? ' class="on"' : '') + '>기업도시 <em>5만원 이상</em></button>'
    + '<button data-zone="outer"' + (state.zone==="outer" ? ' class="on"' : '') + '>태장·우산동·흥업면 <em>5만원 이상</em></button>'
    + '</div>';
}
function cartRowHtml(l){
  var p = byId(l.pid), o = optOf(p, l.oi), k = lineKey(l), sold = isSold(p);
  return '<div class="crow' + (sold ? ' sold' : '') + '" data-key="' + k + '">'
    + '<div class="th">' + thumb(p) + '</div>'
    + '<div>'
    +   '<div class="nm">' + esc(p.name) + ' <span class="unit">' + esc(p.unit) + '</span>'
    +     (sold ? ' <span class="stockb">품절</span>' : '') + '</div>'
    +   (o ? '<div class="op">' + esc(o.label) + '</div>' : '')
    +   (isEggProduct(p) ? '<div class="op">' + esc(EGG_MIN_NOTE) + '</div>' : '')
    +   (isPickupOnly(p, l.oi) ? '<div class="op">🏪 ' + pickupOnlyWhy(p, l.oi) + '</div>' : '')
    +   (maxQtyOf(p) ? '<div class="op">1주문 최대 ' + maxQtyOf(p) + unitWord(p) + '까지</div>' : '')
    +   '<div class="pr"><b>' + (PurchaseWait.waiting() ? '가격 확정 전' : money(linePrice(l) * l.qty) + '원') + '</b>'
    +     '<button class="del" data-rm="' + k + '">삭제</button>'
    +     '<span class="stp">'
    +       '<button data-dec="' + k + '" aria-label="수량 줄이기">−</button>'
    +       '<b>' + l.qty + '</b>'
    +       '<button data-inc="' + k + '" aria-label="수량 늘리기">+</button>'
    +     '</span>'
    +   '</div>'
    + '</div></div>';
}
function orderableOption(p, oi){
  return productAvailable(p) && (p.opts ? !!p.opts[oi] && productAvailable(p.opts[oi]) : oi === 0);
}
function stockLimitIssue(p, extra){
  var stock = stockOf(p);
  if (stock === null || qtyOf(p.id) + extra <= stock) return "";
  var unit = unitWord(p);
  return p.name + "은 " + stock + unit + " 남았어요 · 수량을 줄여 주세요";
}
/* 1주문당 수량 제한 (사과 10kg 특가 = 3박스) */
function maxQtyOf(p){
  var cl = p && clearanceOf(p.id);
  if (cl && typeof cl.maxQty === "number" && cl.maxQty > 0) return cl.maxQty;
  return (p && typeof p.maxQty === "number" && p.maxQty > 0) ? p.maxQty : null;
}
function maxQtyIssue(p, extra){
  var max = maxQtyOf(p);
  if (!max || qtyOf(p.id) + extra <= max) return "";
  return p.name + "는 1주문당 최대 " + max + unitWord(p) + "까지 가능해요";
}
function cartStockIssue(){
  for (var i=0;i<state.cart.length;i++){
    var line = state.cart[i], p = byId(line.pid);
    if (!orderableOption(p, line.oi) || isSold(p)) return p.name + " 판매 종료 또는 품절 · 장바구니에서 빼 주세요";
    var issue = stockLimitIssue(p, 0) || maxQtyIssue(p, 0);
    if (issue) return issue;
  }
  return "";
}
/* ── 사진 접수 (v5) ── */
var CLAIM_REASONS = ["상해서 왔어요", "눌리거나 터졌어요", "덜 익었어요", "너무 익었어요", "크기가 달라요", "수량이 달라요"];
var claim = null;

var CLAIM_RECEIPTS = "hoonie_claim_receipts_v2";
var CLAIM_PENDING = "hoonie_claim_pending_v2";
var claimStatusBusy=false, claimStatusPollAt=0, pendingClaimMemory=null, savedClaimsMemory=[];
function loadClaims(){
  // Old browser copies included personal details/photos and were not server-confirmed.
  try { localStorage.removeItem(CLAIM_KEY); } catch(ignore){}
  var records=savedClaimsMemory;
  try { var parsed=JSON.parse(localStorage.getItem(CLAIM_RECEIPTS)||"[]"); if(Array.isArray(parsed) && parsed.length) records=records.concat(parsed.filter(function(t){return t && !records.some(function(r){return r.id===t.id;});})); } catch(ignore){}
  return records.filter(function(t){return ClaimFlow.isTicket(t) && Date.now()-t.at < 30*86400000;});
}
function pendingClaimValue(){
  try {
    var t=JSON.parse(sessionStorage.getItem(CLAIM_PENDING)||"null");
    if(ClaimFlow.isTicket(t) && Date.now()-t.at<24*3600000) return t;
  } catch(ignore){}
  return pendingClaimMemory && Date.now()-pendingClaimMemory.at<24*3600000 ? pendingClaimMemory : null;
}
function storePendingClaim(t){
  pendingClaimMemory=t;
  try { if(t) sessionStorage.setItem(CLAIM_PENDING,JSON.stringify(t)); else sessionStorage.removeItem(CLAIM_PENDING); } catch(ignore){}
}
function rememberClaim(t,r){
  var record={id:t.id,proof:t.proof,at:Date.parse(r.saved_at),status:r.status};
  var list=[record].concat(loadClaims().filter(function(x){return x.id!==t.id;})).slice(0,12);
  savedClaimsMemory=list;
  try { localStorage.setItem(CLAIM_RECEIPTS,JSON.stringify(list)); } catch(ignore){}
  return record;
}
function claimStatusLabel(c){
  if (!c) return "";
  if (c.status === "done") return "보상 완료";
  if (c.status === "rejected") return "확인 완료";
  return "사장님 확인 중";
}
function claimBadgeLine(){
  var list = loadClaims();
  if (!list.length) return "";
  return "접수한 사진 " + list.length + "건 · " + claimStatusLabel(list[0]);
}
function gbadgeHtml(){
  var line = claimBadgeLine();
  return '<div class="gbadge" data-claim="1">'
    + '<span class="gi">🛡</span>'
    + '<div class="gb-t"><b>상품에 문제가 있나요? · 사진 접수</b>'
    + '<small>먼저 상품 사진을 보내 주세요. 계좌는 사진이나 설명에 넣지 마세요.</small>'
    + (line ? '<span class="gb-cl">📷 ' + esc(line) + '</span>' : '')
    + '</div>'
    + '<button class="gbtn" data-claim="1">📷 사진 접수</button></div>';
}
function renderClaimBadge(){
  var el = $("#menuClaim");
  if (el) el.innerHTML = gbadgeHtml();
}
/* 과일 등급 안내 — 네 단계를 한눈에 */
function renderGradeGuide(){
  var el = $("#gradeGuide");
  if (!el) return;
  var h = '<div class="gguide"><div class="gg-h"><b>🍓 과일 등급 안내</b><span>4단계로 골라 드세요</span></div><ul>';
  for (var i=0;i<GRADE_ORDER.length;i++){
    var g = GRADES[GRADE_ORDER[i]];
    h += '<li><span class="gchip ' + g.cls + '">' + g.name + ' · ' + g.tag + '</span>'
      + '<span class="gd">' + g.why + '</span></li>';
  }
  h += '</ul><p class="gg-note">등급은 크기·모양 기준이에요. 어느 등급이든 맛은 사장님이 확인하고 보내 드리고, 이상이 있으면 사진 접수나 매장 전화로 알려 주세요.</p></div>';
  el.innerHTML = h;
}
/* 무료배달까지 남은 금액을 채울 채소 추천 */
function fillCardHtml(){
  var gap = remaining(), h = '';
  h += '<div class="fillcard" id="fillCard"><b>1,500원~3,000원 채소 하나 더 담고 무료배달 받기</b>'
    +  '<p>무료배달까지 ' + money(gap) + '원 남았어요 · 아래에서 바로 담아 보세요</p><div class="filllist">';
  for (var i=0;i<FILL_IDS.length;i++){
    var p = byId(FILL_IDS[i]);
    if (!p) continue;
    var sold = isSold(p), inCart = qtyOf(p.id) > 0;
    h += '<div class="fitem"><div class="fi">' + thumb(p) + '</div>'
      +  '<div class="fn"><b>' + esc(p.name) + '</b><small>' + esc(p.unit) + ' · ' + money(priceOf(p, 0)) + '원'
      +  (sold ? ' · 품절' : (inCart ? ' · ' + qtyOf(p.id) + '개 담김' : '')) + '</small></div>'
      +  (sold ? '<button class="sold" disabled>품절</button>'
              : '<button data-fillbtn="' + p.id + '">+ 담기</button>') + '</div>';
  }
  return h + '</div></div>';
}
/* 최근 주문자 · 배송지 */
function maskAddr(a){ if (!a) return ""; return a.length > 24 ? a.slice(0, 24) + "…" : a; }
function recentCardHtml(){
  var r = state.recent;
  if (!r) return '';
  var line = esc(r.name) + ' · ' + esc(r.phone) + (r.addr ? ' · ' + esc(maskAddr(r.addr)) : '');
  return '<div class="recentcard" id="recentCard"><span style="font-size:18px;line-height:1">📍</span>'
    + '<div class="rt"><b>최근 배송지 불러오기</b><small>' + line + '</small></div>'
    + '<button id="loadRecent">불러오기</button></div>';
}
/* 원터치 요청사항 칩 */

function sumRowsHtml(){
  var sub = subtotal();
  var h = '<div class="srow"><span>상품 금액</span><b>' + money(sub) + '원</b></div>';
  if (state.mode === "delivery") h += '<div class="srow"><span>배달비</span><b>' + (meetMin() ? "0원 (무료배달)" : "무료배달 조건 미달") + '</b></div>';
  h += '<div class="srow total"><span>결제 금액</span><span class="v">' + money(payable()) + '원</span></div>';
  return h;
}
function renderCart(){
  if (state.view !== "cart") return;
  var body = $("#cartBody"), btn = $("#toCheckout");
  if (PurchaseWait.waiting()){
    body.innerHTML = PurchaseWait.cartHtml();
    btn.disabled = !state.cart.length;
    btn.textContent = "구매 대기 신청";
    return;
  }
  if (!state.cart.length){
    body.innerHTML = modeSegHtml()
      + '<div class="cartempty"><span class="em">🧺</span><b>장바구니가 비어 있어요</b>오늘 특가부터 담아 보세요.</div>'
      + (lastOrder() ? '<button class="reorder cart" id="reorderCart">🔁 지난번 시킨 거 그대로 담기</button>' : '')
      + gbadgeHtml();
    btn.disabled = true;
    btn.textContent = "0원 주문하기";
    return;
  }
  var h = modeSegHtml();
  h += '<p class="seghint">' + (state.mode === "pickup"
      ? "🏪 단구로 398 상가동 101호에서 받아 가세요 · 온라인 포장 20,000원부터<br>🕒 포장 가능 " + pickupHoursNow()
      : (zoneInfo().icon + " " + zoneInfo().short + " · " + money(zoneInfo().min) + "원 이상 무료배달 · 계란 금액 제외")) + '</p>';
  if (state.mode === "delivery"){
    h += zoneChipsHtml();
    if (deliveryPaused()) h += deliveryPauseBannerHtml(false);
    else if (businessDelivery()) h += businessNotice();
    else if (deliveryClosed()) h += deliveryClosedNote(false);
  }
  h += appleDealNoticeHtml();
  h += pickupOnlyCardHtml();
  h += pickupSavingCardHtml();
  h += slotBoxHtml();
  h += '<div class="cartlist">' + strawberryCartNoticeHtml();
  for (var i=0;i<state.cart.length;i++) h += cartRowHtml(state.cart[i]);
  h += '</div>';
  h += '<button class="morebtn" id="moreBtn">+ 더 담으러 가기</button>';
  if (!meetMin()){
    h += minOrderHtml();
    if (state.mode === "delivery" && !pickupOnlyNames().length && !deliveryRequirements().notes.length && !appleRequirement().has) h += fillCardHtml();
  }
  h += memberSaveHtml();
  h += '<div class="sumcard">' + sumRowsHtml() + '</div>';
  h += gbadgeHtml();
  if (lastOrder()) h += '<button class="reorder cart" id="reorderCart">🔁 지난번 시킨 거 그대로 담기</button>';
  body.innerHTML = h;

  var reason = blockReason();
  if (reason){
    btn.disabled = true;
    btn.textContent = reason;
  } else {
    btn.disabled = false;
    btn.textContent = money(payable()) + "원 주문하기";
  }
}

/* ────────────────────────────────────────────────
   11. 옵션 바텀시트
   ──────────────────────────────────────────────── */
function openOpt(pid){
  var p = byId(pid);
  if (!p || !p.opts) return;
  state.opt = {pid: pid, oi: 0, qty: 1};
  openSheet();
  renderOpt();
}
function renderOpt(){
  var o = state.opt; if (!o) return;
  var p = byId(o.pid), waiting = PurchaseWait.waiting();
  $("#optTitle").textContent = p.name;
  var h = '<div class="optprod"><div class="th">' + thumb(p) + '</div>'
    + '<div><p class="og">' + esc(p.origin || "") + '</p><h4>' + esc(p.name) + '</h4>'
    + '<p>' + esc(p.desc || "") + ' · ' + esc(p.unit) + '</p></div></div>';
  h += '<div class="opts">';
  for (var i=0;i<p.opts.length;i++){
    var op = p.opts[i];
    if (!productAvailable(op)) continue;
    h += '<button class="obtn' + (i===o.oi ? ' on' : '') + '" data-oi="' + i + '" role="radio" aria-checked="' + (i===o.oi) + '">'
      + '<span class="rad"></span>'
      + '<span class="ol">' + esc(op.label) + gradeChipHtml(p, i, true) + (op.sub ? '<span class="os">' + esc(op.sub) + '</span>' : '') + '</span>'
      + '<span class="op">' + (waiting ? '가격 확정 전' : money(priceOf(p, i)) + '원') + '</span></button>';
  }
  h += '</div>';
  h += '<div class="qrow"><span class="ql">수량</span><span class="qu">' + (waiting ? '가격 확정 전' : money(priceOf(p, o.oi)) + '원 / 개') + '</span>'
    + '<span class="qstp"><button id="optMinus" aria-label="수량 줄이기">−</button><b id="optQty">' + o.qty + '</b>'
    + '<button id="optPlus" aria-label="수량 늘리기">+</button></span></div>';
  if (p.warn) h += '<div class="warn">' + esc(p.warn) + '</div>';
  $("#optBody").innerHTML = h;
  $("#optAdd").textContent = waiting ? "희망 상품 담기" : money(priceOf(p, o.oi) * o.qty) + "원 담기";
  $("#optAdd").disabled = false;
}
function openSheet(){
  var t = $("#toast"); if (t) t.classList.remove("on");
  var el = $("#sheetOpt");
  el.classList.add("open");
  el.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}
function closeSheet(){
  var el = $("#sheetOpt");
  el.classList.remove("open");
  el.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
}

/* ── 사진 접수 모달 ── */
function myOrderItems(){
  var o = lastOrder(), out = [];
  if (o && o.items){
    for (var i=0;i<o.items.length;i++){
      var it = o.items[i];
      out.push({pid: it.pid, orderNo: o.no,
        label: it.name + (it.opt ? " · " + it.opt : (it.unit ? " · " + it.unit : ""))});
    }
  }
  return out;
}
function openClaim(pid){
  if(claim && claim.busy) return;
  closeSheet();
  var items = myOrderItems();
  var pending = pendingClaimValue();
  claim = {
    stage: pending ? "recover" : "form", ticket: pending, items: items,
    pid: (pid && byId(pid)) ? pid : (items.length ? items[0].pid : ""),
    orderNo: "", reason: "", memo: "", photos: [],
    name: (state.recent && state.recent.name) || state.form.name || "",
    phone: (state.recent && state.recent.phone) || state.form.phone || ""
  };
  for (var i=0;i<items.length;i++) if (items[i].pid === claim.pid){ claim.orderNo = items[i].orderNo; break; }
  var fi = $("#claimFile");
  if (fi) fi.value = "";
  var el = $("#sheetClaim");
  el.classList.add("open");
  el.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  renderClaim();
}
function closeClaim(){
  var el = $("#sheetClaim");
  if (!el || (claim && claim.busy)) return;
  el.classList.remove("open");
  el.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  claim = null;
}

/* ── 약관 · 정책 모달 (PG 심사용) ── */
function snsPolicy() {
  var schedule = window.HunineSource && window.HunineSource.notice;
  if (!schedule) return {heading:"", fields:"", purpose:"", retention:""};
  var date = function(v){ return v.slice(0,4)+"년 "+Number(v.slice(5,7))+"월 "+Number(v.slice(8))+"일"; };
  return {
    heading:'<p class="polmeta"><b>주문별 유입 경로 안내</b><br>' + date(schedule.announced) + ' 공지 · '
      + date(schedule.effective) + ' 오전 0시부터 시행(한국 시간)<br>어디에서 소매몰을 보고 주문하셨는지 확인하기 위해 배달·포장 주문에 유입 경로를 기록합니다. 이 통계에는 채널명과 확인 방식만 추가합니다. 유입 경로를 알 수 없어도 주문하실 수 있습니다.<br>변경 항목은 1~3항의 주문 유입 정보, 통계 목적과 보관 기간입니다.</p>',
    fields:'<li><b>주문 시(자동)</b> ' + date(schedule.effective) + '부터 배달·포장 주문에 유입 채널과 확인 방식을 저장합니다. 홍보 링크 표시를 우선하고, 없으면 이전 사이트를 참고합니다. 통계용으로 이전 주소 전체나 별도 방문자 번호를 저장하지 않습니다. 경로를 확인할 수 없어도 주문할 수 있습니다.</li>',
    purpose:'<li>주문별 유입 경로는 채널별 주문·결제 결과를 집계하는 데 사용합니다.</li>',
    retention:'<li>같은 탭에서 유입 경로를 확인한 시점부터 최대 3시간 사용합니다. 이전 사이트만 확인된 뒤 처음 홍보 링크가 확인되면 그 링크를 기준으로 3시간 동안 사용합니다. 주문에 저장한 경로는 주문 기록과 함께 삭제합니다.</li>'
  };
}
var snsTerms = snsPolicy();
var POLICIES = {
  terms: {
    title: "이용약관",
    body: '<p class="polmeta">시행일 2026년 11월 22일 · 훈이네과일야채 단구점</p>'
      + '<h4>제1조 (목적)</h4><p>이 약관은 훈이네과일야채 단구점(이하 “가게”)이 운영하는 소매 주문 화면(이하 “사이트”)에서 과일·채소·계란 등 신선식품을 주문하고 받는 데 필요한 조건과 절차를 정합니다.</p>'
      + '<h4>제2조 (상품과 가격)</h4><ul><li>표시 가격은 원화이며 부가세를 포함합니다.</li><li>신선식품은 입고 시세에 따라 가격이 바뀔 수 있고, 주문한 시점의 가격이 적용됩니다.</li><li>품절·입고 중단된 상품은 주문이 취소될 수 있으며, 이때는 고객센터로 먼저 연락드리고 결제 금액을 환불해 드립니다.</li></ul>'
      + '<h4>제3조 (주문과 계약 성립)</h4><ul><li>주문서를 보내면 가게가 내용을 확인한 뒤 접수하며, 그때 계약이 성립합니다.</li><li>배달 주문은 낮 12시까지 접수된 건을 당일 또는 익일 배달합니다. 태장·우산동·흥업면은 전날 주문 시 다음날 순차 배달합니다. 기업도시는 오전 7시 전에 주문하면 당일 오후, 오전 7시부터는 다음 배달 가능일 오후에 한 번 배달합니다.</li><li>주문 내용과 다르거나 연락이 닿지 않으면 가게가 주문을 취소할 수 있습니다.</li></ul>'
      + '<h4>제4조 (결제)</h4><ul><li>무통장입금(계좌입금)은 입금이 확인된 뒤 상품 준비와 배달이 시작됩니다.</li><li>카드·간편결제는 결제대행사(PG)인 <b>토스페이먼츠 결제창</b>으로 결제합니다. 가게는 카드번호 등 결제 정보를 저장하지 않으며, 결제 처리는 토스페이먼츠가 맡습니다.</li></ul>'
      + '<h4>제5조 (배달과 수령)</h4><p>배달 권역·최소주문 금액·매장 픽업 시간은 <b>배송 및 교환·환불 정책</b>에 따릅니다. 주문서에 적어 주신 연락처로 배달 전에 연락드릴 수 있습니다.</p>'
      + '<h4>제6조 (취소·교환·환불)</h4><p>주문 취소, 교환, 환불은 <b>배송 및 교환·환불 정책</b>에서 정한 기준과 절차에 따릅니다.</p>'
      + '<h4>제7조 (신선식품의 특성)</h4><ul><li>과일·채소는 자연 상태 그대로라 크기·색·당도에 차이가 있을 수 있습니다.</li><li>상품에 표시된 등급(A급·품질보증 / 가정용·실속 가정용 / B급·알뜰 못난이 / C급·당일소진 초특가)은 그 차이를 미리 알려 드리기 위한 기준입니다.</li></ul>'
      + '<h4>제8조 (이용자의 의무)</h4><p>주문자는 받는 사람의 이름·연락처·주소를 정확히 적어 주시고, 받으실 수 있는 시간을 골라 주세요. 잘못된 정보로 배달이 되지 않아 생긴 문제는 가게가 책임지지 않습니다.</p>'
      + '<h4>제9조 (가게의 책임)</h4><p>천재지변, 도로·기상 상황, 주문 폭주 등 가게가 통제하기 어려운 사유로 배달이 늦어지거나 어려울 때는 먼저 연락드리고 일정을 다시 잡거나 결제 금액을 환불해 드립니다.</p>'
      + '<h4>제10조 (개인정보)</h4><p>주문 과정에서 받은 개인정보는 <b>개인정보처리방침</b>에 따라 처리합니다.</p>'
      + '<h4>제11조 (분쟁 해결)</h4><p>이 약관은 대한민국 법률에 따르며, 분쟁이 생기면 가게 소재지(강원특별자치도 원주시)를 관할하는 법원에 제기할 수 있습니다.</p>'
      + '<p class="pv">문의: 고객센터 010-9142-1531 · hhh3350@naver.com</p>'
  },
  privacy: {
    title: "개인정보처리방침",
    body: snsTerms.heading + '<p class="polmeta">시행일 2026년 12월 31일 (2026년 12월 24일 공지 · 바뀐 곳: 1~5항 공동현관 비밀번호·입금자명·현금영수증 번호·사업자 가입 정보·택배 주문·네이버 방문 통계·해외로 보내는 정보) · 이전 시행일 2026년 12월 9일 · 훈이네과일야채 단구점</p>'
      + '<h4>현금영수증 자동 발급 선택 안내 · 2027년 1월 1일</h4><p>2027년 1월 1일부터 새 주문서에서 자동 발급을 직접 신청하시면 아래 일반 적용일 전에도 해당 주문에 한해 토스페이먼츠 주식회사에 아래 업무를 맡깁니다. 신청하지 않아도 주문할 수 있습니다. 기존 주문에는 소급하지 않습니다.</p>'
      + '<h4>개인정보처리방침 변경 안내 · 2027년 1월 1일 공지</h4><p>2027년 1월 9일부터 제5항에 다음 내용을 추가합니다. 무통장입금 주문에서 현금영수증을 신청하시면 발급·조회·취소 업무를 토스페이먼츠 주식회사에 맡깁니다. 발급에 필요한 신청 번호(휴대폰번호 또는 사업자등록번호), 증빙 종류, 발급용 주문번호, 상품명, 거래·면세 금액을 전달합니다. 발급 내역은 국세청에 전송됩니다.</p>'
      + '<p>훈이네과일야채 단구점(이하 “가게”)은 주문·배달과 사진 접수 응대에 꼭 필요한 정보만 받고 아래와 같이 처리합니다.</p>'
      + '<h4>1. 받는 정보</h4><ul><li><b>주문 시(필수)</b> 이름, 휴대폰번호, 배달 주문인 경우 배달 주소, 주문 상품·수량·금액, 받는 방법·시간, 요청사항</li><li><b>주문 시(선택)</b> 배달 주문의 공동현관 비밀번호, 무통장입금의 입금자명(주문자와 다를 때), 현금영수증을 신청할 때 휴대폰번호 또는 사업자번호</li>' + snsTerms.fields + '<li><b>택배 주문 시(필수)</b> 받는 분 이름, 연락처, 우편번호, 주소, 주문 상품·수량·금액. 교환·환불을 요청하실 때는 요청 종류, 사유, 상품 사진 1장</li><li><b>택배 화면 방문 기록(자동)</b> 들어온 경로, 접속 시각, 대기 순서와 주문을 잇는 임의의 번호</li><li><b>사업자 가입 시(선택)</b> 이메일, 비밀번호, 상호, 사업자등록번호</li><li><b>온라인 사진 접수 시</b> 상품 사진(최대 3장), 품목, 사유, 이름·연락처, 주문번호(선택). 확인된 계좌이체 주문의 환불에 필요한 경우에만 별도 입력 화면에서 은행·계좌번호·예금주를 받습니다.</li><li><b>특가 알림 신청 시(선택)</b> 이 기기의 알림 구독 정보(브라우저가 만든 알림 주소·암호 키), 기기 종류(아이폰·안드로이드 등), 접속 IP·브라우저 정보, 광고 수신 동의·해지 일시 — 이름·전화번호는 받지 않습니다</li><li><b>주문 보안 기록(자동)</b> 주문을 시도할 때의 접속 IP, 기기·브라우저 정보, 시각, 접수·차단 결과 — 허위·반복 주문을 막기 위해 씁니다</li><li><b>방문 통계(자동)</b> 네이버 애널리틱스를 통해 본 화면 주소, 들어온 경로, 접속 시각, 접속 IP, 기기·브라우저 정보를 모으며 쿠키와 브라우저 저장소를 쓸 수 있습니다. 브라우저 설정에서 쿠키를 막을 수 있고, 막아도 상품을 볼 수 있습니다.</li><li>위치정보는 받지 않습니다. 로그인 없이 주문할 수 있습니다.</li></ul>'
      + '<h4>2. 쓰는 목적</h4><ul>' + snsTerms.purpose + '<li>주문 접수·준비·배달·픽업 안내</li><li>공동현관 비밀번호는 배달할 때 문을 여는 데, 입금자명은 입금 확인에, 현금영수증 번호는 현금영수증 발급에만 사용합니다.</li><li>택배 주문 정보는 주문 확인, 택배 발송과 배송 조회, 교환·환불 처리에 사용합니다. 택배 화면 방문 기록은 접수 순서 안내와 방문·주문 집계에 사용합니다.</li><li>사업자 가입 정보는 로그인, 사업자 확인과 승인, 사업자 가격 적용에 사용합니다.</li><li>방문 통계는 방문 수와 들어온 경로를 파악해 홈페이지를 고치는 데 사용합니다.</li><li>주문 상태 안내와 문의 응대</li><li>사진 접수 확인과 교환·환불 처리. 환불 계좌는 입금 환불에만 사용합니다.</li><li>거래 기록 보관과 정산 확인(법령이 요구하는 범위)</li><li>허위·반복 주문 차단 등 주문 보안</li><li>특가 알림을 신청한 분께 특가·행사 소식(광고) 보내기 — 아침 8시~밤 9시 사이에만</li></ul><p>주문할 때 받은 정보(이름·전화번호·주소 등)는 광고 발송에 쓰지 않습니다. 특가 알림은 직접 신청한 기기에만 보내고, 언제든 소매몰 위쪽 🔔 버튼에서 끌 수 있습니다.</p>'
      + '<h4>3. 보관과 파기</h4><ul><li>목적을 다한 정보는 지체 없이 파기합니다.</li><li>다만 전자상거래법에 따라 계약·청약철회 기록 5년, 대금결제·공급 기록 5년, 소비자 불만·분쟁 처리 기록 3년은 보관합니다.</li><li>공동현관 비밀번호는 배달 완료나 주문 취소로 처리할 때 주문 기록에서 삭제합니다. 다음 주문을 편하게 하려고 손님 기기에 저장된 이름·연락처·주소·공동현관 비밀번호는 브라우저의 사이트 데이터 삭제로 지울 수 있습니다.</li>' + snsTerms.retention + '<li>입금자명과 현금영수증 번호는 위 대금결제 기록과 함께 보관합니다.</li><li>택배 주문 정보는 위 계약·대금결제·공급 기록으로 5년 보관합니다. 택배 화면 방문 기록은 8일이 지나면 하루 한 번 정리할 때 삭제합니다.</li><li>사업자 가입 정보는 계정을 이용하시는 동안 보관하고, 삭제를 요청하시면 법령상 보관할 거래 기록을 빼고 지웁니다.</li><li>사진 접수 자료는 보상 처리가 끝난 뒤 3개월 안에 삭제합니다.</li><li>별도 입력한 환불 계좌는 처리 완료·반려 시 삭제하고, 미처리 계좌는 입력 후 7일간만 열 수 있습니다.</li><li>주문 보안 기록은 30일 뒤 자동으로 삭제합니다.</li><li>특가 알림 구독 정보는 해지하거나 알림을 받을 수 없게 된 뒤 30일 안에 삭제합니다. 광고 수신 동의·해지 기록(알림 주소는 알아볼 수 없게 바꿔 저장)은 분쟁에 대비해 3년 보관합니다.</li><li>전자 파일은 복구할 수 없게 삭제하고, 종이 문서는 분쇄합니다.</li></ul>'
      + '<h4>4. 다른 사람에게 주는 경우</h4><ul><li>원칙적으로 본인 동의 없이 제3자에게 제공하지 않습니다.</li><li>배달 주문은 배달 담당 기사에게 이름·연락처·주소와 공동현관 비밀번호를 배달에 필요한 만큼만 알려 드립니다.</li><li>법령에 따라 수사기관 등이 적법하게 요청하는 경우에는 제공할 수 있습니다.</li></ul>'
      + '<h4>5. 처리를 맡기는 곳(위탁)</h4><p>택배 배송은 로젠택배에 맡기며, 받는 분 이름·연락처·우편번호·주소와 상품 정보를 배송에 필요한 만큼만 전달합니다.</p><p>주문·재고 기록, 택배 주문 기록, 사업자 가입 정보와 로그인 처리, 주문 보안 기록, 특가 알림 구독 정보 보관과 알림 발송을 싱가포르 회사 Supabase Pte. Ltd.의 클라우드 서버에 위탁합니다. 홈페이지 화면을 보내고 안전하게 연결하는 일은 미국 회사 Cloudflare, Inc.에 맡깁니다. 특가 알림은 손님 기기의 브라우저가 정한 푸시 서비스(Google·Apple 등)를 거쳐 암호화된 채로 전달됩니다.</p><p>방문 통계는 네이버 주식회사(네이버 애널리틱스)에 맡깁니다.</p>'
      + '<h4>5-1. 해외로 보내는 정보</h4><p>주문을 받고 배달하는 계약을 지키는 데 필요한 처리 위탁·보관이라 개인정보 보호법 제28조의8 제1항 제3호에 따라 아래 내용을 알려 드립니다.</p><ul><li><b>Supabase Pte. Ltd.</b> (privacy@supabase.com) — 저장되는 나라: 호주(시드니) · 정보: 위 1항에서 받는 정보 가운데 주문·택배·사진 접수·사업자 가입·특가 알림·주문 보안 기록 · 때와 방법: 주문이나 신청을 하실 때 암호화된 인터넷 통신으로 전송 · 목적: 저장과 처리 · 기간: 위 3항과 같음</li><li><b>Cloudflare, Inc.</b> (dpo@cloudflare.com) — 나라: 미국과 접속하신 곳에서 가까운 여러 나라의 서버 · 정보: 접속 IP, 기기·브라우저 정보 · 때와 방법: 홈페이지에 접속하실 때 인터넷으로 전송 · 목적: 화면 전송과 보안 · 기간: Cloudflare의 개인정보처리방침에서 정한 기간</li><li><b>원하지 않으실 때:</b> 고객센터로 말씀해 주시면 법령상 보관할 기록을 빼고 지워 드립니다. 다만 이 서버 없이는 온라인 주문과 접수를 받을 수 없어, 매장에서 직접 구매해 주셔야 합니다.</li></ul>'
      + '<h4>6. 정보주체의 권리</h4><p>본인 정보의 열람·정정·삭제·처리정지를 언제든 요청하실 수 있습니다. 고객센터로 말씀해 주시면 본인 확인 후 지체 없이 처리합니다.</p>'
      + '<h4>7. 안전하게 관리하는 방법</h4><p>주문 정보는 암호화된 통신(HTTPS)으로 주고받고, 가게 관계자만 확인할 수 있도록 접근을 제한합니다.</p>'
      + '<h4>8. 아이의 정보</h4><p>만 14세 미만 아이의 개인정보는 받지 않습니다.</p>'
      + '<h4>9. 바뀔 때</h4><p>이 방침이 바뀌면 시행 7일 전에 이 화면에서 알려 드립니다.</p>'
      + '<p class="pv">개인정보 보호책임자: 황관훈 (대표)<br>문의: 010-9142-1531 · hhh3350@naver.com</p>'
  },
  member: {
    title: "회원 이용 안내",
    body: '<p class="polmeta">2026년 12월 26일 만듦 · 훈이네과일야채 단구점</p>'
      + '<h4>1. 회원 혜택</h4><ul><li>휴대폰번호를 확인하고 가입하면 회원가가 정해진 상품을 회원가로 살 수 있습니다. 회원가 상품과 가격은 바뀔 수 있고, 주문한 시점의 가격이 적용됩니다.</li><li>가입하지 않아도 일반 가격으로 똑같이 주문할 수 있습니다.</li></ul>'
      + '<h4>2. 받는 개인정보 (필수)</h4><ul><li><b>항목</b> 이름, 휴대폰번호, 가입·접속 일시, 접속 IP, 회원으로 넣은 주문 기록</li><li><b>쓰는 곳</b> 본인 확인과 로그인, 회원가 적용, 지난 주문과 배달 주소 불러오기, 부정 이용 막기</li><li><b>보관 기간</b> 탈퇴할 때까지. 주문 기록은 전자상거래법에 따라 5년, 인증번호 기록은 2일 보관합니다. 동의와 탈퇴 기록은 전화번호를 알아볼 수 없게 바꿔 3년 보관합니다.</li><li>동의하지 않을 수 있으며, 그러면 회원가입만 되지 않습니다.</li></ul>'
      + '<h4>3. 광고성 정보 수신 (선택)</h4><ul><li>동의하신 분께만 행사 상품과 가격을 문자로 보냅니다. 동의하지 않아도 가입과 회원가 이용에 차이가 없습니다.</li><li>‘내 정보’에서 언제든 끌 수 있고, 문자에 적힌 무료 수신거부 번호로도 거부할 수 있습니다.</li><li>특가 알림을 신청한 기기로 로그인하면, 같은 소식을 두 번 보내지 않으려고 알림 신청 여부를 회원 정보와 이어 둡니다.</li></ul>'
      + '<h4>4. 처리를 맡기는 곳</h4><ul><li>문자 발송: 솔라피 (휴대폰번호, 문자 내용)</li><li>회원 정보 보관: Supabase Pte. Ltd. (저장되는 나라 호주). 해외로 보내는 정보의 자세한 내용은 개인정보처리방침에 있습니다.</li></ul>'
      + '<h4>5. 탈퇴</h4><p>‘내 정보’의 회원 탈퇴를 누르면 바로 처리됩니다. 문의 010-9142-1531 · hhh3350@naver.com</p>'
  },
  shipping: {
    title: "배송 및 교환·환불 정책",
    body: '<p class="polmeta">시행일 2026년 12월 24일 (바뀐 곳: 3항 신선식품 취소 안내) · 이전 시행일 2026년 11월 22일 · 훈이네과일야채 단구점</p>'
      + '<h4>1. 매장 픽업(포장)</h4><ul><li>받는 곳: 강원특별자치도 원주시 단구로 398, 상가동 101호</li><li>당일 픽업 주문은 08:00~20:00 접수 · 실제 픽업 가능 시간은 <b>09:00~20:00</b>입니다(일요일은 주문 접수·픽업 모두 <b>10:00~20:00</b>). 오전 9시 이후 준비되면 바로 수령(보통 30분 이내)하거나 오늘 오후 픽업을 선택할 수 있습니다.</li><li>온라인 포장 주문은 20,000원부터 가능합니다. 20,000원 미만은 매장에 직접 방문해 구매하실 수 있습니다.</li></ul>'
      + '<h4>2. 배달</h4><ul><li><b>원주 시내권</b>: 30,000원 이상 무료배달 · 낮 12시 이전 주문은 당일 또는 익일 순차 배달</li><li>낮 12시가 지나 주문하시면 다음날 순차 배달로 접수됩니다.</li><li>매일 <b>오후 6시~9시</b>는 재고 확인 시간이라 배달 주문을 받지 않습니다(오후 9시부터 다시 접수). 오후 8시~9시는 포장 주문도 쉽니다.</li><li><b>일요일은 배달하지 않습니다.</b> 토요일 당일 배달 마감(기업도시 오전 7시, 시내 낮 12시) 이후부터 일요일 오후 9시 전까지는 배달 주문을 받지 않고, <b>일요일 오후 9시부터</b> 월요일 배달 예약 주문을 받습니다. 일요일에도 매장 포장은 가능합니다. 매장 포장은 영업시간 09:00~20:00(일요일 10:00~20:00) 안에서 가능합니다.</li><li><b>태장·우산동·흥업면</b>: 50,000원 이상 무료배달 · 전날 주문 시 다음날 순차 배달</li><li><b>기업도시</b>: 50,000원 이상 무료배달 · 오전 7시 마감 · 오후 한 번 순차 배달</li><li><b>계란</b>은 행사 상품이라 계란 금액은 최소주문 금액에 포함되지 않습니다. 계란을 빼고 다른 상품 금액으로 최소주문 금액을 채워야 배달 주문이 됩니다(포장 주문에는 적용되지 않습니다).</li><li>최소주문 금액에 못 미치면 배달이 되지 않아 주문 버튼이 잠기고, 포장으로 바꾸는 안내가 나옵니다.</li><li>비·눈이나 도로 사정으로 늦어지면 먼저 연락드립니다.</li></ul>'
      + '<h4>3. 신선식품 교환·환불</h4><p>받으신 상품에 부패·변질·파손이 있거나 상품·수량·표시된 규격이 주문 내용과 다르면 알려 주세요. 문제가 생긴 판매 단위와 상태를 확인해 교환 또는 환불 방법을 안내합니다. 일부만 문제이고 나머지는 정상적으로 드실 수 있는 경우에는 고객님과 상의해 해당 부분을 환불할 수 있습니다. 한 팩이나 한 상자 전체를 드시기 어렵다면 해당 판매 단위 전체를 확인합니다.</p><ul><li><b>단순 변심:</b> 과일·채소처럼 시간이 지나면 다시 팔기 어려울 만큼 가치가 떨어지는 신선식품은 받으신 뒤 단순 변심으로 취소·반품하실 수 없습니다(전자상거래법 제17조 제2항 제3호). 그 밖의 상품은 받으신 날부터 7일 안에 취소하실 수 있습니다. 다만 고객님 책임으로 상품이 없어지거나 훼손된 경우, 사용하거나 일부를 드셔서 가치가 크게 떨어진 경우는 제외합니다.</li><li><b>상품이 광고나 주문 내용과 다를 때:</b> 받으신 날부터 3개월 안, 그 사실을 안 날부터 30일 안에 취소하실 수 있습니다.</li></ul>'
      + '<h4>4. 접수와 처리 절차</h4><ul><li>가능한 한 빨리 상품명, 문제가 있는 수량, 주문번호(아는 경우)를 알려 주세요. 사진 접수에는 상품 전체와 문제가 보이는 부분 사진을 권장합니다(최대 3장).</li><li>사진을 첨부하기 어렵거나 기존 접수에 자료를 더 보태려면 매장(033-765-1531)으로 연락해 주세요. 접수번호가 있으면 함께 알려 주세요.</li><li>접수는 환불 승인과 다릅니다. 확인 후 교환 또는 환불 방법을 안내해 드립니다.</li></ul>'
      + '<h4>5. 소비자 권리</h4><p>위 안내는 관련 법령에 따른 청약철회·교환·환불 권리를 제한하지 않습니다.</p>'
      + '<h4>6. 환불 방법과 기한</h4><ul><li>신용·체크카드: 카드사 취소로 처리되며 보통 3~5영업일 걸립니다.</li><li>네이버페이·카카오페이: 해당 서비스의 취소 절차를 따릅니다.</li><li>무통장입금: 환불 계좌를 받아 3영업일 안에 보내 드립니다.</li><li>부분 환불은 실제 결제하신 금액을 기준으로 계산합니다.</li></ul>'
      + '<h4>7. 주문 취소</h4><p>준비를 시작하기 전(접수 단계)까지는 전화로 취소하실 수 있습니다. 준비가 시작된 신선식품은 취소가 어려울 수 있으니 빠르게 연락 주세요.</p>'
      + '<p class="pv">문의: 고객센터 010-9142-1531 · hhh3350@naver.com</p>'
  }
};
function openPolicy(key){
  var p = POLICIES[key];
  if (!p) return;
  var t = $("#toast"); if (t) t.classList.remove("on");
  $("#polTitle").textContent = p.title;
  $("#polBody").innerHTML = p.body;
  var body = $("#polBody").parentNode;
  if (body) body.scrollTop = 0;
  var el = $("#sheetPolicy");
  el.classList.add("open");
  el.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}
function closePolicy(){
  var el = $("#sheetPolicy");
  if (!el) return;
  el.classList.remove("open");
  el.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  /* 주소로 열었던 정책(#policy-…)은 닫을 때 주소에서 지운다 */
  if (/^#policy-(terms|privacy|shipping)$/.test(String(location.hash || ""))){
    try { history.replaceState(null, "", location.pathname + location.search); } catch(e){}
  }
}
/* 정책을 주소로 바로 열기 — #policy-terms / #policy-privacy / #policy-shipping
   (토스페이먼츠처럼 '환불 정책 URL'을 요구하는 곳에 바로 쓸 링크를 만들기 위한 것, 2026-11-26) */
function openPolicyFromHash(){
  var m = String(location.hash || "").match(/^#policy-(terms|privacy|shipping)$/);
  if (!m) return;
  openPolicy(m[1]);
}
function claimItemLabel(pid){
  var p = byId(pid);
  return p ? (p.name + " " + p.unit) : "상품";
}
function renderClaim(){
  if (!claim) return;
  var body = $("#claimBody"), foot = $("#claimFoot");
  if (!body || !foot) return;
  if (claim.stage === "done"){
    var record=claim.saved;
    body.innerHTML = '<div class="cdone"><b>사진 접수됐어요</b>'
      + '<p>사장님이 사진을 확인한 뒤 처리 방법을 검토해요. 지금 환불된 것은 아니에요.</p>'
      + '<span class="no">접수번호 ' + esc(record.id) + '</span></div>';
    foot.innerHTML = '<button class="cta" data-close="claim">닫기</button>';
    return;
  }
  if (claim.stage === "recover" || claim.stage === "retry"){
    body.innerHTML='<div class="clintro" role="status">'+ (claim.stage==="retry"
      ? '아직 저장을 확인하지 못했어요. 같은 접수번호로 다시 보내면 두 번 접수되지 않아요.'
      : '저장 여부를 먼저 확인해 주세요. 저장되지 않았다면 같은 접수번호로 사진을 다시 첨부할 수 있어요.')
      +'</div><p>접수번호 '+esc(claim.ticket.id)+'</p>';
    foot.innerHTML='<button type="button" class="cta" '+ (claim.busy ? 'disabled ' : '')
      +(claim.stage==="retry" ? 'id="claimSend"' : 'id="claimRecover"')+'>'
      +(claim.busy ? '확인 중…' : claim.stage==="retry" ? '같은 접수 다시 보내기' : '접수 확인하기')+'</button>';
    return;
  }
  var sel = '<option value=""' + (!claim.pid ? ' selected' : '') + '>상품을 골라 주세요</option>', seen = {}, i, j;
  if (claim.items.length){
    sel += '<optgroup label="최근 주문 상품">';
    for (i=0;i<claim.items.length;i++){
      var it = claim.items[i];
      if (seen[it.pid]) continue;
      seen[it.pid] = 1;
      sel += '<option value="' + esc(it.pid) + '"' + (it.pid === claim.pid ? ' selected' : '') + '>' + esc(it.label) + '</option>';
    }
    sel += '</optgroup>';
  }
  sel += '<optgroup label="전체 상품">';
  for (j=0;j<PRODUCTS.length;j++){
    var p = PRODUCTS[j];
    if (seen[p.id]) continue;
    sel += '<option value="' + esc(p.id) + '"' + (p.id === claim.pid ? ' selected' : '') + '>' + esc(p.name) + ' · ' + esc(p.unit) + '</option>';
  }
  sel += '</optgroup>';

  var rea = "";
  for (i=0;i<CLAIM_REASONS.length;i++){
    var r = CLAIM_REASONS[i];
    rea += '<button class="' + (claim.reason === r ? 'on' : '') + '" data-reason="' + esc(r) + '">' + esc(r) + '</button>';
  }
  var ph = '<div class="cphotos">';
  for (i=0;i<claim.photos.length;i++){
    ph += '<div class="cph"><img src="' + esc(claim.photos[i]) + '" alt="접수 사진 ' + (i+1) + '">'
      + '<button class="x" data-photo-del="' + i + '" aria-label="사진 빼기">✕</button></div>';
  }
  if (claim.photos.length < 3) ph += '<button class="cadd" data-photo-add><span class="ci">📷</span>사진 올리기</button>';
  ph += '</div>';

  body.innerHTML = '<div class="clintro">받으신 날 찍은 사진을 올려 주세요. 사장님이 사진을 보고 처리 방법을 검토해요. 계좌번호는 설명이나 사진에 넣지 마세요.</div>'
    + '<div class="cfield"><label for="claimItem">어떤 상품인가요?</label><select id="claimItem">' + sel + '</select></div>'
    + '<div class="cfield"><label>어떤 점이 문제인가요? (하나 선택)</label><div class="creasons">' + rea + '</div></div>'
    + '<div class="cfield"><label>사진 (최대 3장 · 한 장 이상 꼭)</label>' + ph + '</div>'
    + '<div class="cfield"><label for="claimMemo">자세한 설명 (선택)</label>'
    + '<textarea id="claimMemo" maxlength="500" placeholder="예: 딸기 두 알이 물러서 왔어요">' + esc(claim.memo) + '</textarea></div>'
    + '<div class="cfield"><label for="claimOrderNo">주문번호 (알고 계시면)</label>'
    + '<input id="claimOrderNo" maxlength="40" value="' + esc(claim.orderNo) + '" placeholder="예: HN…"></div>'
    + '<div class="cfield"><label for="claimQty">문제 있는 수량</label><input id="claimQty" maxlength="60" value="' + esc(claim.qty || "") + '" placeholder="예: 1팩 중 2알"></div>'
    + '<div class="crow2"><div class="cfield"><label for="claimName">이름</label>'
    + '<input type="text" id="claimName" maxlength="40" value="' + esc(claim.name) + '" placeholder="홍길동"></div>'
    + '<div class="cfield"><label for="claimPhone">연락처</label>'
    + '<input type="tel" id="claimPhone" inputmode="tel" value="' + esc(claim.phone) + '" placeholder="010-0000-0000"></div></div>'
    + '<p style="margin:12px 0 4px;font-size:11.5px;color:#8F8F8F;line-height:1.6">수령 당일 접수해 주시면 바로 확인해 드릴 수 있어요. 상품은 버리지 말고 사진만 남겨 주세요.</p>';
  if(claim.busy) body.querySelectorAll("input,textarea,select,button").forEach(function(el){el.disabled=true;});
  foot.innerHTML = '<button class="cta" id="claimSend"' + (claim.busy || claim.loadingPhotos ? ' disabled' : '') + '>' + (claim.busy ? '서버에 저장 중…' : '사진 접수하기') + '</button>';
}
function addClaimPhotos(files){
  var current=claim;
  if(!current || current.busy || current.loadingPhotos || current.stage!=="form") return;
  var list=Array.from(files || []).slice(0,3-current.photos.length);
  if(!list.length) return;
  current.loadingPhotos=true; renderClaim();
  Promise.all(list.map(function(f){
    return new Promise(function(resolve){
      if(!/^image\//.test(f.type||"") || f.size>15*1024*1024) return resolve("");
      var rd=new FileReader(), img=new Image();
      rd.onerror=img.onerror=function(){resolve("");};
      rd.onload=function(){img.src=rd.result;};
      img.onload=function(){
        try {
          var scale=Math.min(1,900/Math.max(img.width,img.height));
          var cv=document.createElement("canvas");
          cv.width=Math.max(1,Math.round(img.width*scale));
          cv.height=Math.max(1,Math.round(img.height*scale));
          cv.getContext("2d").drawImage(img,0,0,cv.width,cv.height);
          resolve(ClaimFlow.photoSrc(cv.toDataURL("image/jpeg",0.70)));
        }catch(ignore){resolve("");}
      };
      rd.readAsDataURL(f);
    });
  })).then(function(imgs){
    if(claim!==current) return;
    current.loadingPhotos=false;
    current.photos=current.photos.concat(imgs.filter(Boolean)).slice(0,3);
    renderClaim();
    if(imgs.some(function(x){return !x;})) toast("읽지 못한 사진이 있어요. 다른 사진으로 다시 첨부해 주세요.");
  });
}
function finishClaim(current,ticket,response){
  current.saved=rememberClaim(ticket,response);
  storePendingClaim(null);
  current.stage="done";
  current.payload=null; current.photos=[]; current.memo=""; current.name=""; current.phone="";
  renderClaimBadge();
  toast("사진 접수 완료 · 사장님 확인 중");
}
async function recoverClaim(){
  var current=claim;
  if(!current || current.busy || !current.ticket || current.stage!=="recover") return;
  current.busy=true; renderClaim();
  try {
    var r=await ClaimFlow.status(claimRpc,current.ticket);
    if(ClaimFlow.saved(current.ticket,r)) finishClaim(current,current.ticket,r);
    else if(r && r.v===2 && r.id===current.ticket.id && r.result==="not_found"){
      current.stage="form";
      toast("저장된 접수가 확인되지 않았어요. 사진을 다시 첨부해 주세요.");
    } else throw new Error("unknown receipt");
  }catch(ignore){toast("아직 저장 여부를 확인하지 못했어요. 연결을 확인하고 다시 눌러 주세요.");}
  finally {current.busy=false; if(claim===current) renderClaim();}
}
async function sendClaim(){
  var current=claim;
  if(!current || current.busy || current.loadingPhotos || ["form","retry"].indexOf(current.stage)<0) return;
  if(current.stage==="form"){
    if(!current.pid || !byId(current.pid)) return toast("어떤 상품인지 골라 주세요");
    if(!current.photos.length) return toast("사진을 한 장 올려 주세요");
    if(!current.reason) return toast("어떤 점이 문제인지 골라 주세요");
    if(!String(current.qty||"").trim()) return toast("문제가 있는 수량을 적어 주세요");
    var normalizedOrder=String(current.orderNo||"").trim().toUpperCase();
    if(normalizedOrder && !/^HN[0-9]{8}-[0-9]{6}$/.test(normalizedOrder))
      return toast("주문번호를 다시 확인해 주세요. 모르시면 비워도 돼요.");
    if(!String(current.name).trim()) return toast("이름을 적어 주세요");
    var phone=String(current.phone).replace(/[^0-9]/g,"");
    if(!/^[0-9]{9,11}$/.test(phone)) return toast("연락처를 확인해 주세요");
    current.payload={pid:current.pid,itemLabel:claimItemLabel(current.pid),orderNo:normalizedOrder,
      reason:current.reason,memo:String(current.memo).trim(),affectedQty:String(current.qty||"").trim(),
      photos:current.photos.slice(),name:String(current.name).trim(),phone:phone};
  }
  // The guard is synchronous, before the first async validation/network call.
  current.busy=true; renderClaim();
  try {
    if(current.stage==="form"){
      current.ticket = current.ticket || ClaimFlow.newTicket();
      storePendingClaim(current.ticket);
    }
    var receipt=await pushClaim(current.ticket,current.payload);
    finishClaim(current,current.ticket,receipt);
  } catch(e){
    if(current.ticket && e.uncertain!==false){
      current.stage="retry";
      toast("서버 저장을 확인하지 못했어요. 같은 번호로 다시 시도해 주세요.");
    } else {
      current.stage="form";
      toast("접수를 저장하지 못했어요. 사진·입력값을 확인하고 다시 시도해 주세요.");
    }
  } finally { current.busy=false; if(claim===current) renderClaim(); }
}

/* ────────────────────────────────────────────────
   12. 화면 전환
   ──────────────────────────────────────────────── */
/* ── 저녁 점검 화면 (2026-12-25 사장님 결정) ──
   8시~9시에는 상품 대신 이 화면을 보여 준다. 카드 결제를 마치고 돌아온 손님의 결과 화면은 가리지 않는다.
   9시가 되면 새 가격 파일을 받도록 페이지를 한 번 새로 연다. */
var pauseWasShown = false;
function pauseMinutesLeft(){ return Math.max(1, orderPauseToMin() - kstMin()); }
function renderPauseScreen(){
  var el = $("#pauseScreen"), on = orderPaused();
  if (!on && pauseWasShown && state.view !== "done"){ pauseWasShown = false; location.reload(); return; }
  var show = on && state.view !== "done";
  if (show) $("#pauseLeft").textContent = "여는 시간까지 " + pauseMinutesLeft() + "분";
  if (el.hidden === !show) return;
  if (show){
    pauseWasShown = true;
    var special = earlyOpenToday() || pauseExtendsToday();
    $("#pauseRange").textContent = special ? orderPauseRange() : "저녁 8시부터 9시까지";
    $("#pauseOpen").textContent = (special ? pauseUntilText() : "밤 9시") + "에 새 가격으로 열려요";
    $$("dialog[open]").forEach(function(d){ d.close(); });
  }
  el.hidden = !show;
  document.body.classList.toggle("pausing", show);
  Array.prototype.forEach.call(document.body.children, function(n){ if (n !== el && n.tagName !== "SCRIPT") n.inert = show; });
}
function showView(v){
  state.view = v;
  $("#viewShop").hidden = v !== "shop";
  $("#viewCart").hidden = v !== "cart";
  $("#viewCheckout").hidden = v !== "checkout";
  $("#viewDone").hidden = v !== "done";
  document.body.classList.toggle("hasfoot", v === "cart" || v === "checkout");
  if (v !== "shop") window.scrollTo(0, 0);
  renderBar();
  renderPauseScreen();
}
function openCart(){ showView("cart"); renderCart(); window.scrollTo(0,0); }
function goCheckout(){
  if (!state.cart.length) return;
  if (PurchaseWait.waiting()){ PurchaseWait.draftCart(); return; }
  showView("checkout");
  renderCheckout();
  window.scrollTo(0,0);
}
function renderAll(){
  renderMode();
  renderDeals();
  renderMenu();
  renderGradeGuide();
  renderClaimBadge();
  renderBar();
  renderCart();
  renderOrderStrip();
  renderReorder();
  if (state.view === "checkout") renderCheckout();
}

/* 지난번 주문 그대로 담기 */
function reorderLast(){ reorderFrom(lastOrder()); }
function reorderFrom(o){
  if (!o || !o.items || !o.items.length){ toast("지난 주문이 없어요"); return; }
  var items = [];
  for (var i=0;i<o.items.length;i++){
    var it = o.items[i], line = migrateLegacyStrawberryLine(it), p = line && byId(line.pid);
    if (!p || isSold(p) || !orderableOption(p, line.oi)) continue;
    var qty = line.qty, max = maxQtyOf(p);
    if (max && qty > max) qty = max;      /* 1주문 수량 제한(사과 10kg 3박스)을 넘지 않게 */
    items.push({pid: line.pid, oi: line.oi, qty: qty});
  }
  if (!items.length){ toast("지난번 상품이 지금은 품절이에요"); return; }
  state.cart = items;
  state.mode = o.mode === "pickup" ? "pickup" : "delivery";
  if (o.zone && ZONES[o.zone]) state.zone = o.zone;
  if (o.slot) state.slots[ctxKey()] = o.slot;
  save(); renderAll();
  toast("지난번 주문 " + count() + "개를 담았어요");
}

/* 진행 중인 내 주문 띠 (사장님이 상태 바꾸면 같이 바뀜) */
function renderOrderStrip(){
  var el = $("#ordStrip");
  if (!el) return;
  var o = lastOrder();
  if (!o){ el.hidden = true; el.innerHTML = ""; return; }
  var st = statusLabel(o), stt = oStatus(o), done = stt === "done", cx = stt === "canceled";
  el.hidden = false;
  el.innerHTML = '<span class="oi">' + (cx ? "❌" : (done ? "✅" : "📦")) + '</span>'
    + '<div class="ot"><b>' + esc(o.no) + ' · ' + st + '</b>'
    + '<small>' + (o.mode === "pickup" ? "🏪 포장" : "🛵 배달") + ' · ' + esc(o.slotLabel || "") + ' · ' + money(o.total) + '원'
    + (cx && o.cancelReason ? ' · 사유 ' + esc(o.cancelReason) : '') + '</small></div>'
    + '<span class="os' + (cx ? " cx" : (done ? " done" : "")) + '">' + st + '</span>'
    + '<button id="stripView">상세</button>';
  var b = $("#stripView");
  if (b) b.addEventListener("click", function(){ showDone(o); window.scrollTo(0,0); });
}

/* ────────────────────────────────────────────────
   13. 주문서
   ──────────────────────────────────────────────── */
/* 흥업면 또는 법정리 이름이 주소에 명시되면 기존 5만원 배달권으로 안내한다. */
function isHeungeopAddress(address){
  return /(^|[^가-힣])(흥업면|흥업리|대안리|매지리|사제리)(?=$|[^가-힣])/.test(String(address || "").normalize("NFKC"));
}
function isBusinessAddress(address){
  return /(기업도시|신지정로|가곡로|샘마루길|능마루길)/.test(String(address || "").normalize("NFKC"));
}
function syncHeungeopZone(){
  if (state.mode !== "delivery") return false;
  var addr = state.form.addr;
  var next = isBusinessAddress(addr) ? "business" : isHeungeopAddress(addr) ? "outer" : state.zone;
  if (state.zone === next) return false;
  state.zone = next;
  save();
  return true;
}
var displayedBusinessDate = "";
function renderCheckout(){
  if (state.view !== "checkout") return;
  syncHeungeopZone();
  displayedBusinessDate = businessDelivery() ? (curSlot().date || "") : "";
  var f = state.form, z = zoneInfo();
  /* 결제수단은 무통장입금·카드·간편결제 둘뿐 — 다른 값이 남아 있으면 기본값(무통장입금)으로 되돌린다 */
  if (!CARD_PAYMENT_ENABLED || businessCheckout() || (f.pay !== "bank" && f.pay !== "card")) f.pay = PAY_ONLY;
  if (businessCheckout()){ f.receiptType = "none"; f.receiptNo = ""; }

  var h = '<section class="csec"><h3><span class="sn">1</span>주문자 정보</h3>'
    + '<div class="field" id="fName"><label for="ckName">이름</label>'
    +   '<input id="ckName" value="' + esc(f.name) + '" placeholder="홍길동" autocomplete="name">'
    +   '<span class="err">이름을 입력해 주세요</span></div>'
    + '<div class="field" id="fPhone"><label for="ckPhone">휴대폰 번호</label>'
    +   '<input id="ckPhone" inputmode="tel" value="' + esc(f.phone) + '" placeholder="010-0000-0000" autocomplete="tel">'
    +   '<span class="err">전화번호를 정확히 입력해 주세요</span></div>'
    + '<div class="field"><label for="ckDepositor">입금자명 (선택)</label>'
    +   '<input id="ckDepositor" value="' + esc(f.depositor) + '" placeholder="주문자와 다를 때만 입력" autocomplete="off">'
    +   '<span class="fhint">무통장입금으로 보낼 때 확인용이에요</span></div>'
    + recentCardHtml()
    + '</section>';

  h += '<div class="band"></div>'
    + '<section class="csec"><h3><span class="sn">2</span>받는 방법</h3>'
    + modeSegHtml()
    + pickupSavingCardHtml();
  if (state.mode === "delivery"){
    h += zoneChipsHtml();
    if (deliveryPaused()) h += deliveryPauseBannerHtml(true);
    else if (businessDelivery()) h += businessNotice();
    else if (deliveryClosed()) h += deliveryClosedNote(true);
    h += minOrderHtml();
    h += pickupOnlyCardHtml();
    h += '<div class="field" id="fAddr" style="margin-top:12px"><label for="ckAddr">배달 주소</label>'
      + '<input id="ckAddr" value="' + esc(f.addr) + '" placeholder="예: 단구동 ○○아파트 101동 1001호" autocomplete="street-address">'
      + '<span class="err">배달 주소를 입력해 주세요</span>'
      + (isHeungeopAddress(f.addr) ? '<span class="fhint">흥업면(대안리 포함)은 5만원 이상 배달권이에요.</span>' : '')
      + '</div>';
    /* 공동현관 비밀번호 — 비워 두어도 주문되고, ‘없음’ 칩으로 한 번에 채운다 */
    h += '<div class="field" id="fGate" style="margin-top:10px"><label for="ckGate">공동현관 비밀번호 (선택)</label>'
      + '<div class="gatebox"><input id="ckGate" value="' + esc(f.gate) + '" placeholder="예: #1234* (공동현관 없으면 ‘없음’)" autocomplete="off">'
      + '<button type="button" class="gatechip' + (f.gate === GATE_NONE ? ' on' : '') + '" data-gate="none" aria-pressed="' + (f.gate === GATE_NONE ? 'true' : 'false') + '">없음<small>주택·1층</small></button></div>'
      + '<span class="fhint">배달 기사님이 현관을 열 수 있게 적어 주세요 · 비워 두어도 주문돼요</span></div>';
  } else {
    h += (pickupSameDayOrderable() ? '' : pickupClosedNote(true))
      + '<div class="warn green" style="margin-top:12px">🏪 <b>포장(매장픽업)</b> · 포장 가능 시간 <b>' + pickupHoursNow() + '</b><br>' + STORE.addr + '<br>전화 ' + STORE.tel
      + (pickupOpenNow() ? ' · 준비되면 바로 가져가실 수 있어요.'
          : (pickupSameDayOrderable() ? ' · 오늘 오후 픽업으로 예약할 수 있어요.' : ' · 지금 주문은 ' + pickupNext().label + '이에요.')) + '</div>';
  }
  h += appleDealNoticeHtml();
  if (state.mode === "pickup") h += minOrderHtml();
  if (cartHasSameDayItem()) h += '<div class="warn" id="sameDayItemNotice" style="margin-top:12px"><b>' + SAME_DAY_ITEM_NOTE + '</b><br>내일 이후 날짜로 주문하려면 묶음을 장바구니에서 빼 주세요.</div>';
  h += slotBoxHtml();
  h += deliveryFreshnessHtml(selectedDeliveryFreshness());
  h += gbadgeHtml()
    + '</section>';

  h += '<div class="band"></div>'
    + '<section class="csec"><h3><span class="sn">3</span>주문 메뉴 <span style="font-size:13px;color:#8F8F8F;font-weight:700">' + count() + '개</span></h3>'
    + strawberryCartNoticeHtml()
    + '<div class="oitems">';
  for (var i=0;i<state.cart.length;i++){
    var l = state.cart[i], p = byId(l.pid), o = optOf(p, l.oi);
    h += '<div class="oi"><div class="th">' + thumb(p) + '</div>'
      + '<div><div class="nm">' + esc(p.name) + ' <span class="unit">' + esc(p.unit) + '</span></div>'
      + '<div class="op">' + (o ? esc(o.label) + ' · ' : '') + l.qty + '개</div></div>'
      + '<div class="p">' + money(linePrice(l) * l.qty) + '원</div></div>';
  }
  h += '</div>';
  h += '</section>';

  h += '<div class="band"></div>'
    + '<section class="csec"><h3><span class="sn">4</span>결제 수단</h3>'
    + (pickupDepositStart && Date.now() >= pickupDepositStart && state.mode === "pickup" && f.pay !== "card"
      ? '<p class="hint"><b>픽업은 선입금이에요.</b> 주문 후 30분 안에 입금해 주세요. 입금이 확인되면 포장을 시작해요.</p>'
      : '<p class="hint">무통장입금은 아래 계좌로 입금하시면 사장님이 확인한 뒤 준비해 드려요.</p>')
    + '<div class="pays">';
  for (var j=0;j<PAYS.length;j++){
    var py = PAYS[j];
    if (py.key === "card" && businessCheckout()) continue;
    h += '<button class="paybtn' + (f.pay===py.key ? ' on' : '') + '" data-pay="' + py.key + '">'
      + '<span>' + py.icon + '</span>' + py.label
      + (py.toss ? '<i class="pgsoon">토스페이먼츠</i>' : '') + '</button>';
  }
  /* 무통장입금을 고르면 계좌·현금영수증, 카드·간편결제를 고르면 결제창 안내를 보여 준다 */
  h += '</div>' + (f.pay === "card" ? tossBoxHtml() : bankBoxHtml(payable()) + rcptHtml())
    + '<div class="agree" id="agreeBox">'
    + '<input type="checkbox" id="agreeCk"' + (f.agree ? ' checked' : '') + '>'
    + '<span><b>주문 내용을 확인했고 주문에 동의합니다.</b><br>주문서를 보내면 사장님이 확인한 뒤 연락드려요.</span>'
    + '</div>'
    + '<p class="agreelinks"><button type="button" data-policy="terms">이용약관</button> · <button type="button" data-policy="privacy">개인정보처리방침</button> · <button type="button" data-policy="shipping">배송 및 교환·환불 정책</button>을 확인한 뒤 주문해 주세요.</p>'
    + '<p class="hint"><b>신선식품 취소 안내</b> 시간이 지나면 다시 팔기 어려운 과일·채소 등 신선식품은 받으신 뒤 단순 변심으로 취소·반품하실 수 없어요. 상하거나 파손된 상품, 주문과 다른 상품은 교환·환불해 드려요.</p></section>';

  h += '<div class="band"></div>'
    + '<section class="csec"><h3><span class="sn">5</span>결제 금액</h3>'
    + '<div class="sumcard" style="margin:0">' + sumRowsHtml() + '</div>' + memberSaveHtml()
    + '<p class="simnote">🕒 ' + (state.mode === "pickup" ? "받는 시간" : "배달 날짜") + ': <b>' + curSlot().label + '</b><br>' + (state.mode === "pickup"
        ? "🏪 매장 포장 · 온라인 포장 20,000원부터 · 포장 가능 " + pickupHoursNow()
        : z.name + (meetMin() ? " · 무료배달 조건 충족" : " · 최소금액 미달")) + '</p>'
    + '</section>';

  /* 5초마다 받는 가격·재고 갱신으로 주문서를 다시 그려도, 손님이 입력하던 칸의 커서·휴대폰 키보드가 닫히지 않게 */
  var act = document.activeElement, keepId = (act && act.id && $("#ckBody").contains(act)) ? act.id : "";
  var caret = null;
  if (keepId){ try { caret = [act.selectionStart, act.selectionEnd]; } catch(e){} }
  $("#ckBody").innerHTML = h;
  bindCheckout();
  updatePayBtn();
  if (keepId){
    var again = document.getElementById(keepId);
    if (again){
      try { again.focus({preventScroll: true}); } catch(e){ try { again.focus(); } catch(e2){} }
      if (caret && caret[0] !== null){ try { again.setSelectionRange(caret[0], caret[1]); } catch(e){} }
    }
  }
}

var checkingStock = false;
var sendingOrder = false;   /* 주문을 공용 DB로 보내는 중 (두 번 눌러 중복 주문되지 않게) */
var failedOrder = null;     /* 전송에 실패한 주문 {key, no} — 같은 내용으로 다시 누르면 번호를 그대로 쓴다 */

function updatePayBtn(){
  var btn = $("#payBtn");
  if (sendingOrder){
    btn.disabled = true;
    btn.textContent = "주문 접수 중…";
    return;
  }
  if (checkingStock){
    btn.disabled = true;
    btn.textContent = "딸기 재고 확인 중…";
    return;
  }
  var reason = blockReason();
  if (reason){
    btn.disabled = true;
    btn.textContent = reason;
  } else {
    btn.disabled = false;
    btn.textContent = money(payable()) + "원 " + (state.form.pay === "card" ? "결제하기" : "주문하기");
  }
}

function bindCheckout(){
  var f = state.form;
  function bindInput(id, key, wrapId){
    var el = $("#" + id);
    if (!el) return;
    el.addEventListener("input", function(){
      f[key] = el.value;
      var w = wrapId && $("#" + wrapId);
      if (w) w.classList.remove("bad");
    });
  }
  bindInput("ckName", "name", "fName");
  bindBankCopy();
  bindInput("ckPhone", "phone", "fPhone");
  bindInput("ckAddr", "addr", "fAddr");
  var addrField = $("#ckAddr");
  if (addrField) addrField.addEventListener("input", function(){
    if (!syncHeungeopZone()) return;
    var start = addrField.selectionStart, end = addrField.selectionEnd;
    renderCheckout();
    var next = $("#ckAddr");
    if (next){
      next.focus({preventScroll:true});
      if (start !== null && end !== null) next.setSelectionRange(start, end);
    }
  });
  /* 공동현관 비밀번호 — 직접 고치면 ‘없음’ 칩 선택은 풀린다 */
  var gt = $("#ckGate");
  if (gt) gt.addEventListener("input", function(){
    f.gate = gt.value;
    var gp = $("[data-gate='none']");
    if (gp){
      var on = f.gate === GATE_NONE;
      gp.classList.toggle("on", on);
      gp.setAttribute("aria-pressed", on ? "true" : "false");
    }
  });
  bindInput("ckDepositor", "depositor", "");
  bindInput("ckRcptNo", "receiptNo", "");
  var receiptInput = $("#ckRcptNo"), expenseHint = $("#rcptExpenseHint");
  if (receiptInput && expenseHint){
    var showReceiptHint = function(){
      var value = receiptInput.value.replace(/[ -]/g, "");
      expenseHint.textContent = !value ? "사업자등록번호 10자리를 입력해 주세요." :
        (/^[0-9]{10}$/.test(value) && value !== "0000000000" ? "사업자등록번호 10자리를 입력하셨어요." :
          "사업자등록번호 10자리를 확인해 주세요. 번호가 다르면 자동 발급이 보류돼요.");
    };
    receiptInput.addEventListener("input", showReceiptHint);
    showReceiptHint();
  }

  var ab = $("#agreeBox");
  if (ab) ab.addEventListener("click", function(e){
    if (e.target && e.target.id === "agreeCk") return;
    f.agree = !f.agree;
    $("#agreeCk").checked = f.agree;
  });
  var ck = $("#agreeCk");
  if (ck) ck.addEventListener("change", function(){ f.agree = ck.checked; });
}

async function pay(){
  if (checkingStock || sendingOrder || state.view !== "checkout") return;
  if (!state.cart.length){ toast("장바구니가 비어 있어요"); return; }
  if (PurchaseWait.waiting()){ openCart(); PurchaseWait.draftCart(); return; }
  if (orderPaused()){ toast(orderPauseMsg()); updatePayBtn(); return; }
  if (state.mode === "delivery" && deliveryPaused()){ toast(delivPauseMsg()); updatePayBtn(); return; }
  if (state.mode === "delivery" && weekendDeliveryOff()){ toast("일요일은 배달을 쉬어요 · 밤 9시부터 월요일 배달 예약을 받아요 · 포장 주문은 가능해요"); updatePayBtn(); return; }
  var f = state.form;
  var addrField = $("#ckAddr");
  if (state.mode === "delivery" && addrField) f.addr = addrField.value;
  if (syncHeungeopZone()){
    renderCheckout();
    toast(businessDelivery() ? "기업도시는 오후에 한 번 배달해요. 배달 날짜와 금액을 확인해 주세요." : "흥업면은 5만원 이상 배달돼요. 배달 날짜와 금액을 확인해 주세요.");
    return;
  }
  if (state.mode === "delivery" && state.zone === "business" && !failedOrder && displayedBusinessDate !== curSlot().date){
    renderCheckout();
    toast("배달 날짜가 바뀌었어요. 날짜를 확인하고 다시 눌러 주세요.");
    return;
  }
  if (cartHasSameDayItem() && !sameDaySlot(curSlot())){ toast(SAME_DAY_ITEM_NOTE); updatePayBtn(); return; }
  var issue = cartStockIssue();
  if (issue){ toast(issue); return; }
  var po = state.mode === "delivery" ? pickupOnlyIssue() : "";
  if (po){ toast(po); return; }
  var bad = false;
  if (!f.name.trim()){ $("#fName").classList.add("bad"); bad = true; }
  var digits = f.phone.replace(/[^0-9]/g, "");
  if (digits.length < 9){ $("#fPhone").classList.add("bad"); bad = true; }
  if (state.mode === "delivery" && !f.addr.trim()){ $("#fAddr").classList.add("bad"); bad = true; }
  if (bad){ toast("주문자 정보를 확인해 주세요"); return; }
  if (f.receiptType && f.receiptType !== "none" && String(f.receiptNo || "").replace(/[^0-9]/g, "").length < 10){
    toast(f.receiptType === "expense" ? "현금영수증 사업자번호 10자리를 확인해 주세요" : "현금영수증 휴대폰번호를 확인해 주세요");
    return;
  }

  if (!meetMin()){
    toast(blockReason() || (state.mode === "pickup" ? "주문 조건을 확인해 주세요" : money(remaining()) + "원 더 담으면 배달돼요"));
    return;
  }
  if (!f.agree){ toast("주문 내용 확인에 동의해 주세요"); $("#agreeBox").classList.add("bad"); return; }

  /* 조회 중 가격, 주소 또는 날짜가 바뀌면 처음 확인한 주문과 다르므로 다시 확인을 받는다. */
  function checkoutKey(){
    return JSON.stringify([state.cart, state.mode, state.zone, state.form, payable(),
      state.zone === "business" && state.mode === "delivery" ? "scheduled" : curSlot().key,
      state.cart.map(linePrice)]);
  }
  var checkoutSnapshot = checkoutKey();
  var checkoutDay = curSlot().date;
  checkingStock = true;
  updatePayBtn();
  var requiredStockUnavailable = false;
  var needsFreshStock = !!qtyOf(STRAWBERRY_BOX);
  try {
    if (typeof Business !== "undefined" && Business.token()) await Business.refresh().catch(function(){});
    if (typeof Member !== "undefined" && Member.token()) await Member.refresh().catch(function(){});
    var bdoc = sbOn() ? await corePullCatalogValue(5000).catch(function(){ return undefined; }) : undefined;
    if (bdoc && Number(bdoc.updatedAt || 0) >= Number(catalogDoc().updatedAt || 0)) writeCatalogDoc(bdoc);
    requiredStockUnavailable = needsFreshStock && !bdoc;
  } catch(e){ requiredStockUnavailable = needsFreshStock; }
  finally {
    checkingStock = false;
    if (state.view === "checkout") updatePayBtn();
  }
  if (state.view !== "checkout") return;
  if (requiredStockUnavailable){
    toast("딸기 재고를 확인할 수 없어요. 잠시 뒤 다시 시도해 주세요");
    return;
  }
  var currentBlock = blockReason();
  if (currentBlock || checkoutSnapshot !== checkoutKey() || checkoutDay !== curSlot().date){
    renderCheckout();
    toast(currentBlock || "주문 내용이 바뀌었어요. 확인하고 다시 주문해 주세요");
    return;
  }

  /* 카드·간편결제 → 토스페이먼츠 결제창.
     주문서(ord)를 먼저 만들고 그 주문번호로 결제창을 연다. 결제창에서 돌아오면(tossReturn)
     서버가 승인·주문 접수(재고·차단 검사 포함)를 한 번에 처리하고, 승인된 결제만 주문으로 남는다. */
  var freshnessSlot = selectedDeliveryFreshness();
  if (freshnessSlot && !window.confirm(freshnessSlot.label + "\n\n" + DELIVERY_FRESHNESS_NOTE + "\n\n그래도 이 날짜로 주문할까요?")) return;

  var isCard = (f.pay === "card" && CARD_PAYMENT_ENABLED);
  if (f.pay === "card" && !isCard){ f.pay = PAY_ONLY; renderCheckout(); toast("현재 이 주문은 무통장입금으로 가능해요. 주문 내용을 다시 확인해 주세요."); return; }
  if (isCard && (businessCheckout() || PurchaseWait.linked())){ f.pay = PAY_ONLY; isCard = false; renderCheckout(); toast("현재 이 주문은 무통장입금으로 가능해요. 주문 내용을 다시 확인해 주세요."); return; }
  var btn = $("#payBtn");
  var payName = isCard ? "카드(토스페이먼츠)" : "무통장입금";
  if (!isCard) f.pay = PAY_ONLY;      /* 제출 방어 — 카드가 아니면 무통장입금으로만 접수한다 */
  btn.disabled = true;
  btn.textContent = isCard ? "결제창 여는 중…" : "주문 접수 중…";

  var slot = curSlot();
  var now = new Date();
  /* 방금 전송에 실패한 주문을 내용 그대로 다시 누르면 같은 주문번호로 보낸다.
     (실패로 보였지만 실제로는 들어간 경우에도 주문이 두 번 생기지 않는다) */
  var sendKey = checkoutKey();
  var no = (failedOrder && failedOrder.key === sendKey) ? failedOrder.no
         : "HN" + now.getFullYear() + String(now.getMonth()+1).padStart(2,"0") + String(now.getDate()).padStart(2,"0")
           + "-" + String(Math.floor(Math.random()*900000)+100000);
  var items = state.cart.map(function(l){
    var p = byId(l.pid), o = optOf(p, l.oi);
    return {pid: p.id, oi: l.oi, qty: l.qty, name: p.name, unit: p.unit,
            opt: o ? o.label : "", price: linePrice(l), sum: linePrice(l) * l.qty,
            /* 포장가 행사로 계산된 줄이면 원래 배달가를 함께 남긴다 (사장님 화면 표시용) */
            pickupDeal: (state.mode === "pickup" && pickupDealOf(p, l.oi) !== null && priceOf(p,l.oi) === regularPriceOf(p,l.oi)) ? true : undefined,
            deliveryPrice: (state.mode === "pickup" && pickupDealOf(p, l.oi) !== null && priceOf(p,l.oi) === regularPriceOf(p,l.oi)) ? deliveryPriceOf(p, l.oi) : undefined};
  });
  var ord = {
    no: no, at: now.getTime(),
    time: String(now.getHours()).padStart(2,"0") + ":" + String(now.getMinutes()).padStart(2,"0"),
    mode: state.mode, zone: state.mode === "delivery" ? state.zone : "pickup",
    slot: slot.key, slotLabel: slot.label, eta: slot.eta, deliveryDate: slot.date,
    fulfillmentDate: cartHasSameDayItem() ? (slot.date || todayStr()) : undefined,
    sub: subtotal(), pay: payName, total: payable(),
    name: f.name, phone: f.phone,
    depositor: isCard ? "" : String(f.depositor || "").trim(),
    receiptType: isCard ? "none" : (f.receiptType || "none"),
    receiptNo: (!isCard && f.receiptType && f.receiptType !== "none") ? String(f.receiptNo || "").trim() : "",
    receiptLabel: isCard ? "" : receiptLabel(f.receiptType),
    addr: state.mode === "delivery" ? f.addr : STORE.addr,
    gate: state.mode === "delivery" ? String(f.gate || "").trim() : "",
    memo: "", items: items,
    status: "received", statusAt: now.getTime()
  };
  /* 결제창을 열기 전에 확정한다. 토스 복귀 시점의 주소로 유입을 다시 계산하지 않는다. */
  try {
    var source = window.HunineSource.current();
    if (source) ord.snsSource = source;
  } catch(e){}
  var memberToken = businessCheckout() || typeof Member === "undefined" ? null : Member.token();
  if (memberToken) ord.member = true;
  /* 서버가 같은 주문서의 결제 준비를 확인해야 토스 결제창을 연다. 승인 후 최종 검사는 그대로 둔다. */
  if (isCard){
    checkingStock = true;
    try {
      var prepareOrder = {
        no:ord.no, pay:ord.pay, mode:ord.mode, name:ord.name, phone:ord.phone,
        addr:ord.addr, items:ord.items, sub:ord.sub, total:ord.total
      };
      var prepare = memberToken ? await sbRpc("member_card_prepare", {p_token:memberToken, p_order:prepareOrder}, 7000)
        : await sbRpc("retail_card_prepare", {p_order:prepareOrder}, 7000);
      if (state.view !== "checkout") return;
      if (sendKey !== checkoutKey() || checkoutDay !== curSlot().date || blockReason()){
        toast("주문 내용이 바뀌었어요. 다시 확인해 주세요");
        return;
      }
      if (prepare && prepare.retry === true){
        alert("잠시 뒤 다시 시도하거나 무통장입금을 이용해 주세요.");
        return;
      }
      if (prepare && prepare.code === "member_login"){
        Member.drop();
        renderCheckout();
        alert("로그인이 끝났어요. 다시 로그인하거나, 일반 가격으로 바뀐 금액을 확인하고 주문해 주세요.");
        return;
      }
      if (!prepare || prepare.ready !== true || prepare.no !== ord.no){
        alert("카드 주문을 진행할 수 없어요. 주문 내용을 확인하거나 가게로 문의해 주세요.");
        return;
      }
      await tossPay(ord.total, tossOrderName(), ord).catch(tossFailMsg);
    } catch(e){
      toast("결제 준비를 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요");
    } finally {
      checkingStock = false;
      if (state.view === "checkout" && !tossWindow) updatePayBtn();
    }
    return;
  }
  /* 공용 DB에 먼저 올리고, 들어간 것을 확인한 뒤에만 '접수됐어요' 화면을 보여 준다.
     끝내 못 올리면 주문을 접수된 것처럼 보이지 않게 하고 다시 누르거나 전화하도록 알린다. */
  /* 서버가 재고를 줄일 때 쓰는 참고값 — DB에 남은 수량이 없는 상품(코드에만 수량이 적힌 상품)만 서버가 이 값을 쓴다 */
  var hint = {};
  state.cart.forEach(function(l){ var p = byId(l.pid), st = p ? stockOf(p) : null; if (st !== null) hint[p.id] = st; });
  ord.stockHint = hint;
  var businessToken = businessCheckout() ? Business.token() : null;
  if (businessToken) ord.businessPricing = true;
  else if (!isCard && (ord.receiptType === "income" || ord.receiptType === "expense")) ord.receiptRoute = "toss_optin_v1";
  sendingOrder = true;
  var sent;
  try {
    var checkoutSnapshot = JSON.stringify([state.cart,state.mode,state.zone,payable()]);
    try { Object.assign(ord,await PurchaseWait.orderFields()); }
    catch(e){
      if (!failedOrder || failedOrder.key !== sendKey || !failedOrder.waitProof){
        toast("구매 대기 가격과 재고를 다시 확인해 주세요");
        return;
      }
      // An unknown result is retried with the same existing order number and proof.
      Object.assign(ord,failedOrder.waitProof);
    }
    if (checkoutSnapshot !== JSON.stringify([state.cart,state.mode,state.zone,payable()])) return;
    sent = await pushOrder(ord, businessToken, memberToken);
  }
  catch(e){ sent = {ok:false, code:"network"}; }
  finally { sendingOrder = false; if (state.view === "checkout") updatePayBtn(); }
  var waitProof = ord.purchaseWaitId ? {purchaseWaitId:ord.purchaseWaitId,purchaseWaitKey:ord.purchaseWaitKey} : null;
  delete ord.purchaseWaitId;
  delete ord.purchaseWaitKey;
  delete ord.stockHint;          /* 이 기기에 저장하는 주문에는 남기지 않는다 */
  if (!sent.ok){
    if (sent.code === "network"){
      failedOrder = { key: sendKey, no: no, waitProof: waitProof };     /* 같은 내용으로 다시 누르면 같은 번호로 → 서버가 '이미 접수됨'으로 처리 */
      if (state.view === "checkout") updatePayBtn();
      alert("주문 접수 여부를 아직 확인하지 못했어요.\n인터넷 연결을 확인하고 '주문하기'를 다시 눌러 주세요.\n계속 안 되면 가게로 전화 주세요: " + STORE.tel);
      return;
    }
    /* 서버가 거절한 주문 (차단 번호·연속 주문·같은 주문 중복 등) — 서버 보안 로그에 남는다 */
    failedOrder = null;
    if (sent.code === "business_schedule"){
      if (state.view === "checkout") renderCheckout();
      alert(sent.msg);
      return;
    }
    if (sent.code === "member_login") Member.drop();
    if (sent.code === "price_changed" || sent.code === "business_access" || sent.code === "member_login"){
      if (typeof Member !== "undefined" && Member.token()) await Member.refresh().catch(function(){});
      if (typeof Business !== "undefined" && Business.token()) await Business.refresh().catch(function(){});
      try {
        var latestCatalog = await corePullCatalogValue(5000);
        if (latestCatalog) writeCatalogDoc(latestCatalog);
      } catch(e){}
      if (state.view === "checkout") renderCheckout();
      alert(sent.msg);
      return;
    }
    if (state.view === "checkout") updatePayBtn();
    if (sent.code === "blocked_phone" || sent.code === "blocked_ip"){
      alert(sent.msg || "온라인 주문을 접수할 수 없어요. 가게로 문의해 주세요.");
      return;
    }
    alert((sent.msg || "주문을 접수하지 못했어요. 잠시 뒤 다시 시도해 주세요.") + "\n문의: " + STORE.tel);
    return;
  }
  if (sent.deliveryDate && state.mode === "delivery"){
    ord.deliveryDate = sent.deliveryDate; ord.slot = sent.slot; ord.slotLabel = sent.slotLabel; ord.eta = sent.slotLabel;
  }
  failedOrder = null;
  PurchaseWait.clearOrder();
  state.order = ord;
  state.orders.unshift(ord);
  rememberMyOrder(ord.no);
  saveOrders();
  /* 사장님 폰 새 주문 푸시 — 서버가 이미 보냈으면(notified) 다시 보내지 않는다.
     재시도(retry)도 보낸다: 첫 요청의 응답만 끊긴 경우 아직 아무도 알림을 안 보냈을 수 있다(중복 알림이 놓치는 것보다 낫다). */
  if (!sent.notified) pushNewOrderAlert(ord);
  saveRecent();
  decStock(sent.via !== "rpc");   /* 서버 함수로 접수되면 재고는 서버가 줄였다 */
  showDone(ord);
}
/* 주문된 만큼 남은 수량 줄이기 — 사장님 페이지에 바로 반영 */
function decStock(pushToServer){
  loadCatalog();
  var changed = false, patch = {};
  for (var i=0;i<state.cart.length;i++){
    var l = state.cart[i], p = byId(l.pid);
    var s = stockOf(p);
    if (s === null) continue;
    var o = state.catalog[p.id] || {};
    o.stock = Math.max(0, s - l.qty);
    state.catalog[p.id] = o;
    patch[p.id] = o.stock;
    changed = true;
  }
  if (!changed) return;
  try {
    var d = catalogDoc();
    /* Local stock adjustment is not a new server catalog revision. */
    d.items = state.catalog;
    localStorage.setItem(CATALOG_KEY, JSON.stringify(d));
  } catch(e){}
  if (pushToServer) pushStockPatch(patch);    /* 예전 방식으로 접수된 경우만 — 서버 함수(place_order)는 재고를 직접 줄인다 */
}

/* ────────────────────────────────────────────────
   14. 주문 완료
   ──────────────────────────────────────────────── */
function findOrder(no){
  for (var i=0;i<state.orders.length;i++) if (state.orders[i].no === no) return state.orders[i];
  return null;
}
function showDone(ord){
  var o = ord || state.order;
  if (!o) return;
  state.order = o;
  var live = findOrder(o.no) || o;
  var st = oStatus(live);
  var pick = o.mode === "pickup";
  var st2 = pick ? "픽업 가능" : "배달 시작";
  var moved = (st === "delivering" || st === "ready" || st === "done");
  var z = o.mode === "pickup" ? ZONES.pickup : ZONES[o.zone];
  var h = '<div class="dchk' + (st === "canceled" ? " cx" : "") + '">' + (st === "canceled" ? "✕" : (st === "delivering" ? "🛵" : (st === "ready" ? "🛍️" : "✓"))) + '</div>'
    + '<h1>' + statusHead(o, st) + '</h1>'
    + '<p class="sub">' + (st === "canceled"
        ? '<b>' + esc(o.name) + '</b>님, 주문이 취소되었어요.'
          + (o.cancelReason ? '<br><span>취소 사유: <b>' + esc(o.cancelReason) + '</b></span>' : '')
        : '<b>' + esc(o.name) + '</b>님, ' + (st === "received" ? '주문 고맙습니다.<br><span>' + statusMsg(live) + '</span>' : statusMsg(live))) + '</p>';

  if (st === "canceled"){
    h += '<div class="dtrack cx"><span class="on">접수</span><span class="on cx">취소</span><span>완료</span></div>';
  } else {
    h += '<div class="dtrack">'
      + '<span class="on">접수</span>'
      + '<span class="' + (moved ? 'on' : '') + '">' + st2 + '</span>'
      + '<span class="' + (st === "done" ? 'on' : '') + '">완료</span></div>';
  }
  h += '<div class="dcard">'
    + '<div class="drow no"><span>주문번호</span><b>' + esc(o.no) + '</b></div>'
    + '<div class="drow"><span>받는 방법</span><b>' + z.icon + ' ' + z.name + '</b></div>';
  if (o.mode === "pickup"){
    h += '<div class="drow"><span>수령 장소</span><b>' + STORE.addr + '</b></div>';
  } else {
    h += '<div class="drow"><span>배달 주소</span><b>' + esc(o.addr) + '</b></div>';
  }
  h += '<div class="drow"><span>' + (pick ? "받는 시간" : "배달 일정") + '</span><b>' + esc(o.slotLabel || z.eta) + '</b></div>'
    + '<div class="drow"><span>진행 상태</span><b id="liveStatus">' + statusLabel(live) + '</b></div>'
    + '<div class="dmsg' + (st === "canceled" ? " cx" : "") + '" id="liveMsg">' + statusMsg(live) + '</div>'
    + '<div class="drow"><span>결제 수단</span><b>' + esc(o.pay) + '</b></div>'
    + (o.depositor ? '<div class="drow"><span>입금자명</span><b>' + esc(o.depositor) + '</b></div>' : '')
    + (o.businessPricing ? '<div class="drow"><span>계산서</span><b>발행 요청 접수</b></div>' : '')
    + (o.receiptNo ? '<div class="drow"><span>현금영수증</span><b>' + esc(o.receiptLabel || receiptLabel(o.receiptType)) + ' ' + esc(o.receiptNo) + '</b></div>' : '')
    + '<div class="drow"><span>상품 금액</span><b>' + money(o.sub) + '원</b></div>'
    + '<div class="drow big"><span>결제 금액</span><b>' + money(o.total) + '원</b></div>'
    + '<div class="ditems">';
  for (var i=0;i<o.items.length;i++){
    var it = o.items[i];
    var lineNm = esc(it.name);
    if (it.opt && it.unit && String(it.opt).indexOf(it.unit) > -1) lineNm += ' · ' + esc(it.opt);
    else lineNm += (it.unit ? ' ' + esc(it.unit) : '') + (it.opt ? ' · ' + esc(it.opt) : '');
    h += '<div class="it"><span>' + lineNm + ' × ' + esc(it.qty) + '</span>'
      + '<span>' + money(it.sum) + '원</span></div>';
  }
  h += '</div></div>';
  /* 무통장입금 주문이면 완료 화면에도 계좌를 크게 보여 준다 — 단, 취소된 주문은 입금하지 말라고 알린다 */
  if (st === "canceled"){
    if (String(o.pay || "").indexOf("무통장") > -1){
      h += '<div class="cxpay">🏦 무통장입금 주문이에요 · <b>취소된 주문이니 입금하지 마세요.</b>'
        + '<span>이미 입금하셨다면 매장(' + STORE.tel + ')으로 연락 주세요.</span></div>';
    }
  } else if (String(o.pay || "").indexOf("무통장") > -1){
    var depositDue = pickupDepositDueAt(live);
    if (depositDue && (st === "received" || st === "accepted")) h += '<div class="cxpay"><b>픽업 입금기한: ' + esc(pickupDepositClock(depositDue))
      + '</b><span>이미 입금하셨다면 다시 입금하지 말고 확인을 기다려 주세요.</span></div>';
    h += bankBoxHtml(o.total);
  }

  var guide = "";
  if (o.mode === "pickup"){
    guide = (st === "ready" || st === "done")
      ? "🏪 <b>매장에서 받아 가시면 됩니다.</b><br>단구로 398 상가동 101호 · 033-765-1531 · 포장 가능 시간 09:00~20:00 (일요일 10:00~20:00)"
      : "🏪 <b>포장 준비되면 문자로 알려 드려요.</b><br>단구로 398 상가동 101호 · 033-765-1531 · 포장 가능 시간 09:00~20:00 (일요일 10:00~20:00)";
  } else if (o.zone === "city"){
    guide = "🛵 <b>낮 12시 이전 주문은 당일 또는 익일 순차 배달</b>이에요.<br>배달 전에 기사님이 " + esc(o.phone) + "로 연락드려요.";
  } else if (o.zone === "business"){
    guide = "🚛 <b>기업도시는 오후에 한 번 순차 배달</b>이에요.<br>배달 전에 기사님이 " + esc(o.phone) + "로 연락드려요.";
  } else {
    guide = "🚛 <b>" + esc(o.slotLabel || z.eta) + "</b> · 시간 지정 없이 순차로 가요.<br>배달 전에 기사님이 " + esc(o.phone) + "로 연락드려요.";
  }
  if (o.memo) guide += "<br><br>📝 요청사항: " + esc(o.memo);
  if (st === "done"){
    guide += "<br><br>맛있게 드세요! 다음에 또 뵙겠습니다.";
  } else if (st === "delivering"){
    guide += "<br><br>도착하면 기사님이 연락드려요. 위 진행 상태는 가게에서 <b>배달 완료</b>를 누르면 자동으로 바뀝니다.";
  } else if (st === "ready"){
    guide += "<br><br>오시는 길: 단구로 398 상가동 101호. 위 진행 상태는 가게에서 <b>픽업 완료</b>를 누르면 자동으로 바뀝니다.";
  } else if (st === "accepted"){
    guide += "<br><br>✅ 가게에서 주문을 확인했어요. 준비가 끝나면 위 진행 상태가 자동으로 바뀝니다.";
  } else {
    guide += "<br><br>📦 가게에서 확인 중이에요. 위 진행 상태는 새로고침하지 않아도 자동으로 바뀝니다.";
  }
  if (st === "canceled"){
    /* 취소된 주문은 다른 안내 대신 취소 안내만 보여 준다 */
    guide = "❌ <b>주문이 취소되었어요.</b>"
      + (o.cancelReason ? "<br>취소 사유: <b>" + esc(o.cancelReason) + "</b>" : "")
      + "<br>무통장입금으로 입금하셨다면 매장(" + STORE.tel + ")으로 연락 주세요."
      + (o.memo ? "<br><br>📝 요청사항: " + esc(o.memo) : "");
  }
  h += '<div class="dguide' + (st === "canceled" ? " cx" : "") + '">' + guide + '</div>'
    + (isLiveStatus(st) || st === "done" ?
      '<a class="done-cafe" href="https://cafe.naver.com/wonjuhunine" target="_blank" rel="noopener noreferrer">'
      + '<span class="cafe-mark" aria-hidden="true">N</span>'
      + '<span><b>네이버 카페 가입하기</b>단구점 입고 소식과 행사 가격 보기</span>'
      + '<span class="cafe-arrow" aria-hidden="true">↗</span></a>' : "")
    + (st === "canceled" ? "" : '<button class="ghost" id="doneClaim">📷 받은 상품 이상하면 사진 접수</button>')
    + '<button class="cta" id="doneOk">확인</button>'
    + '<button class="ghost" id="doneAgain">장바구니 다시 보기</button>'
    + '<p class="dfoot">훈이네과일야채 단구점 · ' + STORE.addr + '<br>문의 ' + STORE.tel + '</p>';

  $("#doneBody").innerHTML = h;
  showView("done");
  window.scrollTo(0,0);
  bindBankCopy();
  try { if (window.hooniePush && hooniePush.afterDone) hooniePush.afterDone(); } catch(e){}   /* 아이폰: 홈 화면 추가 안내 (push.js) */
  var dc = $("#doneClaim");
  if (dc) dc.addEventListener("click", function(){
    var first = (o.items && o.items.length) ? o.items[0].pid : "";
    openClaim(first);
  });
  $("#doneOk").addEventListener("click", function(){
    state.cart = [];
    state.form = {name: state.form.name, phone: state.form.phone, addr: "", gate: "", memo: "", pay: state.form.pay, agree: false,
                  depositor: "", receiptType: "none", receiptNo: ""};
    save();
    renderAll();
    showView("shop");
    window.scrollTo(0,0);
  });
  $("#doneAgain").addEventListener("click", function(){
    showView("shop");
    renderAll();
    openCart();
  });
}

/* 메뉴 목록 · 상단 행사 카드 공통 클릭 처리 */
function menuTap(e){
  var addB = e.target.closest("[data-add]");
  if (addB){
    var p = byId(addB.getAttribute("data-add"));
    if (!p) return;
    if (p.opts) openOpt(p.id); else add(p.id, 0, 1);
    return;
  }
  var inc = e.target.closest("[data-inc]");
  if (inc){ bump(inc.getAttribute("data-inc"), 1); return; }
  var dec = e.target.closest("[data-dec]");
  if (dec){ bump(dec.getAttribute("data-dec"), -1); return; }
  var row = e.target.closest(".mrow, .crate, .dcard");
  if (row){
    var rp = byId(row.getAttribute("data-id"));
    if (rp && rp.opts) openOpt(rp.id);
  }
}

/* ────────────────────────────────────────────────
   15. 이벤트
   ──────────────────────────────────────────────── */
function bind(){
  /* 배달 / 포장 탭 */
  $("#modeTabs").addEventListener("click", function(e){
    var b = e.target.closest("[data-mode]");
    if (!b) return;
    setMode(b.getAttribute("data-mode"));
    if (state.view === "cart") renderCart();
  });

  /* 구역 칩 · 받는 시간 칩 */
  $("#modeBanner").addEventListener("click", function(e){
    var mb = e.target.closest("[data-mode]");
    if (mb){
      setMode(mb.getAttribute("data-mode"));
      toast(state.mode === "pickup"
        ? (pickupOpenNow() ? "포장 주문으로 바꿨어요 · 영업시간 " + pickupHoursNow() + " 안에서 준비해 드려요"
                           : (pickupSameDayOrderable() ? "포장 주문으로 바꿨어요 · 오늘 오후 픽업을 예약할 수 있어요"
                                                       : "포장 주문으로 바꿨어요 · " + pickupNext().label + "으로 예약돼요"))
        : "배달 주문으로 바꿨어요");
      return;
    }
    var b = e.target.closest("[data-zone]");
    if (b){
      state.zone = b.getAttribute("data-zone");
      save(); renderAll();
      return;
    }
    var sl = e.target.closest("[data-slot]");
    if (sl){
      state.slots[ctxKey()] = sl.getAttribute("data-slot");
      save(); renderAll();
    }
  });

  /* 지난번 주문 그대로 담기 */
  if ($("#reorderBtn")) $("#reorderBtn").addEventListener("click", reorderLast);

  /* 카테고리 */
  $("#catIn").addEventListener("click", function(e){
    var b = e.target.closest("[data-corner]");
    if (b) goCorner(b.getAttribute("data-corner"));
  });
  window.addEventListener("scroll", function(){ if (!$("#viewShop").hidden) markCorner(); }, {passive:true});
  $("#menuList").addEventListener("click", function(e){
    var b = e.target.closest("[data-more]");
    if (!b) return;
    cornerOpen[b.getAttribute("data-more")] = true;
    renderMenu();
  });

  /* 검색 */
  var q = $("#q"), t = null;
  q.addEventListener("input", function(){
    $("#qClear").hidden = !q.value;
    clearTimeout(t);
    t = setTimeout(function(){ state.q = q.value; renderDeals(); renderMenu(); }, 110);
  });
  q.addEventListener("keydown", function(e){ if (e.key === "Enter") q.blur(); });
  $("#qClear").addEventListener("click", function(){
    q.value = ""; state.q = ""; $("#qClear").hidden = true; renderDeals(); renderMenu(); q.focus();
  });

  /* 메뉴 담기 · 수량 · 옵션 열기 — 목록과 상단 행사 카드가 같은 동작 */
  $("#menuList").addEventListener("click", menuTap);
  if ($("#dealSec")) $("#dealSec").addEventListener("click", menuTap);
  if ($("#nightSec")) $("#nightSec").addEventListener("click", menuTap);

  /* 하단 장바구니 바 */
  $("#cartbar").addEventListener("click", openCart);
  $("#callBtn").addEventListener("click", function(){ toast("가게 전화 033-765-1531"); });

  /* 장바구니 화면 */
  $("#cartBody").addEventListener("click", function(e){
    var modeB = e.target.closest("[data-mode]");
    if (modeB){ setMode(modeB.getAttribute("data-mode")); return; }
    var zoneB = e.target.closest("[data-zone]");
    if (zoneB){ state.zone = zoneB.getAttribute("data-zone"); save(); renderAll(); return; }
    var slotB = e.target.closest("[data-slot]");
    if (slotB){ state.slots[ctxKey()] = slotB.getAttribute("data-slot"); save(); renderAll(); return; }
    var fillB = e.target.closest("[data-fillbtn]");
    if (fillB){ add(fillB.getAttribute("data-fillbtn"), 0, 1); return; }
    if (e.target.closest("#reorderCart")){ reorderLast(); return; }
    var inc = e.target.closest("[data-inc]");
    if (inc){ setQty(inc.getAttribute("data-inc"), 1); return; }
    var dec = e.target.closest("[data-dec]");
    if (dec){ setQty(dec.getAttribute("data-dec"), -1); return; }
    var rm = e.target.closest("[data-rm]");
    if (rm){ removeLine(rm.getAttribute("data-rm")); return; }
    if (e.target.closest("#moreBtn")){ showView("shop"); window.scrollTo(0,0); return; }
  });
  $("#cartBack").addEventListener("click", function(){ showView("shop"); renderAll(); });
  $("#toCheckout").addEventListener("click", goCheckout);
  $("#ckBack").addEventListener("click", function(){ openCart(); });

  /* 옵션 시트 */
  $("#optBody").addEventListener("click", function(e){
    var ob = e.target.closest("[data-oi]");
    if (ob){ state.opt.oi = Number(ob.getAttribute("data-oi")); renderOpt(); return; }
    if (e.target.closest("#optMinus")){ if (state.opt.qty > 1) state.opt.qty--; renderOpt(); return; }
    if (e.target.closest("#optPlus")){ if (state.opt.qty < 99) state.opt.qty++; renderOpt(); return; }
  });
  $("#optAdd").addEventListener("click", function(){
    if (!state.opt) return;
    var o = state.opt;
    add(o.pid, o.oi, o.qty);
    closeSheet();
  });
  document.addEventListener("click", function(e){
    var pv = e.target.closest("[data-policy]");
    if (pv){
      openPolicy(pv.getAttribute("data-policy"));
      return;
    }
    var cl = e.target.closest("[data-claim]");
    if (cl){
      var want = cl.getAttribute("data-claim");
      openClaim(want && want !== "1" ? want : "");
      return;
    }
    var c = e.target.closest("[data-close]");
    if (c){
      var which = c.getAttribute("data-close");
      if (which === "claim") closeClaim();
      else if (which === "policy") closePolicy();
      else closeSheet();
    }
  });
  document.addEventListener("keydown", function(e){
    var el = $("#sheetPolicy");
    if (e.key === "Escape" && el && el.classList.contains("open")) closePolicy();
  });
  /* #policy-shipping 같은 주소로 들어오면 그 정책을 바로 펼친다 */
  window.addEventListener("hashchange", openPolicyFromHash);
  openPolicyFromHash();

  /* 사진 접수 */
  var cf = $("#claimFile");
  if (cf) cf.addEventListener("change", function(){ addClaimPhotos(cf.files); });
  $("#claimBody").addEventListener("click", function(e){
    if(!claim || claim.busy || claim.stage!=="form") return;
    var rs = e.target.closest("[data-reason]");
    if (rs && claim){ claim.reason = rs.getAttribute("data-reason"); renderClaim(); return; }
    if (e.target.closest("[data-photo-add]")){
      var f = $("#claimFile");
      if (f) f.click();
      return;
    }
    var del = e.target.closest("[data-photo-del]");
    if (del && claim){ claim.photos.splice(Number(del.getAttribute("data-photo-del")), 1); renderClaim(); return; }
  });
  $("#claimBody").addEventListener("change", function(e){
    if (e.target.id === "claimItem" && claim && !claim.busy && claim.stage==="form"){
      claim.pid = e.target.value;
      if (!claim.manualOrderNo){
        claim.orderNo = "";
        for (var i=0;i<claim.items.length;i++) if (claim.items[i].pid === claim.pid){ claim.orderNo = claim.items[i].orderNo || ""; break; }
        var input = $("#claimOrderNo");
        if (input) input.value = claim.orderNo;
      }
    }
  });
  $("#claimBody").addEventListener("input", function(e){
    if (!claim || claim.busy || claim.stage !== "form") return;
    var t = e.target;
    if (t.id === "claimQty") claim.qty = t.value;
    else if (t.id === "claimOrderNo"){ claim.manualOrderNo = true; claim.orderNo = t.value; }
    else if (t.id === "claimMemo") claim.memo = t.value;
    else if (t.id === "claimName") claim.name = t.value;
    else if (t.id === "claimPhone") claim.phone = t.value;
  });
  $("#claimFoot").addEventListener("click", function(e){
    if (e.target.closest("#claimSend")) sendClaim();
    else if (e.target.closest("#claimRecover")) recoverClaim();
  });

  /* 결제 · 로그인 */
  $("#payBtn").addEventListener("click", pay);
  $("#ckBody").addEventListener("click", function(e){
    var gateB = e.target.closest("[data-gate]");
    if (gateB){
      var gf = state.form, gi = $("#ckGate");
      gf.gate = (gf.gate === GATE_NONE) ? "" : GATE_NONE;      /* 다시 누르면 지워진다 */
      if (gi) gi.value = gf.gate;
      var on = gf.gate === GATE_NONE;
      gateB.classList.toggle("on", on);
      gateB.setAttribute("aria-pressed", on ? "true" : "false");
      return;
    }
    var payB = e.target.closest("[data-pay]");
    if (payB){
      state.form.pay = (CARD_PAYMENT_ENABLED && !businessCheckout() && payB.getAttribute("data-pay") === "card") ? "card" : PAY_ONLY;
      renderCheckout(); return;
    }
    var rcB = e.target.closest("[data-rcpt]");
    if (rcB){
      if (businessCheckout()) return;
      state.form.receiptType = rcB.getAttribute("data-rcpt");
      if (state.form.receiptType === "none") state.form.receiptNo = "";
      renderCheckout();
      return;
    }
    var modeB = e.target.closest("[data-mode]");
    if (modeB){ setMode(modeB.getAttribute("data-mode")); renderCheckout(); return; }
    var zoneB = e.target.closest("[data-zone]");
    if (zoneB){ state.zone = zoneB.getAttribute("data-zone"); save(); renderAll(); return; }
    var slotB = e.target.closest("[data-slot]");
    if (slotB){ state.slots[ctxKey()] = slotB.getAttribute("data-slot"); save(); renderCheckout(); return; }
    if (e.target.closest("#loadRecent")){ applyRecent(); renderCheckout(); toast("최근 주문 정보로 채웠어요"); return; }
  });

  document.addEventListener("keydown", function(e){
    if (e.key === "Escape"){ closeSheet(); closeClaim(); }
  });
}

/* ────────────────────────────────────────────────
   16. 시작
   ──────────────────────────────────────────────── */
function showSourceNotice(){
  var src = window.HunineSource, banner = document.getElementById("sourceNotice");
  if (!src || !src.notice || !banner) return;
  var day = src.notice.effective;
  document.getElementById("sourceNoticeWhen").textContent =
    "주문 유입 경로 집계 · " + Number(day.slice(5,7)) + "월 " + Number(day.slice(8)) + "일 시행";
  banner.hidden = false;
  // 시행 전에는 기기 시계와 무관하게 표시한다. 시행 후에도 하단 처리방침에 공지가 남는다.
  src.capture().then(function(){ if (src.current() !== undefined) banner.hidden = true; }).catch(function(){});
}
function init(){
  try { showSourceNotice(); } catch(e){}
  var maintenanceNotice = $("#maintenanceNotice");
  if (pauseExtendsToday() && orderPaused()) maintenanceNotice.showModal();
  load();
  // 일요일 픽업 회차에는 첫 방문부터 포장 시간을 보여 준다. 담아둔 주문의 수령 방법은 유지한다.
  var nowStamp = koreanStamp();
  if (!state.cart.length && nowStamp >= DANGU1219_FROM && nowStamp < "2026-12-20 21:00" && weekendDeliveryOff()) state.mode = "pickup";
  loadCatalog();
  loadOrders();
  loadRecent();
  applyRecent();
  renderCats();
  renderMode();
  renderDeals();
  renderMenu();
  renderGradeGuide();
  renderClaimBadge();
  renderBar();
  renderCart();
  renderOrderStrip();
  renderReorder();
  bind();
  PurchaseWait.bind();
  /* 토스페이먼츠 결제창에서 돌아온 화면이면 그 안내를 보여 준다 */
  tossReturn();
  renderPauseScreen();
  setInterval(renderPauseScreen, 5000);
  document.addEventListener("visibilitychange", function(){ if (!document.hidden) renderPauseScreen(); });
  /* 사장님 페이지에서 가격·품절·주문 상태를 바꾸면 이 화면도 바로 바뀜 */
  window.addEventListener("storage", function(e){
    if (!e.key) return;
    if (e.key === CATALOG_KEY){
      loadCatalog(); renderAll();
    } else if (e.key === ORDERS_KEY){
      loadOrders(); renderOrderStrip();
      if (state.view === "done" && state.order) showDone(state.order);
    } else if (e.key === CLAIM_RECEIPTS){
      renderClaimBadge();
      if (state.view === "cart") renderCart();
      if (state.view === "checkout") renderCheckout();
    }
  });
  /* 다른 기기의 사장님·손님 화면과 공용 DB로 맞추기 (5초마다) */
  syncStart();
  /* 화면을 켜 둔 채 낮 12시를 넘기면 배달 안내를 자동으로 바꾼다 */
  var wasSundaySale = sundayPickupSaleOn(), wasSundayRestrictions = sundayRestrictionsOn(), wasClosed = deliveryClosed(), wasPickupOpen = pickupOpenNow(), wasPickupSameDay = pickupSameDayOrderable(), wasSaleStarted = saleStarted(), wasDay = todayStr(), wasPaused = orderPaused(), wasClear = clearanceKey(), wasDelivPaused = deliveryPaused();
  var wasBusinessCutoff = businessCutoffPassed();
  setInterval(function(){ var dt = $("#dealTimer"); if (dt) dt.textContent = dealTimerText(); var nt = $("#nightTimer"); if (nt) nt.textContent = dealTimerText(); }, 30000);
  setInterval(function(){
    var c = deliveryClosed(), po = pickupOpenNow(), psd = pickupSameDayOrderable();
    if (wasBusinessCutoff !== businessCutoffPassed()) { wasBusinessCutoff = businessCutoffPassed(); if (businessDelivery()) renderAll(); }
    if (sundayPickupSaleOn() !== wasSundaySale || sundayRestrictionsOn() !== wasSundayRestrictions){
      wasSundaySale = sundayPickupSaleOn(); wasSundayRestrictions = sundayRestrictionsOn();
      renderAll();
    }
    /* 자정이 지나면(endsOnDate 특가 종료·새 행사 시작) 목록을 다시 그린다 */
    if (saleStarted() !== wasSaleStarted || todayStr() !== wasDay){
      wasSaleStarted = saleStarted();
      wasDay = todayStr();
      renderCats();
      renderAll();
    }
    /* 떨이 시작·끝 시각이 되면 가격·포장 전용 표시를 다시 그린다 */
    var ck = clearanceKey();
    if (ck !== wasClear){
      wasClear = ck;
      renderAll();
    }
    var dz = deliveryPaused();
    if (dz !== wasDelivPaused){
      wasDelivPaused = dz;
      renderAll();
      if (state.mode === "delivery") toast(dz ? delivPauseMsg() : pauseUntilSubject() + " 됐어요 · 지금부터 다시 배달 주문할 수 있어요");
    }
    var pz = orderPaused();
    if (pz !== wasPaused){
      wasPaused = pz;
      if (!pz && (earlyOpenToday() || todayStr() === "2026-12-17")) pullCatalog().then(PurchaseWait.refresh);
      if (!pz && maintenanceNotice.open) maintenanceNotice.close();
      renderAll();
      toast(pz ? orderPauseMsg() : pauseUntilSubject() + " 됐어요 · 지금부터 다시 주문할 수 있어요");
    }
    if (c === wasClosed && po === wasPickupOpen && psd === wasPickupSameDay) return;
    var startedTodayPickup = psd && !wasPickupSameDay;
    var endedTodayPickup = wasPickupSameDay && !psd;
    wasClosed = c; wasPickupOpen = po; wasPickupSameDay = psd;
    renderAll();
    if (c && state.mode === "delivery" && !businessDelivery()) toast(deliveryCutoffLabel() + "가 지나 오늘 배달이 마감됐어요 · 포장은 " + (pickupOpenNow() ? pickupHoursNow() + " 안에서 가능해요" : (pickupSameDayOrderable() ? "오늘 오후 픽업 예약이 가능해요" : pickupNext().when + "부터 가능해요")));
    if (state.mode === "pickup" && startedTodayPickup) toast("오늘 픽업 주문 접수가 시작됐어요 · 오늘 오후 픽업을 선택할 수 있어요");
    else if (state.mode === "pickup" && endedTodayPickup) toast("오늘 픽업 주문이 마감됐어요 · " + pickupNext().label + "으로 예약돼요");
  }, 30000);
}

/* 단구점 고객 진열. 대표 상품 다음에는 같은 종류와 규격을 모아 보여 준다. */
(function(){
  var top = [
    "strawberry-schi-500-1220", "strawberry-nonsan-35-1220", "strawberry-chungju-35-1222",
    "redhyang-3kg-11-1209", "gyeongsan-fuji-3kg-1219", "yanggu-apple-2kg-1216"
  ];
  // 채소 탭과 전체 목록에서 소포장부터 대용량까지 같은 품목을 붙여 둔다.
  var vegetables = [
    /양배추/, /적채/, /알배기/, /^배추/, /양상추/, /^상추/, /깻잎/, /청경채/,
    /시금치|남해초/, /쑥갓/, /청갓/, /브로콜리/,
    /대파|관파/, /쪽파/, /부추/, /양파/, /깐마늘/, /마늘쫑/,
    /오이/, /애호박/, /단호박/, /가지/,
    /청양고추/, /꽈리고추/, /피망/, /^파프리카/, /빨간 *파프리카/, /노란 *파프리카/,
    /팽이/, /새송이/, /느타리/,
    /감자/, /고구마/, /당근/, /^무$/, /알타리/, /콜라비/, /장마|병마/,
    /콩나물|곱슬이/, /숙주/,
    /^강릉두부$/, /강릉두부 국산/, /초당두부/, /심해 두부/, /해천수 두부/, /순두부/,
    /도토리묵/, /미역줄기/
  ];
  function vegetableRank(p){
    var group = vegetables.findIndex(function(re){return re.test(p.name);});
    var unit = p.unit || "";
    var weight = unit.match(/([0-9.]+)\s*(kg|g)/i);
    var grams = weight ? Number(weight[1]) * (weight[2].toLowerCase() === "kg" ? 1000 : 1) : 0;
    var size = /박스|상자/.test(unit) ? 99999 : Math.min(grams,99998);
    return 101 + (group < 0 ? vegetables.length : group) + size / 100000;
  }
  function rank(p){
    var i = top.indexOf(p.id);
    if (i >= 0) return i;
    var name = p.name;
    if (!p.cats.includes("fruit") && !/자몽|용과/.test(name)) return p.cats.includes("veg") ? vegetableRank(p) : 100;
    if (/딸기|킹스베리/.test(name)) return 10;
    if (/귤|한라봉|레드향|천혜향|황금향|홍매향/.test(name)) return 20;
    if (/사과/.test(name)) return 30;
    if (/신고배|추황배/.test(name)) return 31;
    var imports = [/체리/,/바나나/,/아보카도/,/파인애플/,/망고/,/용과/,/레몬/,/오렌지/,/자몽/,/석류/];
    var kind = imports.findIndex(function(re){return re.test(name);});
    if (kind >= 0) return 40 + kind;
    if (/칠레|페루|미국|베트남|필리핀|수입/.test(p.origin || "")) return 50;
    if (/단감|반시|대봉감|감말랭이/.test(name)) return 60;
    if (/샤인|포도/.test(name)) return 61;
    if (/키위|참다래/.test(name)) return 62;
    return 70;
  }
  PRODUCTS.sort(function(a,b){return rank(a)-rank(b);});
})();

try { window.HunineSource.capture(); } catch(e){}
init();
if (typeof Business !== "undefined") Business.mountCustomer(renderAll);
if (typeof Member !== "undefined") Member.mount(function(){
  if (state.view === "cart") renderCart();
  else if (state.view === "checkout"){ if (!checkingStock && !sendingOrder) renderCheckout(); }
  else renderAll();
});
