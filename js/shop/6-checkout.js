/* shop/6-checkout.js — 주문서, 주문 완료, 이벤트 연결, 시작(init)
   shop 화면 코드를 나눈 6/6번째 파일. 모두 전역 함수이고, HTML 에서 1→6 순서로 불러온다. */
/* ────────────────────────────────────────────────
   13. 주문서
   ──────────────────────────────────────────────── */
/* 흥업면 또는 법정리 이름이 주소에 명시되면 기존 5만원 배달권으로 안내한다. */
function isHeungeopAddress(address){
  return /(^|[^가-힣])(흥업면|흥업리|대안리|매지리|사제리)(?=$|[^가-힣])/.test(String(address || "").normalize("NFKC"));
}
function syncHeungeopZone(){
  if (state.mode !== "delivery" || state.zone === "outer" || !isHeungeopAddress(state.form.addr)) return false;
  state.zone = "outer";
  save();
  return true;
}
function renderCheckout(){
  if (state.view !== "checkout") return;
  syncHeungeopZone();
  var f = state.form, z = zoneInfo();
  /* 결제수단은 무통장입금·카드·간편결제 둘뿐 — 다른 값이 남아 있으면 기본값(무통장입금)으로 되돌린다 */
  if (!CARD_PAYMENT_ENABLED || (f.pay !== "bank" && f.pay !== "card")) f.pay = PAY_ONLY;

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
  h += slotBoxHtml();
  h += '<div class="field" style="margin-top:14px"><label for="ckMemo">요청사항 (선택)</label>'
    + '<input id="ckMemo" value="' + esc(f.memo) + '" placeholder="예: 덜 익은 걸로 주세요 / 문 앞에 놔주세요">'
    + reqChipsHtml() + '</div>'
    + gbadgeHtml()
    + '</section>';

  h += '<div class="band"></div>'
    + '<section class="csec"><h3><span class="sn">3</span>주문 메뉴 <span style="font-size:13px;color:#8F8F8F;font-weight:700">' + count() + '개</span></h3>'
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
    + '<p class="hint">무통장입금은 아래 계좌로 입금하시면 사장님이 확인한 뒤 준비해서 보내드려요.</p><div class="pays">';
  for (var j=0;j<PAYS.length;j++){
    var py = PAYS[j];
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
    + '<p class="agreelinks"><button type="button" data-policy="terms">이용약관</button> · <button type="button" data-policy="privacy">개인정보처리방침</button> · <button type="button" data-policy="shipping">배송 및 교환·환불 정책</button>을 확인한 뒤 주문해 주세요.</p></section>';

  h += '<div class="band"></div>'
    + '<section class="csec"><h3><span class="sn">5</span>결제 금액</h3>'
    + '<div class="sumcard" style="margin:0">' + sumRowsHtml() + '</div>'
    + '<p class="simnote">🕒 받는 시간: <b>' + curSlot().label + '</b><br>' + (state.mode === "pickup"
        ? "🏪 매장 포장 · 최소주문 없음 · 포장 가능 " + pickupHoursNow()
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
      var w = $("#" + wrapId);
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
  bindInput("ckMemo", "memo", "");
  bindInput("ckDepositor", "depositor", "");
  bindInput("ckRcptNo", "receiptNo", "");

  var ab = $("#agreeBox");
  if (ab) ab.addEventListener("click", function(e){
    if (e.target && e.target.id === "agreeCk") return;
    f.agree = !f.agree;
    $("#agreeCk").checked = f.agree;
  });
  var ck = $("#agreeCk");
  if (ck) ck.addEventListener("change", function(){ f.agree = ck.checked; });
}

/* 주문을 막은 손님에게는 '사이트 점검 중' 화면만 보여 준다 (2026-11-30 사장님)
   막힌 번호로 주문·사진 접수를 하면 이 기기에 표시를 남겨, 다시 들어와도 점검 화면이 뜬다.
   사장님이 차단을 풀면 다음에 명단을 받아 올 때 표시를 지우고 원래 화면으로 돌아간다. */
var MAINT_KEY = "hoonie_retail_view_v1";
function showMaint(){
  if ($("#maintScreen")) return;
  var w = document.createElement("div");
  w.id = "maintScreen";
  w.className = "maint";
  w.setAttribute("role", "alert");
  w.innerHTML = '<div class="mt-in"><div class="mt-ico" aria-hidden="true">🛠️</div>'
    + '<h1>사이트 점검 중입니다</h1>'
    + '<p>더 나은 서비스를 위해 시스템 점검을 하고 있어요.<br>이용에 불편을 드려 죄송합니다.<br>잠시 후 다시 이용해 주세요.</p>'
    + '<small>훈이네과일야채</small></div>';
  document.body.appendChild(w);
  document.body.classList.add("inmaint");
}
function hideMaint(){
  var w = $("#maintScreen");
  if (w) w.parentNode.removeChild(w);
  document.body.classList.remove("inmaint");
}
function showBlockedNotice(hash){
  try { if (hash) localStorage.setItem(MAINT_KEY, hash); } catch(e){}
  showMaint();
}
/* 이 기기에 남은 표시 · 최근 주문자 번호가 막힌 번호인지 확인 */
function maintCheck(){
  var saved = "";
  try { saved = localStorage.getItem(MAINT_KEY) || ""; } catch(e){}
  var phone = (state.recent && state.recent.phone) || "";
  return phoneHash(phone).then(function(ph){
    var items = catalogDoc().items || {};
    var hit = blockedEntry(items, saved) ? saved : (blockedEntry(items, ph) ? ph : "");
    if (hit){ try { localStorage.setItem(MAINT_KEY, hit); } catch(e){} showMaint(); }
    else {
      if (saved){ try { localStorage.removeItem(MAINT_KEY); } catch(e){} }
      hideMaint();
    }
  }).catch(function(){});
}
async function pay(){
  if (checkingStock || sendingOrder || state.view !== "checkout") return;
  if (!state.cart.length){ toast("장바구니가 비어 있어요"); return; }
  if (orderPaused()){ toast(orderPauseMsg()); updatePayBtn(); return; }
  if (state.mode === "delivery" && deliveryPaused()){ toast(delivPauseMsg()); updatePayBtn(); return; }
  if (state.mode === "delivery" && weekendDeliveryOff()){ toast("일요일은 배달을 쉬어요 · 밤 9시부터 월요일 오전 배달 예약을 받아요 · 포장 주문은 가능해요"); updatePayBtn(); return; }
  var f = state.form;
  var addrField = $("#ckAddr");
  if (state.mode === "delivery" && addrField) f.addr = addrField.value;
  if (syncHeungeopZone()){
    renderCheckout();
    toast("흥업면(대안리 포함)은 5만원 이상 배달돼요. 받는 시간과 주문 금액을 확인해 주세요.");
    return;
  }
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

  /* 사장님이 주문을 막은 번호면 배달·포장 모두 접수하지 않는다 — 최신 명단을 한 번 더 받아 확인 (못 받으면 이 기기 명단으로) */
  checkingStock = true;
  updatePayBtn();
  var blockedHit = null;
  try {
    var bdoc = sbOn() ? await corePullCatalogValue().catch(function(){ return undefined; }) : undefined;
    if (bdoc && Number(bdoc.updatedAt || 0) >= Number(catalogDoc().updatedAt || 0)) writeCatalogDoc(bdoc);
    var fph = await phoneHash(f.phone);
    blockedHit = blockedEntry((bdoc && bdoc.items) || catalogDoc().items || {}, fph) ? fph : null;
  } catch(e){ blockedHit = null; }
  finally {
    checkingStock = false;
    if (state.view === "checkout") updatePayBtn();
  }
  if (blockedHit){
    showBlockedNotice(blockedHit);
    return;
  }

  if (qtyOf(STRAWBERRY_BOX) && sbOn()){
    var checkoutSnapshot = JSON.stringify([state.cart, state.mode, state.zone, f, payable()]);
    checkingStock = true;
    updatePayBtn();
    try {
      var doc = await corePullCatalogValue();
      if (doc && Number(doc.updatedAt || 0) >= Number(catalogDoc().updatedAt || 0)) writeCatalogDoc(doc);
    } catch(e){
      toast("딸기 재고를 확인할 수 없어요. 잠시 뒤 다시 시도해 주세요");
      return;
    } finally {
      checkingStock = false;
      if (state.view === "checkout") updatePayBtn();
    }
    if (state.view !== "checkout") return;
    issue = cartStockIssue();
    if (issue || !meetMin() || checkoutSnapshot !== JSON.stringify([state.cart, state.mode, state.zone, f, payable()])){
      renderCheckout();
      toast(issue || "주문 내용이 바뀌었어요. 확인하고 다시 주문해 주세요");
      return;
    }
  }

  /* 카드·간편결제 → 토스페이먼츠 결제창. 주문은 결제창에서 돌아온 뒤(정식 오픈 시 결제 승인 후) 접수한다. */
  if (f.pay === "card" && !CARD_PAYMENT_ENABLED){ f.pay = PAY_ONLY; renderCheckout(); toast("현재 무통장입금만 가능해요. 주문 내용을 다시 확인해 주세요."); return; }
  if (f.pay === "card"){
    var cb = $("#payBtn");
    cb.disabled = true;
    cb.textContent = "결제창 여는 중…";
    tossPay(payable(), tossOrderName()).catch(function(err){
      tossFailMsg(err);
      if (state.view === "checkout") updatePayBtn();
    });
    return;
  }
  /* 제출 방어 — 어떤 경로로 값이 들어와도 카드가 아니면 무통장입금으로만 접수한다 */
  f.pay = PAY_ONLY;
  var btn = $("#payBtn");
  var payName = "무통장입금";
  for (var i=0;i<PAYS.length;i++) if (PAYS[i].key === f.pay) payName = PAYS[i].label;
  btn.disabled = true;
  btn.textContent = "주문 접수 중…";

  var slot = curSlot();
  var now = new Date();
  /* 방금 전송에 실패한 주문을 내용 그대로 다시 누르면 같은 주문번호로 보낸다.
     (실패로 보였지만 실제로는 들어간 경우에도 주문이 두 번 생기지 않는다) */
  var sendKey = JSON.stringify([state.cart, state.mode, state.zone, f, payable()]);
  var no = (failedOrder && failedOrder.key === sendKey) ? failedOrder.no
         : "HN" + now.getFullYear() + String(now.getMonth()+1).padStart(2,"0") + String(now.getDate()).padStart(2,"0")
           + "-" + String(Math.floor(Math.random()*900000)+100000);
  var items = state.cart.map(function(l){
    var p = byId(l.pid), o = optOf(p, l.oi);
    return {pid: p.id, oi: l.oi, qty: l.qty, name: p.name, unit: p.unit,
            opt: o ? o.label : "", price: linePrice(l), sum: linePrice(l) * l.qty,
            /* 포장가 행사로 계산된 줄이면 원래 배달가를 함께 남긴다 (사장님 화면 표시용) */
            pickupDeal: (state.mode === "pickup" && pickupDealOf(p, l.oi) !== null) ? true : undefined,
            deliveryPrice: (state.mode === "pickup" && pickupDealOf(p, l.oi) !== null) ? deliveryPriceOf(p, l.oi) : undefined};
  });
  var ord = {
    no: no, at: now.getTime(),
    time: String(now.getHours()).padStart(2,"0") + ":" + String(now.getMinutes()).padStart(2,"0"),
    mode: state.mode, zone: state.mode === "delivery" ? state.zone : "pickup",
    slot: slot.key, slotLabel: slot.label, eta: slot.eta,
    sub: subtotal(), pay: payName, total: payable(),
    name: f.name, phone: f.phone,
    depositor: String(f.depositor || "").trim(),
    receiptType: (f.receiptType || "none"),
    receiptNo: (f.receiptType && f.receiptType !== "none") ? String(f.receiptNo || "").trim() : "",
    receiptLabel: receiptLabel(f.receiptType),
    addr: state.mode === "delivery" ? f.addr : STORE.addr,
    gate: state.mode === "delivery" ? String(f.gate || "").trim() : "",
    memo: f.memo || "", items: items,
    status: "received", statusAt: now.getTime()
  };
  /* 공용 DB에 먼저 올리고, 들어간 것을 확인한 뒤에만 '접수됐어요' 화면을 보여 준다.
     끝내 못 올리면 주문을 접수된 것처럼 보이지 않게 하고 다시 누르거나 전화하도록 알린다. */
  /* 서버가 재고를 줄일 때 쓰는 참고값 — DB에 남은 수량이 없는 상품(코드에만 수량이 적힌 상품)만 서버가 이 값을 쓴다 */
  var hint = {};
  state.cart.forEach(function(l){ var p = byId(l.pid), st = p ? stockOf(p) : null; if (st !== null) hint[p.id] = st; });
  ord.stockHint = hint;
  sendingOrder = true;
  var sent = await pushOrder(ord);
  sendingOrder = false;
  delete ord.stockHint;          /* 이 기기에 저장하는 주문에는 남기지 않는다 */
  if (!sent.ok){
    if (sent.code === "network"){
      failedOrder = { key: sendKey, no: no };     /* 같은 내용으로 다시 누르면 같은 번호로 → 서버가 '이미 접수됨'으로 처리 */
      if (state.view === "checkout") updatePayBtn();
      alert("주문이 아직 가게로 전달되지 않았어요.\n인터넷 연결을 확인하고 '주문하기'를 다시 눌러 주세요.\n계속 안 되면 가게로 전화 주세요: " + STORE.tel);
      return;
    }
    /* 서버가 거절한 주문 (차단 번호·연속 주문·같은 주문 중복 등) — 서버 보안 로그에 남는다 */
    failedOrder = null;
    if (sent.code === "price_changed"){
      try {
        var latestCatalog = await corePullCatalogValue();
        if (latestCatalog) writeCatalogDoc(latestCatalog);
      } catch(e){}
      if (state.view === "checkout") renderCheckout();
      alert(sent.msg);
      return;
    }
    if (state.view === "checkout") updatePayBtn();
    if (sent.code === "blocked_phone" || sent.code === "blocked_ip"){
      /* 손님 화면 명단에도 있는 번호면 예전처럼 안내 화면, 서버 명단에만 있으면(사장님 보안 탭에서 막은 번호·IP) 안내 창 */
      var bh = await phoneHash(f.phone).catch(function(){ return ""; });
      if (bh && blockedEntry(catalogDoc().items || {}, bh)){ showBlockedNotice(bh); return; }
      alert(sent.msg || BLOCK_MSG);
      return;
    }
    alert((sent.msg || "주문을 접수하지 못했어요. 잠시 뒤 다시 시도해 주세요.") + "\n문의: " + STORE.tel);
    return;
  }
  failedOrder = null;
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
    var d = JSON.parse(localStorage.getItem(CATALOG_KEY) || "{}") || {};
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
    + '<div class="drow no"><span>주문번호</span><b>' + o.no + '</b></div>'
    + '<div class="drow"><span>받는 방법</span><b>' + z.icon + ' ' + z.name + '</b></div>';
  if (o.mode === "pickup"){
    h += '<div class="drow"><span>수령 장소</span><b>' + STORE.addr + '</b></div>';
  } else {
    h += '<div class="drow"><span>배달 주소</span><b>' + esc(o.addr) + '</b></div>';
  }
  h += '<div class="drow"><span>받는 시간</span><b>' + esc(o.slotLabel || z.eta) + '</b></div>'
    + '<div class="drow"><span>진행 상태</span><b id="liveStatus">' + statusLabel(live) + '</b></div>'
    + '<div class="dmsg' + (st === "canceled" ? " cx" : "") + '" id="liveMsg">' + statusMsg(live) + '</div>'
    + '<div class="drow"><span>결제 수단</span><b>' + esc(o.pay) + '</b></div>'
    + (o.depositor ? '<div class="drow"><span>입금자명</span><b>' + esc(o.depositor) + '</b></div>' : '')
    + (o.receiptNo ? '<div class="drow"><span>현금영수증</span><b>' + esc(o.receiptLabel || receiptLabel(o.receiptType)) + ' ' + esc(o.receiptNo) + '</b></div>' : '')
    + '<div class="drow"><span>상품 금액</span><b>' + money(o.sub) + '원</b></div>'
    + '<div class="drow big"><span>결제 금액</span><b>' + money(o.total) + '원</b></div>'
    + '<div class="ditems">';
  for (var i=0;i<o.items.length;i++){
    var it = o.items[i];
    var lineNm = esc(it.name);
    if (it.opt && it.unit && it.opt.indexOf(it.unit) > -1) lineNm += ' · ' + esc(it.opt);
    else lineNm += (it.unit ? ' ' + esc(it.unit) : '') + (it.opt ? ' · ' + esc(it.opt) : '');
    h += '<div class="it"><span>' + lineNm + ' × ' + it.qty + '</span>'
      + '<span>' + money(it.sum) + '원</span></div>';
  }
  h += '</div></div>';
  /* 무통장입금 주문이면 완료 화면에도 계좌를 크게 보여 준다 — 단, 취소된 주문은 입금하지 말라고 알린다 */
  if (st === "canceled"){
    if (String(o.pay || "").indexOf("무통장") > -1){
      h += '<div class="cxpay">🏦 무통장입금 주문이에요 · <b>취소된 주문이니 입금하지 마세요.</b>'
        + '<span>이미 입금하셨다면 매장(' + STORE.tel + ')으로 연락 주세요.</span></div>';
    }
  } else if (String(o.pay || "").indexOf("무통장") > -1) h += bankBoxHtml(o.total);

  var guide = "";
  if (o.mode === "pickup"){
    guide = (st === "ready" || st === "done")
      ? "🏪 <b>매장에서 받아 가시면 됩니다.</b><br>단구로 398 상가동 101호 · 033-765-1531 · 포장 가능 시간 09:00~20:00 (일요일 10:00~20:00)"
      : "🏪 <b>포장 준비되면 문자로 알려 드려요.</b><br>단구로 398 상가동 101호 · 033-765-1531 · 포장 가능 시간 09:00~20:00 (일요일 10:00~20:00)";
  } else if (o.zone === "city"){
    guide = "🛵 <b>낮 12시 이전 주문은 당일 또는 익일 배달</b>이에요.<br>배달 전에 기사님이 " + esc(o.phone) + "로 연락드려요.";
  } else {
    guide = "🚛 <b>전날 발주 → 다음날 오전 배송</b>이에요.<br>배달 전에 기사님이 " + esc(o.phone) + "로 연락드려요.";
  }
  if (o.memo) guide += "<br><br>📝 요청사항: " + esc(o.memo);
  if (st === "done"){
    guide += "<br><br>맛있게 드세요! 다음에 또 뵙겠습니다.";
  } else if (st === "delivering"){
    guide += "<br><br>도착하면 기사님이 연락드려요. 위 진행 상태는 가게에서 <b>배달 완료</b>를 누르면 자동으로 바뀝니다.";
  } else if (st === "ready"){
    guide += "<br><br>오시는 길: 단구로 398 상가동2동 1층 101호. 위 진행 상태는 가게에서 <b>픽업 완료</b>를 누르면 자동으로 바뀝니다.";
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
  var row = e.target.closest(".mrow, .dcard");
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
                                                       : "포장 주문으로 바꿨어요 · 지금은 접수 시간이 아니라 " + pickupNext().label + "으로 예약돼요"))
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
    var b = e.target.closest("[data-cat]");
    if (!b) return;
    state.filter = b.getAttribute("data-cat");
    renderCats(); renderDeals(); renderMenu();
    /* 고른 탭이 화면 밖에 있으면 가운데로 당겨 온다 */
    var nb = $("#catIn [data-cat='" + state.filter + "']");
    if (nb && nb.scrollIntoView){ try { nb.scrollIntoView({block:"nearest", inline:"center", behavior:"smooth"}); } catch(err){} }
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
    if (e.target.id === "claimItem" && claim){
      claim.pid = e.target.value;
      claim.orderNo = "";
      for (var i=0;i<claim.items.length;i++) if (claim.items[i].pid === claim.pid) claim.orderNo = claim.items[i].orderNo || "";
    }
  });
  $("#claimBody").addEventListener("input", function(e){
    if (!claim) return;
    var t = e.target;
    if (t.id === "claimMemo") claim.memo = t.value;
    else if (t.id === "claimName") claim.name = t.value;
    else if (t.id === "claimPhone") claim.phone = t.value;
  });
  $("#claimFoot").addEventListener("click", function(e){
    if (e.target.closest("#claimSend")) sendClaim();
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
      state.form.pay = (CARD_PAYMENT_ENABLED && payB.getAttribute("data-pay") === "card") ? "card" : PAY_ONLY;
      renderCheckout(); return;
    }
    var rcB = e.target.closest("[data-rcpt]");
    if (rcB){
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
    var rq = e.target.closest("[data-req]");
    if (rq){
      var t = rq.getAttribute("data-req"), memo = state.form.memo || "";
      if (memo.indexOf(t) > -1){
        state.form.memo = memo.split(" / ").filter(function(s){ return s && s !== t; }).join(" / ");
      } else {
        state.form.memo = memo ? memo + " / " + t : t;
      }
      var mi = $("#ckMemo");
      if (mi) mi.value = state.form.memo;
      rq.classList.toggle("on", state.form.memo.indexOf(t) > -1);
      return;
    }
  });

  document.addEventListener("keydown", function(e){
    if (e.key === "Escape"){ closeSheet(); closeClaim(); }
  });
}

