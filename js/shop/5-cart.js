/* shop/5-cart.js — 장바구니 화면, 옵션 시트, 사진 접수, 약관 모달, 화면 전환, 점검 화면
   shop 화면 코드를 나눈 5/6번째 파일. 모두 전역 함수이고, HTML 에서 1→6 순서로 불러온다. */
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
    + '<button data-zone="outer"' + (state.zone==="outer" ? ' class="on"' : '') + '>기업·태장·우산동·흥업면 <em>5만원 이상</em></button>'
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
    +   '<div class="pr"><b>' + money(linePrice(l) * l.qty) + '원</b>'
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

function loadClaims(){
  try { var d = JSON.parse(localStorage.getItem(CLAIM_KEY) || "[]"); return Array.isArray(d) ? d : []; }
  catch(e){ return []; }
}
function saveClaims(list){
  list = list.slice(0, 12);
  try { localStorage.setItem(CLAIM_KEY, JSON.stringify(list)); return true; } catch(e){}
  /* 사진 때문에 저장 공간이 모자라면 오래된 접수부터 사진을 줄여 다시 시도 */
  for (var i=list.length-1;i>0;i--){
    list[i].photos = (list[i].photos || []).slice(0,1);
    try { localStorage.setItem(CLAIM_KEY, JSON.stringify(list)); return true; } catch(e2){}
  }
  return false;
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
    + '<div class="gb-t"><b>수령 당일 이상 시 사진 접수 · 확인 후 보상</b>'
    + '<small>사진 한 장 올려 주시면 사장님이 확인하고 부분환불·교환으로 보상해 드려요 · 문의 033-765-1531</small>'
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
  h += '</ul><p class="gg-note">등급은 크기·모양 기준이에요. 어느 등급이든 맛은 사장님이 확인하고 보내 드리고, 이상하면 수령 당일 사진 접수로 보상해 드려요.</p></div>';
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
function reqChipsHtml(){
  var list = state.mode === "pickup" ? reqPickupChips() : REQ_DELIVERY, h = '<div class="reqchips">';
  for (var i=0;i<list.length;i++){
    var t = list[i], on = state.form.memo.indexOf(t) > -1;
    h += '<button class="' + (on ? 'on' : '') + '" data-req="' + esc(t) + '">' + esc(t) + '</button>';
  }
  return h + '</div>';
}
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
      ? "🏪 단구로 398 상가동 101호에서 받아 가세요 · 최소주문 없음<br>🕒 포장 가능 " + pickupHoursNow()
      : (state.zone === "city" ? "🛵 원주 시내권 · 30,000원 이상 무료배달 · 계란 금액 제외" : "🚛 기업·태장·우산동·흥업면 · 50,000원 이상 무료배달 · 계란 금액 제외")) + '</p>';
  if (state.mode === "delivery"){
    h += zoneChipsHtml();
    if (deliveryPaused()) h += deliveryPauseBannerHtml(false);
    else if (deliveryClosed()) h += deliveryClosedNote(false);
  }
  h += appleDealNoticeHtml();
  h += pickupOnlyCardHtml();
  h += pickupSavingCardHtml();
  h += slotBoxHtml();
  h += '<div class="cartlist">';
  for (var i=0;i<state.cart.length;i++) h += cartRowHtml(state.cart[i]);
  h += '</div>';
  h += '<button class="morebtn" id="moreBtn">+ 더 담으러 가기</button>';
  if (!meetMin()){
    h += minOrderHtml();
    if (!pickupOnlyNames().length && !deliveryRequirements().notes.length && !appleRequirement().has) h += fillCardHtml();
  }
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
  var p = byId(o.pid);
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
      + '<span class="op">' + money(priceOf(p, i)) + '원</span></button>';
  }
  h += '</div>';
  h += '<div class="qrow"><span class="ql">수량</span><span class="qu">' + money(priceOf(p, o.oi)) + '원 / 개</span>'
    + '<span class="qstp"><button id="optMinus" aria-label="수량 줄이기">−</button><b id="optQty">' + o.qty + '</b>'
    + '<button id="optPlus" aria-label="수량 늘리기">+</button></span></div>';
  if (p.warn) h += '<div class="warn">' + esc(p.warn) + '</div>';
  $("#optBody").innerHTML = h;
  $("#optAdd").textContent = money(priceOf(p, o.oi) * o.qty) + "원 담기";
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
  closeSheet();
  var items = myOrderItems();
  claim = {
    stage: "form", items: items,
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
  if (!el) return;
  el.classList.remove("open");
  el.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  claim = null;
}

