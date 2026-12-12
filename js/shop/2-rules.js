/* shop/2-rules.js — 가격·떨이·등급·포장만·마감/점검 시간 규칙
   shop 화면 코드를 나눈 2/6번째 파일. 모두 전역 함수이고, HTML 에서 1→6 순서로 불러온다. */
/* ── 사장님 페이지가 고친 상품 정보 반영 ── */
function catItems(){
  try { var d = JSON.parse(localStorage.getItem(CATALOG_KEY) || "{}"); return (d && d.items) || {}; }
  catch(e){ return {}; }
}
function loadCatalog(){ state.catalog = catItems(); }

/* ── 시간 정해 둔 떨이 ── 정한 시간(한국 시간) 동안만 가격·등급을 바꾼다. 사장님 페이지에서 고친 값보다 우선한다.
   grade:"C" 이면 기존 C급 규칙대로 '매장 포장만(배달 불가)'이 된다. 시간이 지나면 저절로 원래대로 돌아간다. */
/* 쓰는 법: "상품id": {from:"2026-11-27 15:00", to:"2026-11-27 20:00", price:9900, grade:"C", comment:"…"}
   (지난 떨이는 끝나면 지운다 — 11/27 딸기 3×4 떨이 정리함) */
/* pickupOnly: 매장 포장만 · deal: 오늘의 행사에 노출 · maxQty: 1주문 최대 수량 · flag: 행사 카드 표시 · was: 원래 가격(줄 긋기)
   comment: 행사 안내 문구 (픽업 전용 타임세일이면 오늘의 행사 위에 '⏰ 문구' 로, 마감 시각은 to 로 센다)
   지난 행사(11/30 타임세일 · 12/4 행사)는 2026-12-12 정리했다. 날짜가 지난 줄은 남겨 두지 않는다. */
var CLEARANCE = {
};
/* 지금 진행 중인 '픽업 전용 타임세일'(CLEARANCE 에 시간을 정해 둔 pickupOnly 줄)만 센다.
   사장님 페이지에서 '포장만'으로 바꾼 상품은 타임세일이 아니므로 마감 시계·안내 문구를 띄우지 않는다. */
function activeTimesales(){
  var now = kstStamp();
  return Object.keys(CLEARANCE).map(function(id){ return CLEARANCE[id]; })
    .filter(function(c){ return c && c.pickupOnly && now >= c.from && now < c.to; });
}
function timesaleOn(){ return activeTimesales().length > 0; }
function timesaleNote(){
  var l = activeTimesales();
  for (var i = 0; i < l.length; i++) if (l[i].comment) return l[i].comment;
  return "";
}
/* 진행 중인 타임세일 중 가장 먼저 끝나는 시각 (ms) · 없으면 0 */
function timesaleEndMs(){
  return activeTimesales().reduce(function(m, c){
    var t = Date.parse(String(c.to).replace(" ", "T") + ":00+09:00");
    return (isFinite(t) && (!m || t < m)) ? t : m;
  }, 0);
}
function kstStamp(){ var d = kstDate(); return d.getFullYear() + "-" + pad2(d.getMonth()+1) + "-" + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()); }
function clearanceOf(id){
  var p = byId(id);
  if (p && ov(id).pickupOnly === true) return {price:singlePrice(p, ov(p.id)), pickupOnly:true};
  var c = CLEARANCE[id];
  if (!c) return null;
  var now = kstStamp();
  return (now >= c.from && now < c.to) ? c : null;
}
function clearanceKey(){ return Object.keys(CLEARANCE).filter(clearanceOf).join(","); }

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
function priceOf(p, oi){
  var d = deliveryPriceOf(p, oi);
  if (state.mode === "pickup"){
    var pk = pickupDealOf(p, oi);
    if (pk !== null) return pk;
  }
  return d;
}
function hasPickupDeal(p){
  if (!p) return false;
  if (!p.opts) return pickupDealOf(p, 0) !== null;
  for (var i=0;i<p.opts.length;i++) if (productAvailable(p.opts[i]) && pickupDealOf(p, i) !== null) return true;
  return false;
}
/* 목록·행사 카드 가격 아래 한 줄 — 배달 중엔 '포장하면 ○원', 포장 중엔 '배달가 ○원 → 포장가' */
function pickupTagHtml(p){
  if (!hasPickupDeal(p) || isSold(p)) return "";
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
    if (pk !== null) s += (deliveryPriceOf(p, l.oi) - pk) * l.qty;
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
    + '<p>C급 떨이·픽업 전용 특가 상품이라 매장에서 받아 가실 수 있어요. 아래 버튼으로 포장으로 바꾸면 최소주문 없이 바로 주문돼요.<br>'
    + '배달로 받으시려면 장바구니에서 빼 주세요.</p>'
    + '<button data-mode="pickup">🏪 포장으로 변경하기</button></div>';
}


function stockBadgeHtml(p){
  if (isSold(p)) return "";
  var s = stockOf(p);
  if (s === null || (s > 5 && ov(p.id).pickupOnly !== true)) return "";
  var unit = unitWord(p);
  return '<span class="stockb' + (s <= 2 ? '' : ' soon') + '">오늘 ' + s + unit + ' 남음</span>';
}

