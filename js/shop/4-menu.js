/* shop/4-menu.js — 금액 계산·최소주문, 배달/포장 탭, 메뉴 목록, 오늘의 행사, 담기, 장바구니 바
   shop 화면 코드를 나눈 4/6번째 파일. 모두 전역 함수이고, HTML 에서 1→6 순서로 불러온다. */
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

function remaining(){
  var appleGap = appleRequirement().gap;
  if (state.mode === "pickup") return appleGap;
  return Math.max(deliveryRequirements().gap, appleGap);
}
function meetMin(){
  /* 사과 10kg 특가를 담았으면 배달·포장 모두 다른 상품 30,000원 이상이어야 한다 */
  if (appleRequirement().gap) return false;
  if (state.mode === "pickup") return true;
  var req = deliveryRequirements();
  return req.gap === 0;
}
/* 주문 버튼이 잠긴 이유 (장바구니·주문서 공용) — 없으면 빈 문자열 */
function blockReason(){
  if (orderPaused()) return pauseUntilText() + "부터 주문할 수 있어요";
  if (state.mode === "delivery" && deliveryPaused()) return "배달 주문은 " + pauseUntilText() + "부터 가능해요";
  if (state.mode === "delivery" && weekendDeliveryOff()) return "배달 주문은 일요일 밤 9시부터 월요일 오전 예약으로 받아요 · 포장은 가능해요";
  var issue = cartStockIssue();
  if (issue) return issue;
  var ap = appleRequirement();
  if (ap.gap) return "다른 상품 " + money(ap.gap) + "원 더 담아 주세요";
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
  /* 포장(픽업)은 최소주문이 따로 없다 — 사과 10kg 조건만 appleDealNoticeHtml() 이 안내한다 */
  if (state.mode === "pickup") return "";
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
    localStorage.setItem(KEY, JSON.stringify({cart: state.cart, mode: state.mode, zone: state.zone, slots: state.slots}));
  } catch(e){}
}
/* 옵션 상품을 따로 나눈 경우 — 예전 장바구니·지난 주문의 (상품, 옵션 번호)를 새 상품으로 옮긴다
   딸기(2026-11-25) · 안동 부사사과 15개/10kg/A급 10kg(2026-11-26) */
