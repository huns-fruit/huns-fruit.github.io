/* admin/3-orders.js — 주문 저장소, 시계, 주문 목록, 단골·도매몰 권하기, 막은 손님
   admin 화면 코드를 나눈 3/6번째 파일. 모두 전역 함수이고, HTML 에서 1→6 순서로 불러온다. */
/* ── 저장소 ─────────────────────────────── */
function readCatalog(){
  try {
    var d = JSON.parse(localStorage.getItem(CATALOG_KEY) || "{}");
    return (d && d.items) ? d : {items:{}, updatedAt: 0};
  } catch(e){ return {items:{}, updatedAt: 0}; }
}
/* 상품 한 개 고치기 — patch 는 {price: 1000} 같은 값(undefined = 지우기)이거나 function(it){…} */
function patchItem(pid, patch){
  if (typeof patch !== "function"){
    if (Object.prototype.hasOwnProperty.call(patch, "price") || Object.prototype.hasOwnProperty.call(patch, "opts")) { patch.priceRevision = PRICE_REVISION; if (Object.prototype.hasOwnProperty.call(patch, "price")) patch.priceExplicit = patch.price !== undefined ? true : undefined; }
    if (Object.prototype.hasOwnProperty.call(patch, "stock") || Object.prototype.hasOwnProperty.call(patch, "soldout")) patch.stockRevision = PRICE_REVISION;
  }
  var doc = readCatalog();
  doc.items = doc.items || {};
  applyItemPatch(doc.items, pid, patch);
  doc.updatedAt = Date.now();
  saveLocalCatalog(doc);                                   /* ① 이 기기 화면에 바로 */
  queueCatalogSave(function(d){ applyItemPatch(d.items, pid, patch); });   /* ② 공용 DB 최신본 위에 */
}
function readOrders(){
  try {
    var d = JSON.parse(localStorage.getItem(ORDERS_KEY) || "[]");
    if (!Array.isArray(d)) return [];
    d.forEach(function(o){ if (o) o.status = oStatus(o); });   /* 예전 preparing → 새 단계 */
    return d;
  } catch(e){ return []; }
}
function writeOrders(list){
  (list || []).forEach(function(o){ if (o) o.status = oStatus(o); });
  try { localStorage.setItem(ORDERS_KEY, JSON.stringify(list)); } catch(e){}
  state.orders = list;
}
function flashSync(){
  var el = $("#syncbar");
  if (!el) return;
  el.innerHTML = '✅ <b>손님 화면에 바로 반영됐어요</b> · ' + hhmm(Date.now()) + ' 저장';
  el.classList.add("flash");
  clearTimeout(syncTimer);
  syncTimer = setTimeout(function(){
    el.classList.remove("flash");
    if (!catSave.failed) el.innerHTML = summaryHtml;
  }, 2600);
}


function effPrice(p, oi){
  var o = ov(p.id);
  if (p.opts) return optionPrice(p, o, oi);
  return singlePrice(p, o);      /* 채팅으로 바꾼 가격 규칙까지 손님 화면과 똑같이 (catalog.js) */
}
function effStock(p){
  return catalogStock(p, ov(p.id));
}
function isSold(p){ return coreIsSold(p, effStock); }





function adminGrade(p){
  var o = ov(p.id).grade;
  return (o && GRADES[o]) ? o : (p.grade || "");
}

function gradeOpts(cur){
  var h = "";
  for (var i=0;i<GRADE_ALL.length;i++){
    var k = GRADE_ALL[i], g = GRADES[k];
    h += '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' + g.name + ' · ' + g.tag + '</option>';
  }
  return h;
}