/* ── 낮 12시 마감 (한국 시간 Asia/Seoul 기준, 기기 시간대와 무관) ── */
function kstDate(){
  var d = new Date();
  return new Date(d.getTime() + d.getTimezoneOffset() * 60000 + 9 * 3600000);
}
function deliveryClosed(){ return kstDate().getHours() >= 12; }
/* 오후 8시~9시(한국 시간)는 사장님이 내일 팔 상품 가격을 고치는 시간 — 배달·포장 모두 주문을 받지 않는다 (2026-11-27 사장님 지시).
   9시가 되면 바뀐 가격으로 다시 주문을 받는다.
   하루만 9시 30분까지 늘려야 하면 PAUSE_EXTEND_DAY 에 그날 날짜("2026-11-27" 꼴)를 넣는다 (지난 연장일은 끝나면 "" 로 비운다). */
var ORDER_PAUSE_FROM_H = 20, ORDER_PAUSE_TO_H = 21;
var PAUSE_EXTEND_DAY = "";
function pauseExtendsToday(){ return !!PAUSE_EXTEND_DAY && todayStr() === PAUSE_EXTEND_DAY; }
function orderPauseToMin(){ return pauseExtendsToday() ? 21*60 + 30 : ORDER_PAUSE_TO_H*60; }
function orderPaused(){ var d = kstDate(), m = d.getHours()*60 + d.getMinutes(); return m >= ORDER_PAUSE_FROM_H*60 && m < orderPauseToMin(); }
/* 안내 문구는 실제로 막혀 있는 시각을 그대로 쓴다 (오늘만 9시 30분) */
function pauseUntilText(){ return pauseExtendsToday() ? "오후 9시 30분" : "오후 9시"; }
function pauseUntilSubject(){ return pauseExtendsToday() ? "오후 9시 30분이" : "오후 9시가"; }
function orderPauseRange(){ return pauseExtendsToday() ? "오후 8시~9시 30분" : "오후 8시~9시"; }
function delivPauseRange(){ return pauseExtendsToday() ? "오후 6시~9시 30분" : "오후 6시~9시"; }
/* 받침에 맞는 조사 — 9시(는) / 9시 30분(은) */
function pauseRangeParticle(){ return pauseExtendsToday() ? "은" : "는"; }
function orderPauseMsg(){ return orderPauseRange() + pauseRangeParticle() + " 내일 상품 준비 시간이라 주문을 잠시 쉬어요 · " + pauseUntilText() + "부터 다시 주문할 수 있어요"; }
/* 오후 6시~9시는 배달 주문을 받지 않는다 — 사장님이 재고를 확인하고 9시에 새 상품·가격을 올린다 (2026-11-27 사장님 지시: "재고가 안 맞을 가능성이 높아").
   포장은 평소대로(오후 8시까지), 8시~9시는 위의 전체 주문 쉼이 함께 걸린다. */
var DELIV_PAUSE_FROM_H = 18, DELIV_PAUSE_TO_H = 21;
function delivPauseToMin(){ return pauseExtendsToday() ? 21*60 + 30 : DELIV_PAUSE_TO_H*60; }
/* 배달 주문이 너무 몰린 날 하루만 배달 접수를 막을 때 그날 날짜("2026-12-03" 꼴)를 넣는다 · 오후 9시에 저절로 풀린다 · 평소엔 "" */
var DELIVERY_STOP_DAY = "";
function emergencyDeliveryPaused(){ return !!DELIVERY_STOP_DAY && todayStr() === DELIVERY_STOP_DAY && kstMin() < 21*60; }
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
  return "오늘 당일 배달은 낮 12시에 마감되었어요. 지금 주문하시면 " + nextDeliveryMorningWord() + " 오전 배송으로 접수됩니다. ("
    + (pickupOpenNow() ? "매장 포장은 " + pickupHoursNow() + " 안에서 지금도 가능해요"
                       : "매장 포장은 영업시간 " + pickupHoursNow() + "에 가능해요") + ")";
}
function deliveryClosedBannerHtml(){
  return '<div class="banner closed" id="closedBanner">'
    + '<b><span class="bn-ico">⏰</span>오늘 배달은 낮 12시에 마감됐어요</b>'
    + '<small>' + closedMsg() + '</small>'
    + '<div class="chips"><button data-mode="pickup">🏪 포장으로 바꾸기</button></div></div>';
}
function deliveryClosedNote(pad){
  return '<div class="banner closed" style="margin:' + (pad ? '12px 0 0' : '10px 16px 0') + '">'
    + '<b><span class="bn-ico">⏰</span>낮 12시 마감 · ' + nextDeliveryMorningWord() + ' 오전 배송으로 접수돼요</b>'
    + '<small>' + closedMsg() + '</small>'
    + '<div class="chips"><button data-mode="pickup">🏪 포장으로 바꾸기</button></div></div>';
}
/* 당일 픽업 주문 접수 시간(08:00~20:00) 밖일 때의 안내 */
function pickupClosedText(){
  return "오늘 픽업 주문은 " + pickupOrderHoursAt(0) + " 접수돼요. 지금 주문하시면 " + pickupNext().when + " 이후에 가져가실 수 있어요.";
}
function pickupClosedBannerHtml(){
  return '<div class="banner closed" id="pickupClosedBanner">'
    + '<b><span class="bn-ico">⏰</span>오늘 픽업 주문 접수 시간 · ' + pickupOrderHoursAt(0) + '</b>'
    + '<small>' + pickupClosedText() + '</small></div>';
}
function pickupClosedNote(pad){
  return '<div class="banner closed" style="margin:' + (pad ? '12px 0 0' : '10px 16px 0') + '">'
    + '<b><span class="bn-ico">⏰</span>오늘 픽업 주문 접수 시간 · ' + pickupOrderHoursAt(0) + '</b>'
    + '<small>' + pickupClosedText() + '</small></div>';
}