/* ────────────────────────────────────────────────
   16. 시작
   ──────────────────────────────────────────────── */
function init(){
  var maintenanceNotice = $("#maintenanceNotice");
  if (pauseExtendsToday() && orderPaused()) maintenanceNotice.showModal();
  load();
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
  maintCheck();
  bind();
  /* 토스페이먼츠 결제창에서 돌아온 화면이면 그 안내를 보여 준다 */
  tossReturn();
  /* 사장님 페이지에서 가격·품절·주문 상태를 바꾸면 이 화면도 바로 바뀜 */
  window.addEventListener("storage", function(e){
    if (!e.key) return;
    if (e.key === CATALOG_KEY){
      loadCatalog(); renderAll();
    } else if (e.key === ORDERS_KEY){
      loadOrders(); renderOrderStrip();
      if (state.view === "done" && state.order) showDone(state.order);
    } else if (e.key === CLAIM_KEY){
      renderClaimBadge();
      if (state.view === "cart") renderCart();
      if (state.view === "checkout") renderCheckout();
    }
  });
  /* 다른 기기의 사장님·손님 화면과 공용 DB로 맞추기 (5초마다) */
  syncStart();
  /* 화면을 켜 둔 채 낮 12시를 넘기면 배달 안내를 자동으로 바꾼다 */
  var wasClosed = deliveryClosed(), wasPickupOpen = pickupOpenNow(), wasPickupSameDay = pickupSameDayOrderable(), wasSaleStarted = saleStarted(), wasDay = todayStr(), wasPaused = orderPaused(), wasClear = clearanceKey(), wasDelivPaused = deliveryPaused();
  setInterval(function(){ var dt = $("#dealTimer"); if (dt) dt.textContent = dealTimerText(); }, 30000);
  setInterval(function(){
    var c = deliveryClosed(), po = pickupOpenNow(), psd = pickupSameDayOrderable();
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
      if (!pz && maintenanceNotice.open) maintenanceNotice.close();
      renderAll();
      toast(pz ? orderPauseMsg() : pauseUntilSubject() + " 됐어요 · 지금부터 다시 주문할 수 있어요");
    }
    if (c === wasClosed && po === wasPickupOpen && psd === wasPickupSameDay) return;
    var startedTodayPickup = psd && !wasPickupSameDay;
    var endedTodayPickup = wasPickupSameDay && !psd;
    wasClosed = c; wasPickupOpen = po; wasPickupSameDay = psd;
    renderAll();
    if (c && state.mode === "delivery") toast("낮 12시가 지나 오늘 배달이 마감됐어요 · 포장은 " + (pickupOpenNow() ? pickupHoursNow() + " 안에서 가능해요" : (pickupSameDayOrderable() ? "오늘 오후 픽업 예약이 가능해요" : pickupNext().when + "부터 가능해요")));
    if (state.mode === "pickup" && startedTodayPickup) toast("오늘 픽업 주문 접수가 시작됐어요 · 오늘 오후 픽업을 선택할 수 있어요");
    else if (state.mode === "pickup" && endedTodayPickup) toast("오늘 픽업 주문이 마감됐어요 · " + pickupNext().label + "으로 예약돼요");
  }, 30000);
}

init();