/* ── 상단 시계 ──────────────────────────── */
function tick(){
  var d = new Date();
  var days = ["일","월","화","수","목","금","토"];
  $("#today").textContent = (d.getMonth()+1) + "월 " + d.getDate() + "일 (" + days[d.getDay()] + ")";
  $("#clock").textContent = hhmm(d.getTime());
  /* 매장 영업시간 09:00~20:00 (일요일 10:00~20:00) — 시간에 맞춰 영업중/영업종료 */
  var st = document.querySelector(".open");
  if (st){
    var openH = d.getDay() === 0 ? 10 : 9;
    var m = d.getHours()*60 + d.getMinutes(), openNow = m >= openH*60 && m < 20*60;
    st.textContent = openNow ? "영업중" : "영업종료";
    st.classList.toggle("off", !openNow);
    st.title = "매장 영업시간 " + (d.getDay() === 0 ? "일요일 10:00~20:00" : "09:00~20:00");
  }
}

/* ── 주문 목록 ──────────────────────────── */
function rcptLabel(o){
  if (o.receiptType === "income") return "소득공제";
  if (o.receiptType === "expense") return "지출증빙";
  return "";
}
function payFlagsHtml(o){
  var h = "";
  if (!o) return h;
  if (o.depositor) h += '<span class="flag dep">💰 입금자명 ' + esc(o.depositor) + '</span>';
  if (o.receiptNo && o.receiptType && o.receiptType !== "none"){
    h += '<span class="flag rcpt">🧾 현금영수증 ' + esc(rcptLabel(o)) + ' ' + esc(o.receiptNo) + '</span>';
  }
  return h ? '<div class="oflags">' + h + '</div>' : "";
}



/* ── 오늘 처리할 주문 ───────────────────────────
   자정이 지나면 사라지면 안 되는 주문이 있다.
     1) 오늘 접수된 주문                             — isToday(o.at)
     2) 어제 접수해서 오늘 오전 배달·픽업 예정인 주문    — slot 이 tomorrow_am · tomorrow_pickup
     3) 아직 끝나지 않은 진행 중 주문                 — 새 주문·접수·배달 중·픽업 대기
   목록·건수에는 1~3을 모두 넣고, 매출 합계에는 '오늘 몫'(1·2)만 센다.
   (며칠 지난 진행 중 주문이 매일 매출에 다시 더해지지 않게) */
var DUE_TODAY_SLOTS = ["tomorrow_am", "tomorrow_pickup"];
function dueToday(o){
  return !!o && DUE_TODAY_SLOTS.indexOf(String(o.slot || "")) > -1;
}
/* 어제 접수 · 오늘 배달/픽업 */
function carryOver(o){
  return !!o && isYesterday(o.at) && dueToday(o);
}
function todayOrders(){
  return state.orders.filter(function(o){
    if (!o) return false;
    if (isToday(o.at)) return true;
    if (carryOver(o)) return true;
    return isLiveStatus(oStatus(o));          /* 지난 주문이라도 아직 안 끝났으면 계속 보인다 */
  });
}
/* 오늘 매출로 세는 주문인가 — 오늘 접수 또는 어제 접수·오늘 배달/픽업 */
function todayMoney(o){ return isToday(o.at) || carryOver(o); }
/* 받는 시간 — 어제 접수한 주문은 '내일'이 아니라 '오늘' 오전으로 읽히게 바꾼다 */
function slotText(o){
  var base = String(o.slotLabel || o.eta || "—");
  if (isToday(o.at)) return base;
  if (carryOver(o)) return dayTag(o.at) + " 접수 · " + base.replace(/^내일\s*/, "오늘 ");
  return dayTag(o.at) + " 접수 · " + base.replace(/^(내일|모레)\s*/, "");   /* 지난 주문엔 '내일/모레'가 틀린 말 */
}
/* 단계 칩 → 그 단계에 해당하는 주문들 */
var FILTER_ST = {
  received: ["received"], accepted: ["accepted"], delivering: ["delivering"],
  ready: ["ready"], done: ["done"], canceled: ["canceled"],
  active: ["accepted", "delivering", "ready"]
};
function filteredOrders(){
  var list = todayOrders();
  var f = state.filter;
  if (f === "unpaid") list = list.filter(function(o){ return isBankOrder(o) && !isPaid(o) && oStatus(o) !== "canceled"; });
  else if (f === "delivery" || f === "pickup") list = list.filter(function(o){ return o.mode === f; });
  else if (f !== "all"){
    var set = FILTER_ST[f] || [f];
    list = list.filter(function(o){ return set.indexOf(oStatus(o)) > -1; });
  }
  return list;
}
/* ── 단골(재주문) 배지 ─────────────────────────
   같은 전화번호(숫자만 비교)로 2번 이상 주문한 손님. 취소된 주문은 빼고 센다.
   카드마다 전체 목록을 훑지 않도록 주문 목록을 그릴 때 한 번만 세어 둔다. */