/* ── 약관 · 정책 모달 (PG 심사용) ── */
var POLICIES = {
  terms: {
    title: "이용약관",
    body: '<p class="polmeta">시행일 2026년 11월 22일 · 훈이네과일야채 단구점</p>'
      + '<h4>제1조 (목적)</h4><p>이 약관은 훈이네과일야채 단구점(이하 “가게”)이 운영하는 소매 주문 화면(이하 “사이트”)에서 과일·채소·계란 등 신선식품을 주문하고 받는 데 필요한 조건과 절차를 정합니다.</p>'
      + '<h4>제2조 (상품과 가격)</h4><ul><li>표시 가격은 원화이며 부가세를 포함합니다.</li><li>신선식품은 입고 시세에 따라 가격이 바뀔 수 있고, 주문한 시점의 가격이 적용됩니다.</li><li>품절·입고 중단된 상품은 주문이 취소될 수 있으며, 이때는 고객센터로 먼저 연락드리고 결제 금액을 환불해 드립니다.</li></ul>'
      + '<h4>제3조 (주문과 계약 성립)</h4><ul><li>주문서를 보내면 가게가 내용을 확인한 뒤 접수하며, 그때 계약이 성립합니다.</li><li>배달 주문은 낮 12시까지 접수된 건을 당일 또는 익일 배달합니다. 기업도시·태장·우산동·흥업면은 전날 주문 시 다음날 오전에 배송합니다.</li><li>주문 내용과 다르거나 연락이 닿지 않으면 가게가 주문을 취소할 수 있습니다.</li></ul>'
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
    body: '<p class="polmeta">시행일 2026년 12월 9일 (2026년 12월 2일 공지 · 바뀐 곳: 1·2·3·5항 특가 알림·주문 보안 기록) · 이전 시행일 2026년 11월 22일 · 훈이네과일야채 단구점</p>'
      + '<p>훈이네과일야채 단구점(이하 “가게”)은 주문·배달과 사진 접수 응대에 꼭 필요한 정보만 받고 아래와 같이 처리합니다.</p>'
      + '<h4>1. 받는 정보</h4><ul><li><b>주문 시(필수)</b> 이름, 휴대폰번호, 배달 주문인 경우 배달 주소, 주문 상품·수량·금액, 받는 방법·시간, 요청사항</li><li><b>사진 접수 시(선택)</b> 상품 사진(최대 3장), 품목, 사유, 이름·연락처, 주문번호</li><li><b>특가 알림 신청 시(선택)</b> 이 기기의 알림 구독 정보(브라우저가 만든 알림 주소·암호 키), 기기 종류(아이폰·안드로이드 등), 접속 IP·브라우저 정보, 광고 수신 동의·해지 일시 — 이름·전화번호는 받지 않습니다</li><li><b>주문 보안 기록(자동)</b> 주문을 시도할 때의 접속 IP, 기기·브라우저 정보, 시각, 접수·차단 결과 — 허위·반복 주문을 막기 위해 씁니다</li><li>광고·추적을 위한 쿠키나 위치정보는 받지 않습니다. 로그인 없이 주문할 수 있습니다.</li></ul>'
      + '<h4>2. 쓰는 목적</h4><ul><li>주문 접수·준비·배달·픽업 안내</li><li>주문 상태 안내와 문의 응대</li><li>사진 접수 확인과 교환·부분환불 처리</li><li>거래 기록 보관과 정산 확인(법령이 요구하는 범위)</li><li>허위·반복 주문 차단 등 주문 보안</li><li>특가 알림을 신청한 분께 특가·행사 소식(광고) 보내기 — 아침 8시~밤 9시 사이에만</li></ul><p>주문할 때 받은 정보(이름·전화번호·주소 등)는 광고 발송에 쓰지 않습니다. 특가 알림은 직접 신청한 기기에만 보내고, 언제든 소매몰 위쪽 🔔 버튼에서 끌 수 있습니다.</p>'
      + '<h4>3. 보관과 파기</h4><ul><li>목적을 다한 정보는 지체 없이 파기합니다.</li><li>다만 전자상거래법에 따라 계약·청약철회 기록 5년, 대금결제·공급 기록 5년, 소비자 불만·분쟁 처리 기록 3년은 보관합니다.</li><li>사진 접수 자료는 보상 처리가 끝난 뒤 3개월 안에 삭제합니다.</li><li>주문 보안 기록은 30일 뒤 자동으로 삭제합니다.</li><li>특가 알림 구독 정보는 해지하거나 알림을 받을 수 없게 된 뒤 30일 안에 삭제합니다. 광고 수신 동의·해지 기록(알림 주소는 알아볼 수 없게 바꿔 저장)은 분쟁에 대비해 3년 보관합니다.</li><li>전자 파일은 복구할 수 없게 삭제하고, 종이 문서는 분쇄합니다.</li></ul>'
      + '<h4>4. 다른 사람에게 주는 경우</h4><ul><li>원칙적으로 본인 동의 없이 제3자에게 제공하지 않습니다.</li><li>배달 주문은 배달 담당 기사에게 이름·연락처·주소를 배달에 필요한 만큼만 알려 드립니다.</li><li>법령에 따라 수사기관 등이 적법하게 요청하는 경우에는 제공할 수 있습니다.</li></ul>'
      + '<h4>5. 처리를 맡기는 곳(위탁)</h4><p>주문·재고 기록, 주문 보안 기록, 특가 알림 구독 정보 보관과 알림 발송을 클라우드 서버(Supabase Inc., 미국)에 위탁합니다. 정보는 인터넷을 통해 전송되어 저장되며, 보관 기간은 위 3항과 같습니다. 특가 알림은 손님 기기의 브라우저가 정한 푸시 서비스(Google·Apple 등)를 거쳐 암호화된 채로 전달됩니다.</p>'
      + '<h4>6. 정보주체의 권리</h4><p>본인 정보의 열람·정정·삭제·처리정지를 언제든 요청하실 수 있습니다. 고객센터로 말씀해 주시면 본인 확인 후 지체 없이 처리합니다.</p>'
      + '<h4>7. 안전하게 관리하는 방법</h4><p>주문 정보는 암호화된 통신(HTTPS)으로 주고받고, 가게 관계자만 확인할 수 있도록 접근을 제한합니다.</p>'
      + '<h4>8. 아이의 정보</h4><p>만 14세 미만 아이의 개인정보는 받지 않습니다.</p>'
      + '<h4>9. 바뀔 때</h4><p>이 방침이 바뀌면 시행 7일 전에 이 화면에서 알려 드립니다.</p>'
      + '<p class="pv">개인정보 보호책임자: 황관훈 (대표)<br>문의: 010-9142-1531 · hhh3350@naver.com</p>'
  },
  shipping: {
    title: "배송 및 교환·환불 정책",
    body: '<p class="polmeta">시행일 2026년 11월 22일 · 훈이네과일야채 단구점</p>'
      + '<h4>1. 매장 픽업(포장)</h4><ul><li>받는 곳: 강원특별자치도 원주시 단구로 398, 상가동2동 1층 101호</li><li>당일 픽업 주문은 08:00~20:00 접수 · 실제 픽업 가능 시간은 <b>09:00~20:00</b>입니다(일요일은 주문 접수·픽업 모두 <b>10:00~20:00</b>). 오전 9시 이후 준비되면 바로 수령(보통 30분 이내)하거나 오늘 오후 픽업을 선택할 수 있습니다.</li><li>포장 주문은 최소주문 금액이 없습니다.</li></ul>'
      + '<h4>2. 배달</h4><ul><li><b>원주 시내권</b>: 30,000원 이상 무료배달 · 낮 12시 이전 주문은 당일 또는 익일 배달</li><li>낮 12시가 지나 주문하시면 다음날 오전 배송으로 접수됩니다.</li><li>매일 <b>오후 6시~9시</b>는 재고 확인 시간이라 배달 주문을 받지 않습니다(오후 9시부터 다시 접수). 오후 8시~9시는 포장 주문도 쉽니다.</li><li><b>일요일은 배달하지 않습니다.</b> 토요일 낮 12시 이후부터 일요일 오후 9시 전까지는 배달 주문을 받지 않고, <b>일요일 오후 9시부터</b> 월요일 오전 배달 예약 주문을 받습니다. 일요일에도 매장 포장은 가능합니다. 매장 포장은 영업시간 09:00~20:00(일요일 10:00~20:00) 안에서 가능합니다.</li><li><b>기업도시·태장·우산동·흥업면</b>: 50,000원 이상 무료배달 · 전날 주문 시 다음날 오전 배송</li><li><b>계란</b>은 행사 상품이라 계란 금액은 최소주문 금액에 포함되지 않습니다. 계란을 빼고 다른 상품 금액으로 최소주문 금액을 채워야 배달 주문이 됩니다(포장 주문에는 적용되지 않습니다).</li><li>최소주문 금액에 못 미치면 배달이 되지 않아 주문 버튼이 잠기고, 포장으로 바꾸는 안내가 나옵니다.</li><li>비·눈이나 도로 사정으로 늦어지면 먼저 연락드립니다.</li></ul>'
      + '<h4>3. 신선식품 교환·환불</h4><p>과일·채소는 신선식품이라 받으신 날 상태를 확인해 주세요. 아래 경우에는 <b>사진 접수</b>로 알려 주시면 확인 후 <b>교환 또는 부분환불</b>로 보상해 드립니다.</p><ul><li>받은 날 상한·무른·곰팡이·파손 등 이상이 있는 경우</li><li>주문한 상품과 다르거나 수량이 모자란 경우</li><li>표시된 등급·규격과 현저히 다른 경우</li></ul>'
      + '<h4>4. 접수와 처리 절차</h4><ul><li>화면의 <b>📷 받은 상품 이상하면 사진 접수</b>를 눌러 사진(최대 3장)·품목·사유·연락처를 보내 주세요.</li><li>사장님이 사진을 확인한 뒤 연락드리고, 교환·부분환불·다음 주문 보상 중에서 알맞은 방법으로 처리합니다.</li><li>급하시면 고객센터 010-9142-1531로 전화 주세요. 접수번호(CL…)를 알려 주시면 바로 확인합니다.</li></ul>'
      + '<h4>5. 교환·환불이 어려운 경우</h4><ul><li>수령한 다음 날 이후에 알려 주신 경우(다만 보관 중 이상이 생긴 것이 확인되면 상담해 드립니다)</li><li>이미 드셨거나 조리하신 경우, 손질·보관을 잘못하신 경우</li><li>단순 변심으로 받으신 날 이후에 요청하신 경우</li></ul>'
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
    var s = claim.saved;
    body.innerHTML = '<div class="cdone"><span class="em">✅</span><b>사진 접수됐어요</b>'
      + '<p><b>' + esc(s.name) + '</b>님, <b>' + esc(s.itemLabel) + '</b> 건으로 접수했어요.<br>'
      + '사장님이 사진을 확인한 뒤 <b>부분환불·교환</b>으로 보상해 드려요.</p>'
      + '<span class="no">접수번호 ' + esc(s.no) + '</span>'
      + '<p style="margin-top:13px;font-size:12.5px;color:#8F8F8F">확인되는 대로 연락드려요 · 급하면 033-765-1531</p></div>';
    foot.innerHTML = '<button class="cta" data-close="claim">닫기</button>';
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

  body.innerHTML = '<div class="clintro">받으신 날 찍은 사진을 올려 주세요. 사장님이 보고 <b>부분환불·교환</b>으로 보상해 드려요.</div>'
    + '<div class="cfield"><label for="claimItem">어떤 상품인가요?</label><select id="claimItem">' + sel + '</select></div>'
    + '<div class="cfield"><label>어떤 점이 문제인가요? (하나 선택)</label><div class="creasons">' + rea + '</div></div>'
    + '<div class="cfield"><label>사진 (최대 3장 · 한 장 이상 꼭)</label>' + ph + '</div>'
    + '<div class="cfield"><label for="claimMemo">자세한 설명 (선택)</label>'
    + '<textarea id="claimMemo" placeholder="예: 딸기 두 알이 물러서 왔어요">' + esc(claim.memo) + '</textarea></div>'
    + '<div class="crow2"><div class="cfield"><label for="claimName">이름</label>'
    + '<input type="text" id="claimName" value="' + esc(claim.name) + '" placeholder="홍길동"></div>'
    + '<div class="cfield"><label for="claimPhone">연락처</label>'
    + '<input type="tel" id="claimPhone" inputmode="tel" value="' + esc(claim.phone) + '" placeholder="010-0000-0000"></div></div>'
    + '<p style="margin:12px 0 4px;font-size:11.5px;color:#8F8F8F;line-height:1.6">수령 당일 접수해 주시면 바로 확인해 드릴 수 있어요. 상품은 버리지 말고 사진만 남겨 주세요.</p>';
  foot.innerHTML = '<button class="cta" id="claimSend">사진 접수하기</button>';
}
function addClaimPhotos(files){
  if (!claim) return;
  var list = Array.prototype.slice.call(files || []);
  var room = 3 - claim.photos.length;
  if (room <= 0){ toast("사진은 3장까지 올릴 수 있어요"); return; }
  list = list.slice(0, room);
  if (!list.length) return;
  var left = list.length;
  function done(){ if (left === 0) renderClaim(); }
  list.forEach(function(f){
    if (!/^image\//.test(f.type || "")){ left--; done(); return; }
    var rd = new FileReader();
    rd.onload = function(){
      var img = new Image();
      img.onload = function(){
        try {
          var max = 900, w = img.width || max, h = img.height || max;
          var sc = Math.min(1, max / Math.max(w, h));
          var cv = document.createElement("canvas");
          cv.width = Math.round(w * sc); cv.height = Math.round(h * sc);
          cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
          claim.photos.push(cv.toDataURL("image/jpeg", 0.72));
        } catch(e){}
        left--; done();
      };
      img.onerror = function(){ left--; done(); };
      img.src = rd.result;
    };
    rd.onerror = function(){ left--; done(); };
    rd.readAsDataURL(f);
  });
}
function sendClaim(){
  if (!claim || claim.stage !== "form") return;
  if (!claim.pid || !byId(claim.pid)){ toast("어떤 상품인지 골라 주세요"); return; }
  if (!claim.photos.length){ toast("사진을 한 장 올려 주세요"); return; }
  if (!claim.reason){ toast("어떤 점이 문제인지 골라 주세요"); return; }
  if (!String(claim.name).trim()){ toast("이름을 적어 주세요"); return; }
  if (String(claim.phone).replace(/[^0-9]/g, "").length < 9){ toast("연락처를 확인해 주세요"); return; }
  /* 주문을 막은 손님이면 접수하지 않고 점검 화면만 */
  if (!claim.blockChecked){
    phoneHash(claim.phone).then(function(h){
      if (h && blockedEntry(catalogDoc().items || {}, h)){ showBlockedNotice(h); return; }
      claim.blockChecked = true;
      sendClaim();
    });
    return;
  }
  claim.blockChecked = false;
  var now = new Date();
  /* 4자리 난수는 하루 주문이 쌓이면 같은 번호가 나올 수 있어(같은 번호는 DB에 못 들어간다) 6자리로 넓혔다 */
  var no = "CL" + now.getFullYear() + String(now.getMonth()+1).padStart(2,"0") + String(now.getDate()).padStart(2,"0")
         + "-" + String(Math.floor(Math.random()*900000)+100000);
  var rec = {
    no: no, at: now.getTime(),
    time: String(now.getHours()).padStart(2,"0") + ":" + String(now.getMinutes()).padStart(2,"0"),
    pid: claim.pid, itemLabel: claimItemLabel(claim.pid), orderNo: claim.orderNo || "",
    reason: claim.reason, memo: String(claim.memo).trim(),
    photos: claim.photos.slice(0),
    name: String(claim.name).trim(), phone: String(claim.phone).trim(),
    status: "checking", statusAt: now.getTime()
  };
  var list = loadClaims();
  list.unshift(rec);
  if (!saveClaims(list)){ toast("사진 저장 공간이 부족해요 · 장수를 줄여 주세요"); return; }
  pushClaim(rec);            /* 공용 DB에 올려 사장님 화면에 바로 보이게 */
  claim.saved = rec;
  claim.stage = "done";
  renderClaim();
  renderClaimBadge();
  toast("사진 접수 완료 · 사장님 확인 중");
}

/* ────────────────────────────────────────────────
   12. 화면 전환
   ──────────────────────────────────────────────── */
function showView(v){
  state.view = v;
  $("#viewShop").hidden = v !== "shop";
  $("#viewCart").hidden = v !== "cart";
  $("#viewCheckout").hidden = v !== "checkout";
  $("#viewDone").hidden = v !== "done";
  document.body.classList.toggle("hasfoot", v === "cart" || v === "checkout");
  if (v !== "shop") window.scrollTo(0, 0);
  renderBar();
}
function openCart(){ showView("cart"); renderCart(); window.scrollTo(0,0); }
function goCheckout(){
  if (!state.cart.length) return;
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
function reorderLast(){
  var o = lastOrder();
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