var LEGACY_SPLITS = {
  strawberry: ["strawberry-4x5", "strawberry-3x5", "strawberry-3x4"],
  apple: ["apple-15", "apple-10kg", "apple-a-10kg"]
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
      if (d && d.slots && typeof d.slots === "object") state.slots = d.slots;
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
  $$("#modeTabs button").forEach(function(b){
    var on = b.getAttribute("data-mode") === state.mode;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  var el = $("#modeBanner");
  if (state.mode === "pickup") {
    el.innerHTML = (pickupSameDayOrderable() ? '' : pickupClosedBannerHtml())
      + '<div class="banner pick">'
      + '<b><span class="bn-ico">🏪</span>매장 포장 · 최소주문 없음</b>'
      + '<small>단구로 398 상가동 101호 · 포장 가능 ' + pickupHoursNow() + ' · 준비되면 바로 받아 가세요</small>'
      + slotBoxHtml(true)
      + '</div>';
  } else {
    var sunNote = (isSundayKst() && !sundayNightOpen()) || (kstWeekday() === 6 && deliveryClosed());
    el.innerHTML = (deliveryPaused() ? '' : (sundayNightOpen() ? sundayNightBannerHtml() : (sunNote ? sundayBannerHtml() : (deliveryClosed() ? deliveryClosedBannerHtml() : ''))))
      + '<div class="banner deliv">'
      + '<b><span class="bn-ico">🛵</span>무료배달 최소주문</b>'
      + '<small>원주 시내 30,000원 이상 · 기업·태장·우산·흥업면 50,000원 이상 · 계란 금액 제외 · 낮 12시 마감 · 일요일 배달 쉼</small>'
      + '<div class="chips">'
      +   '<button data-zone="city"' + (state.zone === "city" ? ' class="on"' : '') + '>원주 시내권 <em>3만원 이상</em></button>'
      +   '<button data-zone="outer"' + (state.zone === "outer" ? ' class="on"' : '') + '>기업·태장·우산동·흥업면 <em>5만원 이상</em></button>'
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
function matches(p){
  if (isSold(p)) return false;
  if (state.filter !== "all" && p.cats.indexOf(state.filter) < 0
      && !(state.filter === "deal" && clearanceOf(p.id) && clearanceOf(p.id).deal)) return false;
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
function renderCats(){
  var h = "";
  for (var i=0;i<CATS.length;i++){
    var c = CATS[i];
    if (!productAvailable(c)) continue;
    h += '<button data-cat="' + c.key + '"' + (state.filter===c.key ? ' class="on"' : '') + '>' + c.label + '</button>';
  }
  $("#catIn").innerHTML = h;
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
function rowHtml(p){
  var sold = isSold(p);
  var egg = isEggProduct(p);
  var badges = gradeChipHtml(p);
  var clb = clearanceOf(p.id);
  var bs = ((clb && clb.badges) || p.badges || []).slice(0, 2);
  for (var i=0;i<bs.length;i++) badges += '<span class="bdg ' + bs[i][1] + '">' + bs[i][0] + '</span>';
  var meta = (p.origin ? esc(p.origin) + " · " : "") + esc(p.unit);
  if (p.opts) meta += " · 옵션 " + p.opts.filter(productAvailable).length + "가지";
  var price = p.opts
    ? money(fromPrice(p)) + '원<span class="from">부터</span>'
    : money(priceOf(p, 0)) + '원';
  if (clb && clb.was && !p.opts) price = '<s class="was">' + money(clb.was) + '원</s> ' + price;
  var cmt = commentOf(p);
  return '<article class="mrow' + (sold ? ' sold' : '') + '" data-id="' + p.id + '">'
    + '<div class="mleft">'
    +   (badges ? '<div class="mbadges">' + badges + '</div>' : '')
    +   '<h3>' + esc(p.name) + '</h3>'
    +   '<p class="mdesc">' + meta + '</p>'
    +   ((egg || p.id === STRAWBERRY_BOX || p.id === APPLE_DEAL_ID) && (egg || p.desc)
          ? '<p class="mdesc">' + esc(egg ? EGG_MIN_NOTE : p.desc) + '</p>' : '')
    +   (isPickupOnly(p, 0) ? '<p class="mdesc">🏪 ' + pickupOnlyWhy(p, 0) + '</p>' : '')
    +   '<div class="mprice">' + price + stockBadgeHtml(p) + '</div>'
    +   pickupTagHtml(p)
    +   (sold ? '' : (p.tip ? '<p class="tip">💡 ' + esc(p.tip) + '</p>' : ''))
    +   (cmt ? '<div class="cmt">💬 사장님 · ' + esc(cmt) + '</div>' : '')
    + '</div>'
    + '<div class="mright">'
    +   '<div class="mimg">' + thumb(p) + (sold ? '<span class="soldtag">품절</span>' : '')
    +     (!sold && p.opts && qtyOf(p.id) ? '<span class="mcnt">' + qtyOf(p.id) + '</span>' : '') + '</div>'
    +   (sold ? '<button class="madd sold" disabled aria-label="' + esc(p.name) + ' 품절">품절</button>' : rowAction(p))
    + '</div>'
    + '</article>';
}
function renderReorder(){
  var btn = $("#reorderBtn"), o = lastOrder();
  if (!btn) return;
  if (!o || !o.items || !o.items.length){ btn.hidden = true; return; }
  btn.hidden = false;
  btn.innerHTML = '🔁 지난번 시킨 거 그대로 담기 <span style="font-weight:800;color:#159C97">(' + o.items.length + '종)</span>';
}
function renderMenu(){
  var list = PRODUCTS.filter(matches);
  var h = "";
  for (var i=0;i<list.length;i++) h += rowHtml(list[i]);
  $("#menuList").innerHTML = h;
  $("#empty").hidden = list.length > 0;
  var cat = null;
  for (var k=0;k<CATS.length;k++) if (CATS[k].key === state.filter) cat = CATS[k];
  $("#menuTitle").textContent = state.q ? "‘" + state.q + "’ 검색 결과" : (cat ? cat.title : "오늘 입고 상품");
  $("#menuCount").textContent = list.length + "개 상품";
}

/* ── 오늘의 행사 (메뉴 목록 위 가로 카드) ─────────
   행사(cats:deal) 품목을 사진·가격이 크게 보이는 카드로 먼저 보여 준다.
   검색 중이거나 다른 카테고리를 골랐을 때는 메뉴 목록에 집중하도록 숨긴다. */
function dealProducts(){
  var list = PRODUCTS.filter(function(p){
    var cl = clearanceOf(p.id);
    return !isSold(p) && (p.cats.indexOf("deal") > -1 || (cl && cl.deal));
  });
  /* 시간 정해 둔 픽업 특가를 맨 앞으로 */
  var ts = list.filter(function(p){ var c = clearanceOf(p.id); return c && c.deal; });
  return ts.concat(list.filter(function(p){ return ts.indexOf(p) < 0; }));
}
function dealCardHtml(p){
  var q = qtyOf(p.id);
  var price = p.opts
    ? money(fromPrice(p)) + '원<span class="from">부터</span>'
    : money(priceOf(p, 0)) + '원';
  var dcl = clearanceOf(p.id);
  var flag = (dcl && dcl.flag) ? dcl.flag : ((p.badges && p.badges[0]) ? p.badges[0][0] : "행사");
  if (dcl && dcl.was && !p.opts) price = '<s class="was">' + money(dcl.was) + '원</s>' + price;
  var lastDay = p.endsOnDate && p.endsOnDate === todayStr();
  return '<article class="dcard" data-id="' + p.id + '">'
    + '<div class="dimg">' + thumb(p)
    +   '<span class="dflag">' + esc(flag) + '</span>'
    +   (lastDay ? '<span class="dlast">오늘까지</span>' : '')
    +   (q ? '<span class="dcnt">' + q + '</span>' : '') + '</div>'
    + '<div class="dt"><h3>' + esc(p.name) + '</h3>'
    +   '<p>' + esc((p.origin ? p.origin + " · " : "") + p.unit) + '</p>'
    +   (dcl && dcl.pickupOnly ? '<p>🏪 픽업 전용</p>' : '')
    +   '<div class="dprice">' + price + (dcl && dcl.pickupOnly ? stockBadgeHtml(p) : '') + '</div>' + pickupTagHtml(p) + '</div>'
    + '<div class="dact">' + rowAction(p) + '</div>'
    + '</article>';
}
function renderDeals(){
  var sec = $("#dealSec");
  if (!sec) return;
  if (state.q.trim() || state.filter !== "all"){ sec.hidden = true; sec.innerHTML = ""; return; }
  var list = dealProducts().filter(function(p){ return !isSold(p); });
  if (!list.length){ sec.hidden = true; sec.innerHTML = ""; return; }
  var endsToday = timesaleOn() || list.some(function(p){ return p.endsOnDate && p.endsOnDate === todayStr(); });
  var h = '<div class="dh"><h2>🔥 오늘의 행사</h2><span>' + list.length + '개 · 오늘만 이 가격</span>'
        + (endsToday ? '<em class="dtimer" id="dealTimer">' + dealTimerText() + '</em>' : '')
        + '</div>'
        + (timesaleNote() ? '<p class="tsnote">⏰ ' + esc(timesaleNote()) + '</p>' : '')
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
    var endMs = timesaleEndMs();
    if (endMs > Date.now()) left = endMs - Date.now();
  }
  var hh = Math.floor(left / 3600000), mm = Math.floor(left % 3600000 / 60000);
  return "⏰ 마감까지 " + (hh ? hh + "시간 " : "") + mm + "분";
}

/* ────────────────────────────────────────────────
   8. 담기 · 수량
   ──────────────────────────────────────────────── */
function add(pid, oi, qty){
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
    ? nm + (clearanceOf(p.id) && clearanceOf(p.id).pickupOnly ? " · 픽업 전용 특가라 배달이 안 돼요 (매장 포장만)" : " · C급이라 배달이 안 돼요 (매장 포장만)")
    : nm + " 담았어요");
}
function setQty(key, delta){
  for (var i=0;i<state.cart.length;i++){
    var l = state.cart[i];
    if (lineKey(l) === key){
      var stockIssue = delta > 0 && stockLimitIssue(byId(l.pid), delta);
      if (stockIssue){
        toast(stockIssue);
        return;
      }
      var qtyIssue = delta > 0 && maxQtyIssue(byId(l.pid), delta);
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
function renderBar(){
  var n = count();
  var show = n > 0 && state.view === "shop";
  var bar = $("#cartbar");
  bar.hidden = !show;
  document.body.classList.toggle("hasbar", show);
  if (!show) return;
  $("#cbBadge").textContent = n;
  $("#cbAmt").textContent = money(payable()) + "원";
}