var regularCounts = {};
function countRegulars(list){
  var m = {};
  (list || []).forEach(function(o){
    if (!o || oStatus(o) === "canceled") return;
    var ph = String(o.phone || "").replace(/\D/g, "");
    if (ph) m[ph] = (m[ph] || 0) + 1;
  });
  return m;
}
/* 단골 등급 5단계 — 2회 미만은 표시하지 않는다. 이 화면(사장님 페이지)에서만 보인다. */
var REG_TIERS = [
  {min: 100, cls: "lv5", tx: "💎 VVIP "},
  {min: 50,  cls: "lv4", tx: "👑 VIP "},
  {min: 10,  cls: "lv3", tx: "🏅 찐단골 "},
  {min: 5,   cls: "lv2", tx: "🌟 우수단골 "},
  {min: 2,   cls: "",    tx: "⭐ 단골 "}
];
function regularBadgeHtml(o){
  var n = regularCounts[String((o && o.phone) || "").replace(/\D/g, "")] || 0;
  for (var i = 0; i < REG_TIERS.length; i++){
    var t = REG_TIERS[i];
    if (n >= t.min) return '<span class="obadge reg' + (t.cls ? " " + t.cls : "") + '" title="같은 번호로 ' + n + '번 주문한 단골 고객">' + t.tx + n + '회</span>';
  }
  return "";
}
/* ── 반곡점 도매몰 권하기 ──
   식당·카페로 보이는 손님에게 사장님이 직접 버튼을 눌러서만 안내 문자를 보냅니다 (자동 발송 없음).
   휴대폰에서는 문자 앱이 내용이 채워진 채로 열리고, PC에서는 내용을 복사해 카톡·문자에 붙여 넣습니다.
   보낸 기록은 이 기기에만 남겨 같은 번호에 또 보내지 않게 표시합니다. */
