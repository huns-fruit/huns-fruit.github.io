/* admin/4-print.js — 영수증·가게 프린터 인쇄, 주문 취소, 사진 접수 처리
   admin 화면 코드를 나눈 4/6번째 파일. 모두 전역 함수이고, HTML 에서 1→6 순서로 불러온다. */
/* ── 영수증 인쇄 ───────────────────────────────────────────
   주문 카드의 ‘🖨️ 영수증’ 또는 목록 위 ‘오늘 주문 영수증 인쇄’로 인쇄 창을 연다.
   주문 1건 = 한 장(80mm 영수증 프린터), A4는 두 칸으로 나눠 뽑을 수 있다.
   사업자 정보는 core.js 의 STORE 한 곳에서만 가져와 화면마다 달라지지 않게 한다. */
function renderPrintBar(n){
  var tx = $("#printAllTx"), num = $("#printAllNum"), btn = $("#printAll");
  if (tx) tx.textContent = state.filter === "all" ? "🖨️ 오늘 주문 영수증 인쇄" : "🖨️ 이 목록 영수증 인쇄";
  if (num) num.textContent = n;
  if (btn) btn.disabled = !n;
}
function rcptWhen(o){
  var v = tsMs(o && o.at);
  if (!v) return "—";
  var d = new Date(v);
  return d.getFullYear() + "-" + pad(d.getMonth()+1) + "-" + pad(d.getDate())
    + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
}
function rcptPhone(p){
  var d = String(p || "").replace(/\D/g, "");
  if (d.length === 11) return d.slice(0,3) + "-" + d.slice(3,7) + "-" + d.slice(7);
  if (d.length === 10) return d.slice(0,3) + "-" + d.slice(3,6) + "-" + d.slice(6);
  return String(p || "");
}
function rcptLine(label, val, cls){
  return '<div class="rl' + (cls ? " " + cls : "") + '"><span>' + label + '</span><b>' + val + '</b></div>';
}
function receiptInnerHtml(o){
  var st = oStatus(o), pick = o.mode === "pickup";
  var its = o.items || [], sum = 0, i;
  for (i = 0; i < its.length; i++) sum += Number(its[i].sum) || 0;
  var disc = Number(o.disc) || 0, total = Number(o.total) || 0;
  var h = '<section class="receipt">';
  h += '<div class="rhead"><b class="rstore">' + esc(STORE.name) + ' <i>' + esc(STORE.branch) + '</i></b>'
    + (st === "canceled" ? '<span class="rcx">취소된 주문 · ' + esc(o.cancelReason || "기타") + '</span>' : '')
    + '</div>';
  h += '<div class="rbiz">사업자등록번호 ' + esc(STORE.biz) + ' · 대표 ' + esc(STORE.owner) + '</div>'
    + '<div class="rbiz">TEL ' + esc(STORE.tel) + '</div>'
    + '<div class="rbiz">' + esc(STORE.addr) + '</div>'
    + '<div class="rbiz">통신판매업 ' + esc(STORE.mailorder) + '</div>';
  h += '<div class="rsep"></div>';
  h += rcptLine("주문번호", esc(o.no));
  h += rcptLine("주문일시", esc(rcptWhen(o)));
  h += rcptLine("수령방식", pick ? "🏪 포장 (매장 픽업)" : "🛵 배달");
  h += rcptLine("희망일시", esc(slotText(o)));
  h += rcptLine("진행상태", esc(statusLabel(o)));
  h += '<div class="rsep"></div>';
  h += rcptLine("고객명", esc(o.name || "—"));
  h += rcptLine("연락처", esc(rcptPhone(o.phone)));
  if (pick){
    h += rcptLine("수령장소", esc(STORE.addr));
  } else {
    h += rcptLine("배달주소", esc(o.addr || "—"));
    var gate = String(o.gate || "").trim();
    /* ‘없음’·‘-’ 같은 빈 값은 영수증에 찍지 않는다 */
    if (gate && !/^(없음|-|없어요|없습니다)$/.test(gate)) h += rcptLine("공동현관", esc(gate), "gate");
  }
  if (o.memo) h += rcptLine("요청사항", esc(o.memo));
  h += '<div class="rsep"></div>';
  h += '<table class="ritems"><thead><tr><th class="nm">품목</th><th class="q">수량</th><th class="u">단가</th><th class="s">금액</th></tr></thead><tbody>';
  if (!its.length) h += '<tr><td class="nm" colspan="4">품목 없음</td></tr>';
  for (i = 0; i < its.length; i++){
    var it = its[i];
    var unit = it.unit ? String(it.unit) : "";
    var opt = (it.opt && it.opt !== unit) ? String(it.opt) : "";
    var spec = unit + (opt ? (unit ? " · " : "") + opt : "");
    var qty = Number(it.qty) || 1;
    var price = Number(it.price);
    if (!isFinite(price) || price <= 0) price = Math.round((Number(it.sum) || 0) / qty);
    h += '<tr><td class="nm">' + esc(it.name || "")
      + (spec ? ' <i>' + esc(spec) + '</i>' : '') + '</td>'
      + '<td class="q">' + qty + '</td>'
      + '<td class="u">' + money(price) + '</td>'
      + '<td class="s">' + money(Number(it.sum) || 0) + '</td></tr>';
  }
  h += '</tbody></table>';
  h += '<div class="rtot">'
    + '<div class="tr"><span>상품합계</span><b>' + money(sum) + '원</b></div>'
    + '<div class="tr"><span>배달비</span><b>무료</b></div>'
    + (disc > 0 ? '<div class="tr"><span>할인</span><b>-' + money(disc) + '원</b></div>' : '')
    + '<div class="tr grand"><span>총 결제금액</span><b>' + money(total) + '원</b></div>'
    + '</div>';
  var pay = String(o.pay || "무통장입금");
  h += '<div class="rpay"><span>결제수단</span><b>' + esc(pay) + '</b></div>';
  if (pay.indexOf("무통장") > -1)
    h += '<div class="rpay sub"><span></span><i>' + esc(BANK.bank + ' ' + BANK.no + ' (예금주 ' + BANK.holder + ')') + '</i></div>';
  h += '<div class="rpay"><span>입금자명</span><b>' + esc(o.depositor || "—") + '</b></div>';
  h += '<div class="rpay"><span>현금영수증</span><b>'
    + (o.receiptNo && o.receiptType && o.receiptType !== "none" ? esc(rcptLabel(o)) + ' ' + esc(o.receiptNo) : '미신청')
    + '</b></div>';
  h += '<div class="rfoot">주문해 주셔서 감사합니다</div>'
    + '<div class="rnote">' + esc(STORE.name) + ' ' + esc(STORE.branch) + ' · 문의 ' + esc(STORE.tel) + '</div>';
  h += '</section>';
  return h;
}
var RCPT_CSS = [
  '*{box-sizing:border-box}',
  'html,body{margin:0;padding:0}',
  'body{background:#E9EDF0;color:#111;font-family:Pretendard,"Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}',
  '.toolbar{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;background:#fff;border-bottom:1px solid #DDE1E4}',
  '.toolbar button{height:42px;padding:0 16px;border-radius:10px;font-size:14px;font-weight:800;border:1px solid #DDE1E4;background:#fff;color:#333;cursor:pointer}',
  '.toolbar .go{background:#2AC1BC;border-color:#2AC1BC;color:#fff}',
  '.toolbar .hint{flex:1 1 100%;margin:0;font-size:12px;color:#6B7075;line-height:1.5}',
  '.sheet{width:80mm;margin:14px auto 26px}',
  '.receipt{position:relative;width:80mm;background:#fff;padding:5mm 4mm;margin:0 0 12px;box-shadow:0 2px 10px rgba(0,0,0,.09);font-size:11px;line-height:1.45;letter-spacing:-.1px;page-break-after:always;break-after:page}',
  '.receipt:last-child{page-break-after:auto;break-after:auto}',
  '.rhead{text-align:center}',
  '.rstore{display:block;font-size:18px;font-weight:800;letter-spacing:-.7px}',
  '.rstore i{font-style:normal;font-size:12px;font-weight:800;color:#12A39E}',
  '.rcx{display:block;margin-top:3px;font-size:11px;font-weight:800;color:#B3342B}',
  '.rbiz{text-align:center;font-size:9.5px;color:#444;line-height:1.5;word-break:keep-all;overflow-wrap:anywhere}',
  '.rsep{border-top:1px dashed #9AA0A6;margin:5px 0}',
  '.rl{display:flex;gap:6px;font-size:10.5px;line-height:1.55}',
  '.rl>span{flex:0 0 54px;color:#666;font-weight:700}',
  '.rl>b{flex:1 1 auto;min-width:0;font-weight:800;word-break:keep-all;overflow-wrap:anywhere}',
  '.rl.gate>b{color:#B3342B}',
  '.ritems{width:100%;border-collapse:collapse;margin-top:2px;font-size:10.5px;table-layout:fixed}',
  '.ritems th{font-size:9px;color:#666;font-weight:800;text-align:right;padding:0 0 3px;border-bottom:1px solid #CCC}',
  '.ritems th.nm{text-align:left;width:46%}',
  '.ritems th.q{width:11%}',
  '.ritems th.u{width:21%}',
  '.ritems th.s{width:22%}',
  '.ritems td{padding:3px 0;vertical-align:top;border-bottom:1px dotted #E3E6E8}',
  '.ritems td.nm{text-align:left;word-break:keep-all;overflow-wrap:anywhere}',
  '.ritems td.nm i{font-style:normal;color:#666;font-size:9.5px}',
  '.ritems td.q,.ritems td.u,.ritems td.s{text-align:right;white-space:nowrap;padding-left:3px}',
  '.ritems td.s{font-weight:800}',
  '.ritems tr.ev td{background:#FFFBEA}',
  '.rtot{margin-top:4px;font-size:10.5px}',
  '.rtot .tr{display:flex;justify-content:space-between;gap:8px;padding:1.5px 0}',
  '.rtot .tr span{color:#555}',
  '.rtot .tr b{font-weight:800}',
  '.rtot .grand{margin-top:3px;padding-top:4px;border-top:1.5px solid #222}',
  '.rtot .grand span{font-size:12px;font-weight:800;color:#111}',
  '.rtot .grand b{font-size:15px;letter-spacing:-.4px}',
  '.rpay{display:flex;gap:6px;margin-top:3px;font-size:10px;line-height:1.5;word-break:keep-all;overflow-wrap:anywhere}',
  '.rpay span{flex:0 0 54px;color:#666;font-weight:700}',
  '.rpay b{flex:1 1 auto;min-width:0;font-weight:800}',
  '.rpay.sub{margin-top:-1px}',
  '.rpay i{font-style:normal;color:#555;font-size:9.5px;flex:1 1 auto;min-width:0}',
  '.rfoot{margin-top:7px;text-align:center;font-size:10.5px;font-weight:800;color:#333}',
  '.rnote{margin-top:2px;text-align:center;font-size:9px;color:#777}',
  'html.a4 .sheet{width:auto;max-width:196mm;margin:14px auto;display:grid;grid-template-columns:1fr 1fr;gap:6mm;align-items:start}',
  'html.a4 .receipt{width:auto;padding:4mm;margin:0;border:1px dashed #C9CDD1;box-shadow:none;page-break-after:auto;break-after:auto;page-break-inside:avoid;break-inside:avoid}',
  '@page{size:80mm auto;margin:3mm 2mm}',
  '@media print{',
  '  body{background:#fff}',
  '  .no-print{display:none!important}',
  '  .sheet{width:auto;max-width:none;margin:0;display:block}',
  '  .receipt{width:76mm;margin:0 auto;padding:0;box-shadow:none;border:0;page-break-after:always;break-after:page}',
  '  .receipt:last-child{page-break-after:auto;break-after:auto}',
  '  html.a4 .sheet{display:grid;grid-template-columns:1fr 1fr;gap:6mm}',
  '  html.a4 .receipt{width:auto;margin:0;padding:3mm;border:1px dashed #C9CDD1;page-break-after:auto;break-after:auto;page-break-inside:avoid;break-inside:avoid}',
  '}'
].join("\n");
function receiptDocHtml(list, title){
  var body = list.map(receiptInnerHtml).join("");
  if (!body) body = '<section class="receipt"><div class="rhead"><b class="rstore">인쇄할 주문이 없습니다</b></div></section>';
  return '<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<title>' + esc(title) + '</title><style>' + RCPT_CSS + '</style></head><body>'
    + '<div class="toolbar no-print">'
    + '<button class="go" id="rcptPrint" type="button">🖨️ 인쇄 / PDF 저장</button>'
    + '<button id="rcptA4" type="button">A4 두 칸</button>'
    + '<button id="rcptClose" type="button">닫기</button>'
    + '<p class="hint">영수증 프린터(80mm)는 그대로 인쇄하세요 · A4로 뽑을 때는 ‘A4 두 칸’을 누르고 인쇄 · ' + list.length + '장</p>'
    + '</div><div class="sheet">' + body + '</div>'
    + '<script>'
    + 'document.getElementById("rcptPrint").onclick=function(){window.print();};'
    + 'document.getElementById("rcptA4").onclick=function(){document.documentElement.classList.toggle("a4");};'
    + 'document.getElementById("rcptClose").onclick=function(){window.close();};'
    + '</scr' + 'ipt></body></html>';
}
/* 인쇄 창을 열고 영수증을 그린다. 팝업이 막히면 이 화면의 iframe으로 인쇄한다. */
function openReceiptWindow(list){
  if (!list || !list.length){ toast("인쇄할 주문이 없어요"); return; }
  var sorted = list.slice().sort(function(a, b){ return (tsMs(a.at) || 0) - (tsMs(b.at) || 0); });
  var title = STORE.name + " " + STORE.branch + " 주문 영수증 " + sorted.length + "장 · " + dayStr();
  var html = receiptDocHtml(sorted, title);
  var w = null;
  try { w = window.open("", "_blank"); } catch(e){ w = null; }
  if (w){
    try {
      w.document.open();
      w.document.write(html);
      w.document.close();
      try { w.focus(); } catch(e){}
      toast("영수증 " + sorted.length + "장을 열었어요 · 인쇄 버튼을 누르세요");
      return;
    } catch(e){}
  }
  printReceiptFallback(html);
}
function printReceiptFallback(html){
  var f = document.createElement("iframe");
  f.setAttribute("aria-hidden", "true");
  f.setAttribute("title", "영수증 인쇄");
  f.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
  document.body.appendChild(f);
  try {
    var d = f.contentDocument || (f.contentWindow && f.contentWindow.document);
    d.open(); d.write(html); d.close();
  } catch(e){ toast("영수증 창을 열지 못했어요 · 팝업 차단을 풀어 주세요"); return; }
  setTimeout(function(){
    try { f.contentWindow.focus(); f.contentWindow.print(); toast("인쇄 창을 열었어요"); }
    catch(e){ toast("영수증 창을 열지 못했어요 · 팝업 차단을 풀어 주세요"); }
    setTimeout(function(){ if (f.parentNode) f.parentNode.removeChild(f); }, 60000);
  }, 350);
}
function printOrderReceipt(no){
  var list = state.orders, found = null;
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].no === no){ found = list[i]; break; }
  if (!found){ toast("주문을 찾지 못했어요 · 새로고침해 주세요"); return; }
  openReceiptWindow([found]);
}
/* ── 가게 프린터로 다시 인쇄 ──
   폰에서 누르면 공용 DB의 주문 data 에 printReq(누른 시각)를 적는다.
   포스 PC 의 '훈이네 영수증 자동인쇄기'가 5초마다 보고, 처음 보는 printReq 면 세우테크 프린터로 한 장 뽑는다.
   (같은 printReq 는 다시 뽑지 않으므로 상태 변경 때 함께 올라가도 중복 인쇄되지 않는다) */
var shopPrintBusy = {};
function sendShopPrint(no){
  if (!sbOn()){ toast("인터넷 연결을 확인해 주세요"); return; }
  if (shopPrintBusy[no]) return;
  var list = readOrders(), found = null;
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].no === no){ found = list[i]; break; }
  if (!found){ toast("주문을 찾지 못했어요 · 새로고침해 주세요"); return; }
  found.printReq = Date.now();
  writeOrders(list);
  shopPrintBusy[no] = true;
  function send(left){
    return sbCall("retail_orders", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify([{ id: no, data: found, status: oStatus(found), created_at: isoAt(found.at), updated_at: isoAt() }])
    }).then(function(){ return true; }).catch(function(){
      if (left <= 0) return false;
      return new Promise(function(r){ setTimeout(r, 1200); }).then(function(){ return send(left - 1); });
    });
  }
  send(1).then(function(ok){
    shopPrintBusy[no] = false;
    toast(ok ? "🧾 가게 프린터로 보냈어요 · 5~10초 안에 나와요 (포스 PC 프로그램이 켜져 있어야 해요)"
             : "보내지 못했어요 · 인터넷 연결을 확인하고 다시 눌러 주세요");
  });
}
/* 목록 위 일괄 인쇄 — 지금 필터에 보이는 주문 중 취소된 주문만 뺀다 */
function printAllReceipts(){
  var list = filteredOrders().filter(function(o){ return oStatus(o) !== "canceled"; });
  if (!list.length){
    toast(state.filter === "canceled" ? "취소된 주문은 영수증을 뽑지 않아요" : "지금 인쇄할 주문이 없어요");
    return;
  }
  openReceiptWindow(list);
}
function setStatus(no, next){
  if (isStaff()){
    if (next === "canceled"){ toast("직원 계정은 주문을 취소할 수 없어요"); return; }
    var cur0 = null, l0 = readOrders();
    for (var k=0;k<l0.length;k++) if (l0[k].no === no){ cur0 = l0[k]; break; }
    if (cur0 && oStatus(cur0) === "canceled"){ toast("취소된 주문은 사장님 계정에서 되돌려 주세요"); return; }
  }
  if (next !== "received") markAck(no);   /* 상태를 바꾸면 새 주문 알림은 끝난 것 */
  var TOAST = {received: "새 주문으로 되돌렸어요", accepted: "접수했어요 · 손님 화면에 ‘주문 접수’로 보여요",
               delivering: "배달 출발로 바꿨어요 · 손님 화면에 ‘🚚 배달 시작’",
               ready: "포장 준비 완료 · 손님 화면에 ‘🛍️ 픽업 가능’",
               done: "완료 처리했어요 · 손님 화면에 바로 보여요",
               canceled: "주문을 취소했어요 · 손님 화면에 ‘❌ 주문 취소’로 보여요"};
  var list = readOrders();
  for (var i=0;i<list.length;i++){
    if (list[i].no === no){
      list[i].status = next;
      list[i].statusAt = Date.now();
      /* 끝난 주문에는 공동현관 비밀번호를 남기지 않는다 (2026-11-29 보안 강화) */
      if (next === "done" && list[i].gate){ delete list[i].gate; list[i].gateCleared = true; }
      if (next !== "canceled") clearCancelFields(list[i]);   /* 취소를 물리면 취소 기록도 지운다 */
      break;
    }
  }
  writeOrders(list);
  pushOrderStatus(no, next).then(function(ok){
    if (!ok && sbOn()) warnSaveFail(no + " 주문 상태를 공용 DB에 저장하지 못했어요. 손님 화면에는 아직 이전 상태로 보여요.");
  });
  renderOrders();
  renderBanner(); refreshAlarmUI(); ensureRinging();
  toast(TOAST[next] || "상태를 바꿨어요");
}