var B2B_URL = "https://hhh3350-lab.github.io/hoonie-b2b/";
var B2B_SENT_KEY = "hoonie_b2b_invite_sent_v1";
function b2bPhoneKey(p){ return String(p || "").replace(/[^0-9]/g, ""); }
function b2bSentMap(){ try { return JSON.parse(localStorage.getItem(B2B_SENT_KEY) || "{}") || {}; } catch (e) { return {}; } }
function b2bInviteText(o){
  var nm = String(o && o.name || "").trim();
  return "[훈이네과일야채] " + (nm ? nm + "님, " : "") + "주문 감사합니다.\n"
    + "카페·식당을 운영하시면 도매가로 받으실 수 있는 반곡점 납품몰도 있어요.\n"
    + "· 딸기·과일·야채·계란·두부 도매가\n· 5만 원 이상 원주 시내 무료배달 · 오늘 주문 → 내일 배달\n"
    + "· 상호와 사업자등록번호를 넣으시면 확인 후 도매가를 열어 드려요\n"
    + B2B_URL;
}
function b2bInviteBtnHtml(o){
  var k = b2bPhoneKey(o && o.phone);
  if (k.length < 9) return "";
  var at = b2bSentMap()[k];
  var when = at ? new Date(Number(at) + 9 * 3600000).toISOString().slice(5, 10).replace("-", "/") : "";
  return '<button type="button" data-b2b="' + esc(o.no) + '" title="이 손님에게 반곡점 도매몰 안내 문자 보내기 (직접 눌러야만 보냅니다)">'
    + (at ? '🏪 도매몰 안내함 ' + when : '🏪 도매몰 권하기') + '</button>';
}
function b2bCopy(text){
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(function(){ return true; }, function(){ return b2bCopyOld(text); });
  return Promise.resolve(b2bCopyOld(text));
}
function b2bCopyOld(text){
  try { var ta = document.createElement("textarea"); ta.value = text; ta.style.cssText = "position:fixed;left:-9999px"; document.body.appendChild(ta); ta.select(); var ok = document.execCommand("copy"); ta.remove(); return ok; } catch (e) { return false; }
}
function sendB2bInvite(no){
  var o = null;
  (state.orders || []).forEach(function(x){ if (x && String(x.no) === String(no)) o = x; });
  if (!o) return;
  var k = b2bPhoneKey(o.phone);
  if (k.length < 9){ toast("전화번호가 없어 보낼 수 없어요"); return; }
  var map = b2bSentMap();
  if (map[k] && !confirm("이 번호에는 이미 도매몰 안내를 보냈어요. 한 번 더 보낼까요?")) return;
  var text = b2bInviteText(o);
  var mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  map[k] = Date.now();
  try { localStorage.setItem(B2B_SENT_KEY, JSON.stringify(map)); } catch (e) {}
  if (mobile){
    location.href = "sms:" + k + "?&body=" + encodeURIComponent(text);   /* 문자 앱이 열리면 사장님이 보내기를 누릅니다 */
  } else {
    b2bCopy(text).then(function(ok){ toast(ok ? "안내 문구를 복사했어요 · " + o.phone + " 에 카톡·문자로 붙여 넣어 주세요" : "복사가 안 됐어요 · 휴대폰에서 눌러 주세요"); });
  }
  renderOrders();
}
function orderCardHtml(o){
  var st = oStatus(o);
  var h = '<article class="ocard st-' + st + (alarm.pending[o.no] ? ' isnew' : '') + '" data-no="' + esc(o.no) + '" data-order-id="' + esc(o.no) + '">';
  h += '<div class="ohead"><b class="ono">' + esc(o.no) + '</b><span class="otime' + (isToday(o.at) ? '' : ' prev') + '">' + esc((isToday(o.at) ? '' : dayTag(o.at) + ' ') + (o.time || hhmm(o.at))) + '</span>'
    +  '<span class="obadge ' + (o.mode === "pickup" ? "pickup" : "delivery") + '">' + (o.mode === "pickup" ? "🏪 포장" : "🛵 배달") + '</span>'
    +  '<span class="ost ' + st + '">' + statusLabel(o) + '</span></div>';
  h += '<div class="orows">'
    + '<div class="orow"><span>받는 시간</span><b class="slot">' + esc(slotText(o)) + '</b></div>'
    + '<div class="orow"><span>고객</span><b>' + esc(o.name) + ' · ' + esc(o.phone) + '</b>' + regularBadgeHtml(o) + '</div>'
    + payFlagsHtml(o)
    + secFlagHtml(o)
    + (o.mode === "delivery"
        ? '<div class="orow"><span>배달 주소</span><b>' + esc(o.addr || "—") + '</b></div>'
          + (o.gate ? '<div class="orow gate"><span>🔑 현관 비번</span><b>' + esc(o.gate) + '</b></div>' : '')
        : '<div class="orow"><span>수령 장소</span><b>매장(단구로 398 상가동 101호)</b></div>')
    + '</div>';
  h += '<div class="oitems">';
  (o.items || []).forEach(function(it){
    var unit = esc(it.unit || '');
    var optTxt = it.opt ? (it.unit && it.opt.indexOf(it.unit) > -1 ? ' · ' + esc(it.opt) : ' ' + unit + ' · ' + esc(it.opt)) : (unit ? ' ' + unit : '');
    h += '<div class="oit"><span class="n"><b>' + esc(it.name) + '</b>'
      + optTxt + ' × ' + it.qty
      + (it.pickupDeal ? ' <em class="pkt">🏪 포장가' + (it.deliveryPrice ? ' (배달 ' + money(it.deliveryPrice) + '원)' : '') + '</em>' : '') + '</span>'
      + '<span class="p">' + money(it.sum) + '원</span></div>';
  });
  h += '</div>';
  if (o.memo) h += '<div class="omemo">📝 ' + esc(o.memo) + '</div>';
  h += '<div class="osum"><span>상품 ' + money(o.sub) + '원</span>'
    + (o.disc > 0 ? '<span class="disc">포장 할인 -' + money(o.disc) + '원</span>' : '')
    + '<span>' + esc(o.pay || "결제") + (o.pay ? '' : '') + '</span>'
    + '<b class="tot">결제 ' + money(o.total) + '원</b></div>';
  /* 입금 확인 — 무통장입금 주문만. 누르면 paid:true, 자동 대조도 같은 함수(window.markOrderPaid)를 쓴다 */
  if (isBankOrder(o) && st !== "canceled"){
    var pd = isPaid(o), when = paidAtText(o);
    h += '<div class="opaid' + (pd ? ' ok' : '') + '" data-order-id="' + esc(o.no) + '">'
      + '<span class="pbadge">' + (pd
          ? '💰 입금 확인됨' + (when ? ' · ' + esc(when) : '') + (o.paidBy === 'auto' ? ' (자동)' : '')
          : '⏳ 입금 대기') + '</span>'
      + (isStaff() ? ''
          : '<button type="button" class="' + (pd ? 'undo' : 'do') + '" data-paid="' + (pd ? '0' : '1') + '"'
            + ' data-order-id="' + esc(o.no) + '" title="' + (pd ? '입금 확인을 풀고 미입금으로 되돌립니다' : '이 주문을 입금 확인으로 표시합니다') + '">'
            + (pd ? '↩️ 입금 취소' : '💰 입금 확인') + '</button>')
      + '</div>';
  }
  /* 이 주문만 영수증 한 장 인쇄 */
  h += '<div class="orcpt">'
    + '<button type="button" class="shopprint" data-shopprint="' + esc(o.no) + '" title="가게 영수증 프린터로 인쇄 (포스 PC 자동인쇄 프로그램이 켜져 있어야 해요)">🧾 가게 프린터로</button>'
    + '<button type="button" data-rcpt="' + esc(o.no) + '" title="이 주문 영수증 인쇄">🖨️ 영수증</button>'
    + (isStaff() ? '' : b2bInviteBtnHtml(o))
    + '</div>';
  if (st === "canceled"){
    h += '<div class="ocx"><b>❌ 취소된 주문</b>'
      + '<span>사유: ' + esc(o.cancelReason || "기타") + (hhmm(o.cancelAt) ? ' · ' + esc(hhmm(o.cancelAt)) : '') + '</span></div>';
  }
  var pick = o.mode === "pickup";
  var step3 = pick ? "ready" : "delivering";
  var back = (st === "canceled" && o.prevStatus && isLiveStatus(o.prevStatus)) ? o.prevStatus : "received";
  h += '<div class="oacts">';
  if (st === "received"){
    h += '<button class="primary" data-act="accepted">접수하기</button>';
  } else if (st === "accepted"){
    h += '<button class="primary" data-act="' + step3 + '">' + (pick ? "포장 준비 완료" : "배달 출발") + '</button>'
      +  '<button class="ghost" data-act="received">되돌리기</button>';
  } else if (st === "delivering" || st === "ready"){
    h += '<button class="primary" data-act="done">' + (pick ? "픽업 완료" : "배달 완료") + '</button>'
      +  '<button class="ghost" data-act="accepted">되돌리기</button>';
  } else if (st === "canceled"){
    if (!isStaff()) h += '<button class="ghost" data-act="' + back + '">↺ 주문 되돌리기</button>';
  } else {
    h += '<button class="done" disabled>✓ ' + (pick ? "픽업 완료" : "배달 완료") + '</button>'
      +  '<button class="ghost" data-act="' + step3 + '">되돌리기</button>';
  }
  h += '</div>';
  /* 진행 중인 주문(접수·배달·픽업 전)에는 주문 취소 버튼 */
  if (isLiveStatus(st) && !isStaff()){
    h += '<div class="oacts cx"><button class="danger" data-cancel="' + esc(o.no) + '">✕ 주문 취소</button></div>';
  }
  h += custBlockHtml(o.name, o.phone);
  h += '</article>';
  return h;
}
/* ── 주문 막은 손님 (2026-11-30) ── 번호 → 해시는 비동기라 한 번 계산해 두고 다시 그린다 */
var phoneHashCache = {}, phoneHashWait = {};
function cachedPhoneHash(phone){
  var d = phoneDigits(phone);
  if (d.length < 9) return "";
  if (phoneHashCache[d] !== undefined) return phoneHashCache[d];
  if (!phoneHashWait[d]){
    phoneHashWait[d] = true;
    phoneHash(d).then(function(h){
      phoneHashCache[d] = h || "";
      clearTimeout(cachedPhoneHash.t);
      cachedPhoneHash.t = setTimeout(function(){ renderOrders(); if (state.tab === "claims") renderClaims(); }, 30);
    });
  }
  return "";
}
function custBlockedEntry(phone){ return blockedEntry(state.catalog, cachedPhoneHash(phone)); }
function custBlockHtml(name, phone){
  if (phoneDigits(phone).length < 9) return "";
  var be = custBlockedEntry(phone);
  if (be){
    return '<div class="cblk on"><b>⛔ 주문 막은 손님</b><span>이 번호로는 배달·포장 주문이 접수되지 않아요</span>'
      + (isStaff() || be.fixed ? '' : '<button type="button" data-blockphone="' + esc(phone) + '" data-blockname="' + esc(name || "") + '">해제</button>') + '</div>';
  }
  if (isStaff()) return "";
  return '<div class="cblk"><button type="button" data-blockphone="' + esc(phone) + '" data-blockname="' + esc(name || "") + '">🚫 이 손님 주문 막기</button></div>';
}
function toggleCustBlock(name, phone){
  if (isStaff()){ toast("손님 차단은 사장님 계정에서 해 주세요"); return; }
  phoneHash(phone).then(function(h){
    if (!h){ toast("번호를 확인할 수 없어요"); return; }
    phoneHashCache[phoneDigits(phone)] = h;
    var label = maskName(name) + " · " + maskPhone(phone);
    var be = blockedEntry(state.catalog, h);
    if (be){
      if (be.fixed){ toast("기본 명단에 있는 손님이에요 · 해제는 Claude에게 말씀해 주세요"); return; }
      if (!window.confirm(label + " 손님 차단을 풀까요?\n다시 배달·포장 주문을 할 수 있게 됩니다.")) return;
      patchItem(BLOCK_ITEM_KEY, function(it){
        it.list = (it.list || []).filter(function(x){ return x && x.h !== h; });
        if (!it.list.length) delete it.list;
      });
      toast(label + " 차단을 풀었어요");
    } else {
      if (!window.confirm(label + " 손님의 주문을 막을까요?\n\n이 번호로는 배달·포장 모두 주문이 접수되지 않고,\n'가게로 문의해 주세요' 안내만 나와요.")) return;
      patchItem(BLOCK_ITEM_KEY, function(it){
        it.list = (it.list || []).filter(function(x){ return x && x.h !== h; });
        it.list.push({h: h, label: label, at: Date.now()});
      });
      toast(label + " 손님 주문을 막았어요");
    }
    renderOrders();
    if (state.tab === "claims") renderClaims();
  });
}
function unblockHash(h){
  if (isStaff()) return;
  var be = blockedEntry(state.catalog, h);
  if (!be || be.fixed) return;
  if (!window.confirm((be.label || "이 손님") + " 차단을 풀까요?")) return;
  patchItem(BLOCK_ITEM_KEY, function(it){
    it.list = (it.list || []).filter(function(x){ return x && x.h !== h; });
    if (!it.list.length) delete it.list;
  });
  toast((be.label || "손님") + " 차단을 풀었어요");
  renderOrders();
}
/* 주문 탭 아래 '주문 막은 손님' 명단 */
function renderBlockedBox(){
  var box = $("#blockedBox");
  if (!box) return;
  var l = blockedList(state.catalog);
  if (!l.length){ box.innerHTML = ""; box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = '<details class="blkbox"><summary>⛔ 주문 막은 손님 <em>' + l.length + '명</em></summary>'
    + '<p>이 번호들로는 배달·포장 주문이 접수되지 않아요. (번호는 가려서 저장돼요)</p>'
    + l.map(function(x){
        return '<div class="blkrow"><b>' + esc(x.label || "손님") + '</b>'
          + '<span>' + (x.fixed ? esc(x.reason || "기본 명단") : (x.at ? esc(dayTag(x.at)) + ' 막음' : '')) + '</span>'
          + (x.fixed || isStaff() ? '' : '<button type="button" data-unblockh="' + esc(x.h) + '">해제</button>') + '</div>';
      }).join("") + '</details>';
}
function renderOrders(){
  renderBlockedBox();
  var today = todayOrders();
  regularCounts = countRegulars(state.orders);
  $("#tabOrderNum").textContent = today.length;
  var sales = 0, wait = 0;
  today.forEach(function(o){
    if (oStatus(o) === "canceled") return;      /* 취소된 주문은 매출·준비 건수에서 뻔다 */
    if (todayMoney(o)) sales += Number(o.total || 0);   /* 어제 접수·오늘 배달은 오늘 매출로 */
    if (oStatus(o) !== "done") wait++;
  });
  $("#sumCount").textContent = today.length + "건";
  $("#sumSales").textContent = money(sales) + "원";
  $("#sumWait").textContent = wait + "건";

  var cnt = {all: today.length, received: 0, accepted: 0, delivering: 0, ready: 0, done: 0, canceled: 0, active: 0, delivery: 0, pickup: 0, unpaid: 0};
  today.forEach(function(o){
    var st = oStatus(o);
    cnt[st] = (cnt[st] || 0) + 1;
    if (st !== "received" && st !== "done") cnt.active++;
    cnt[o.mode] = (cnt[o.mode] || 0) + 1;
    if (isBankOrder(o) && !isPaid(o) && st !== "canceled") cnt.unpaid++;   /* 돈이 아직 안 들어온 주문 */
  });
  $$("#filters button").forEach(function(b){
    var f = b.getAttribute("data-f");
    var em = b.querySelector("em");
    if (em) em.textContent = cnt[f] || 0;
    b.classList.toggle("on", f === state.filter);
  });

  var list = filteredOrders();
  var printList = list.filter(function(o){ return oStatus(o) !== "canceled"; });
  renderPrintBar(printList.length);
  var box = $("#orderList");
  if (!list.length){
    box.innerHTML = '<div class="oempty"><span class="em">🧾</span><b>' + (today.length ? "이 조건에 맞는 주문이 없어요" : "오늘 들어온 주문이 없어요") + '</b>'
      + '손님 화면에서 주문하면 여기에 바로 들어와요.'
      + '</div>';
    return;
  }
  box.innerHTML = list.map(orderCardHtml).join("");
}