/* ── 주문 취소 (사장님) ─────────────────────────────
   진행 중인 주문 카드의 ‘주문 취소’ → 사유를 고르면 canceled 로 바뀌고
   취소 사유·취소 시각·되돌릴 상태(prevStatus)를 주문에 함께 저장한다.
   손님 화면은 5초 폴링으로 status=’canceled’ 를 받아 바로 취소 화면으로 바뀐다. */
function cancelOrder(no, reason){
  if (isStaff()){ closeCancel(); toast("직원 계정은 주문을 취소할 수 없어요"); return; }
  var list = readOrders(), found = null;
  for (var i=0;i<list.length;i++) if (list[i].no === no){ found = list[i]; break; }
  if (!found) return;
  var prev = oStatus(found);
  if (!isLiveStatus(prev)) return;            /* 완료·이미 취소된 주문은 취소 불가 */
  found.prevStatus = prev;
  found.status = "canceled";
  found.cancelReason = reason || "기타";
  found.cancelAt = Date.now();
  found.statusAt = Date.now();
  writeOrders(list);
  markAck(no);                 /* 새 주문 알림이 울리던 중이면 취소와 함께 멈춘다 */
  pushOrderStatus(no, "canceled").then(function(ok){
    if (!ok && sbOn()) warnSaveFail(no + " 주문 취소를 공용 DB에 올리지 못했어요. 손님 화면에는 아직 취소로 안 보여요.");
  });
  closeCancel();
  renderOrders();
  alarmSync();
  toast("주문을 취소했어요 · 손님 화면에 ‘❌ 주문 취소’로 보여요");
}
function openCancel(no){
  if (isStaff()){ toast("직원 계정은 주문을 취소할 수 없어요"); return; }
  var list = readOrders(), found = null;
  for (var i=0;i<list.length;i++) if (list[i].no === no){ found = list[i]; break; }
  if (!found) return;
  var pick = found.mode === "pickup";
  var h = '<div class="cxcard" role="dialog" aria-modal="true" aria-labelledby="cxTitle">'
    + '<div class="cxhead" id="cxTitle">✕ 주문을 취소할까요?</div>'
    + '<div class="cxwho"><b>' + esc(found.no) + '</b> · ' + esc(found.name || "손님") + ' · '
    +   (pick ? "🏪 포장" : "🛵 배달") + ' · ' + money(found.total || 0) + '원</div>'
    + '<p class="cxp">취소하면 손님 화면에 <b>❌ 주문 취소</b>로 바로 보입니다. 취소 사유를 골라 주세요.</p>'
    + '<div class="cxopts">';
  CANCEL_REASONS.forEach(function(r){
    h += '<button type="button" data-cx="' + esc(r) + '" data-cxno="' + esc(found.no) + '">' + esc(r) + '</button>';
  });
  h += '</div><div class="cxact"><button type="button" class="cxno" id="cxClose">그만두기</button></div>'
    + '<div class="cxhint">잘못 눌렀다면 취소된 주문 카드에서 <b>↺ 주문 되돌리기</b>를 누르면 됩니다.</div>'
    + '</div>';
  var box = $("#cxModal");
  if (!box) return;
  box.innerHTML = h;
  box.hidden = false;
}
function closeCancel(){
  var box = $("#cxModal");
  if (!box) return;
  box.hidden = true; box.innerHTML = "";
}

/* ── 사진 접수 ──────────────────────────── */
function readClaims(){
  try { var d = JSON.parse(localStorage.getItem(CLAIM_KEY) || "[]"); return Array.isArray(d) ? d : []; }
  catch(e){ return []; }
}
function writeClaims(list){
  try { localStorage.setItem(CLAIM_KEY, JSON.stringify(list.slice(0, 12))); } catch(e){}
  state.claims = list;
}
function cStatusLabel(c){
  if (!c) return "";
  if (c.status === "done") return "보상 완료";
  if (c.status === "rejected") return "반려";
  return "확인중";
}
function filteredClaims(){
  var f = state.cf;
  if (f === "all") return state.claims;
  return state.claims.filter(function(c){ return (c.status || "checking") === f; });
}
function claimCardHtml(c){
  var st = c.status || "checking";
  var h = '<article class="ccard st-' + st + '" data-cno="' + esc(c.no) + '">';
  h += '<div class="chead"><b class="cno">' + esc(c.no) + '</b><span class="ctime">' + esc(c.time || hhmm(c.at)) + '</span>'
    + '<span class="cst ' + st + '">' + cStatusLabel(c) + '</span></div>';
  h += '<div class="orows">'
    + '<div class="orow"><span>품목</span><b>' + esc(c.itemLabel || "—") + '</b></div>'
    + '<div class="orow"><span>사유</span><b>' + esc(c.reason || "—") + '</b></div>'
    + (c.orderNo ? '<div class="orow"><span>주문</span><b>' + esc(c.orderNo) + '</b></div>' : '')
    + '<div class="orow"><span>고객</span><b>' + esc(c.name || "—") + ' · ' + esc(c.phone || "—") + '</b></div>'
    + '</div>';
  if (c.photos && c.photos.length){
    h += '<div class="cphotos">';
    for (var i=0;i<c.photos.length;i++){
      h += '<button data-photo="' + i + '" aria-label="사진 ' + (i+1) + ' 크게 보기"><img src="' + esc(c.photos[i]) + '" alt="접수 사진 ' + (i+1) + '"></button>';
    }
    h += '</div>';
  } else {
    h += '<p class="cnopic">사진이 저장되지 않은 접수예요 · 손님께 다시 받아 주세요</p>';
  }
  if (c.memo) h += '<div class="omemo">📝 ' + esc(c.memo) + '</div>';
  h += '<div class="oacts">';
  if (st === "checking"){
    h += '<button class="primary" data-cact="done">보상 완료</button>'
      +  '<button class="ghost" data-cact="rejected">반려</button>';
  } else {
    h += '<button class="done" disabled>✓ ' + cStatusLabel(c) + '</button>'
      +  '<button class="ghost" data-cact="checking">확인중으로</button>';
  }
  h += '</div>' + custBlockHtml(c.name, c.phone) + '</article>';
  return h;
}
function renderClaimNums(){
  var wait = 0, done = 0;
  state.claims.forEach(function(c){
    var st = c.status || "checking";
    if (st === "checking") wait++;
    if (st === "done") done++;
  });
  var n = $("#tabClaimNum");
  if (n) n.textContent = wait;
  if ($("#clWait")){
    $("#clWait").textContent = wait + "건";
    $("#clDone").textContent = done + "건";
    $("#clAll").textContent = state.claims.length + "건";
  }
}
function renderClaims(){
  renderClaimNums();
  var cnt = {all: state.claims.length, checking: 0, done: 0, rejected: 0};
  state.claims.forEach(function(c){
    var st = c.status || "checking";
    cnt[st] = (cnt[st] || 0) + 1;
  });
  $$("#clFilters button").forEach(function(b){
    var f = b.getAttribute("data-cf");
    var em = b.querySelector("em");
    if (em) em.textContent = cnt[f] || 0;
    b.classList.toggle("on", f === state.cf);
  });
  var box = $("#claimList");
  if (!box) return;
  var list = filteredClaims();
  if (!list.length){
    box.innerHTML = '<div class="oempty"><span class="em">📷</span><b>' + (state.claims.length ? "이 조건에 맞는 접수가 없어요" : "아직 사진 접수가 없어요") + '</b>'
      + '손님 화면에서 ‘사진 접수’를 누르면 여기에 들어옵니다.</div>';
    return;
  }
  box.innerHTML = list.map(claimCardHtml).join("");
}
function setClaimStatus(no, next){
  if (isStaff()){ toast("사진 접수 처리는 사장님 계정에서 해 주세요"); return; }
  var list = readClaims();
  for (var i=0;i<list.length;i++){
    if (list[i].no === no){
      list[i].status = next;
      list[i].statusAt = Date.now();
      break;
    }
  }
  writeClaims(list);
  pushClaimStatus(no, next);
  renderClaims();
  toast(next === "done" ? "보상 완료로 처리했어요" : (next === "rejected" ? "반려로 처리했어요" : "확인중으로 되돌렸어요"));
}
