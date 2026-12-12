/* admin/2-alerts.js — 새 주문 알림음·감지, 토글, 화면 꺼짐 방지
   admin 화면 코드를 나눈 2/6번째 파일. 모두 전역 함수이고, HTML 에서 1→6 순서로 불러온다. */
/* ── 새 주문 알림음 · 화면 알림 (배민 사장님앱 스타일) ─────────
   브라우저는 사장님이 한 번 눌러야 소리를 허락한다(자동재생 차단).
   5초마다 주문을 받아 오면서 처음 보는 '접수' 주문이 있으면 확인할 때까지 울린다.
   ※ 소리는 mp3 파일 없이 Web Audio로 만든다(딩동~ 딩동~). */
var ALARM_KEY    = "hoonie_retail_alarm_v1";
var RING_MS      = 12000;               /* 접수 확인 전 반복 간격 */
var ALARM_WINDOW = 30 * 60 * 1000;      /* 이보다 오래된 미확인 주문은 조용히 지나간다 */
var alarm = {
  on: false, seeded: false, ack: {}, pending: {}, ctx: null, sig: "",
  timer: null, lastRing: 0, titleTimer: null, baseTitle: document.title
};
var keepWanted = false, wakeLock = null;

function alarmRead(){
  try {
    var d = JSON.parse(localStorage.getItem(ALARM_KEY) || "{}") || {};
    alarm.on = !!d.on;
    alarm.seeded = !!d.seeded;
    if (d.ack && typeof d.ack === "object") alarm.ack = d.ack;
  } catch(e){}
}
function alarmSave(){
  try {
    var ack = alarm.ack, keys = Object.keys(ack);
    if (keys.length > 200){
      keys.sort(function(a, b){ return (ack[b] || 0) - (ack[a] || 0); });
      for (var i = 200; i < keys.length; i++) delete ack[keys[i]];
    }
    localStorage.setItem(ALARM_KEY, JSON.stringify({on: alarm.on, seeded: alarm.seeded, ack: ack}));
  } catch(e){}
}

/* ── 소리: Web Audio 차임벨 ── */
function ensureAudio(){
  try {
    if (!alarm.ctx){
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      alarm.ctx = new AC();
    }
    if (alarm.ctx.state === "suspended" && alarm.ctx.resume){
      alarm.ctx.resume().catch(function(){});
    }
    return true;
  } catch(e){ return false; }
}
function audioRunning(){ return !!(alarm.ctx && alarm.ctx.state === "running"); }
function bellAt(t0, freq, dur, vol){
  var ctx = alarm.ctx, g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  g.connect(ctx.destination);
  var parts = [[1, 1], [2, 0.32], [3.01, 0.15], [4.17, 0.06]];
  for (var i = 0; i < parts.length; i++){
    var o = ctx.createOscillator(), pg = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(freq * parts[i][0], t0);
    pg.gain.value = parts[i][1];
    o.connect(pg); pg.connect(g);
    o.start(t0); o.stop(t0 + dur + 0.06);
  }
}
function bellPattern(pairs){
  var ctx = alarm.ctx;
  if (!ctx) return;
  var base = ctx.currentTime + 0.03, n = pairs || 2;
  for (var k = 0; k < n; k++){
    var b = base + k * 0.85;          /* 딩-동~ */
    bellAt(b, 1046.50, 0.50, 0.42);
    bellAt(b + 0.20, 783.99, 0.95, 0.44);
  }
}
function playChime(pairs){
  if (!alarm.on) return;
  if (!ensureAudio()) return;
  var now = Date.now();
  if (now - alarm.lastRing < 800) return;   /* 소리 겹침 방지 */
  alarm.lastRing = now;
  var ctx = alarm.ctx;
  if (ctx.state === "suspended" && ctx.resume){
    ctx.resume().then(function(){ bellPattern(pairs); }).catch(function(){});
  } else {
    bellPattern(pairs);
  }
}
function sayOrder(){
  try {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
    var u = new SpeechSynthesisUtterance("새 주문이 들어왔습니다");
    u.lang = "ko-KR"; u.rate = 1.02; u.pitch = 1.04; u.volume = 1;
    var vs = window.speechSynthesis.getVoices() || [];
    for (var i = 0; i < vs.length; i++){
      if (/^ko/i.test(vs[i].lang || "")){ u.voice = vs[i]; break; }
    }
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  } catch(e){}          /* 음성 미지원 브라우저에서도 벨소리는 그대로 울린다 */
}
function stopVoice(){
  try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch(e){}
}

/* ── 새 주문 감지 ── */
function pendingNos(){
  var out = [];
  for (var k in alarm.pending) if (alarm.pending[k]) out.push(k);
  return out;
}
function pendingOrders(){
  var map = {};
  state.orders.forEach(function(o){ if (o && o.no) map[o.no] = o; });
  var out = pendingNos().map(function(no){
    return map[no] || {no: no, name: "주문", total: 0, mode: "pickup"};
  });
  out.sort(function(a, b){ return (b.at || 0) - (a.at || 0); });
  return out;
}
function renderBanner(){
  var box = $("#alarmModal");
  if (!box) return;
  var list = pendingOrders();
  if (!list.length){
    box.hidden = true; box.innerHTML = ""; alarm.sig = "";
    flashTitle(false);
    return;
  }
  var sig = list.map(function(o){ return o.no; }).join(",");
  if (sig !== alarm.sig){
    alarm.sig = sig;
    var h = '<div class="amcard" role="alertdialog" aria-live="assertive" aria-label="새 주문 알림">'
      + '<div class="amhead"><span class="bell">🔔</span>새 주문 <span class="n">' + list.length + '</span>건이 들어왔어요</div>'
      + '<div class="amitems">';
    list.forEach(function(o){
      h += '<button class="amit" type="button" data-amno="' + esc(o.no) + '" title="이 주문만 확인">'
        + '<span class="md' + (o.mode === "pickup" ? " pickup" : "") + '">' + (o.mode === "pickup" ? "🏪 포장" : "🛵 배달") + '</span>'
        + '<span class="meta"><b class="no">' + esc(o.no) + '</b> · ' + esc(o.name || "손님") + '</span>'
        + '<span class="amt">' + money(o.total || 0) + '원</span>'
        + (o.slotLabel ? '<span class="slotline">⏰ ' + esc(o.slotLabel) + (o.memo ? ' · 📝 ' + esc(o.memo) : '') + '</span>' : '')
        + ((o.depositor || (o.receiptNo && o.receiptType && o.receiptType !== "none"))
            ? '<span class="payline">' + (o.depositor ? '💰 입금자명 ' + esc(o.depositor) : '')
              + (o.depositor && o.receiptNo ? ' · ' : '')
              + (o.receiptNo && o.receiptType && o.receiptType !== "none" ? '🧾 현금영수증 ' + esc(rcptLabel(o)) + ' ' + esc(o.receiptNo) : '')
              + '</span>' : '')
        + '</button>';
    });
    h += '</div><div class="amact"><button class="ack" id="amAck" type="button">✅ 접수 확인 (알림 끄기)</button></div>'
      + '<div class="amhint">' + (alarm.on
          ? "확인을 누르기 전까지 12초마다 다시 울려요"
          : "🔕 지금은 소리가 꺼져 있어요 — 위의 알림 버튼을 누르면 소리로도 알려드려요")
      + '</div></div>';
    box.innerHTML = h;
  }
  box.hidden = false;
  flashTitle(true);
}
function markAck(no){
  if (!no) return false;
  var had = !!alarm.pending[no];
  alarm.ack[no] = Date.now();
  delete alarm.pending[no];
  alarmSave();
  return had;
}
function ackOrder(no){
  if (!no) return;
  var had = markAck(no);
  alarmSync();
  if (state.tab !== "orders") setTab("orders");
  var card = document.querySelector('.ocard[data-no="' + String(no).replace(/["\\]/g, "") + '"]');
  if (card && card.scrollIntoView) card.scrollIntoView({behavior: "smooth", block: "center"});
  if (had) toast("주문 " + no + " 접수 확인했어요");
}
function ackAll(){
  var nos = pendingNos();
  if (!nos.length) return;
  var now = Date.now();
  nos.forEach(function(no){ alarm.ack[no] = now; delete alarm.pending[no]; });
  alarmSave();
  stopRinging(); stopVoice();
  alarmSync();
  toast(nos.length + "건 접수 확인 완료 — 알림을 멈췄어요");
}
function ensureRinging(){
  if (!alarm.on || !pendingNos().length){ stopRinging(); return; }
  if (alarm.timer) return;
  alarm.timer = setInterval(function(){
    if (!pendingNos().length){ stopRinging(); return; }
    playChime();
  }, RING_MS);
}
function stopRinging(){
  if (alarm.timer){ clearInterval(alarm.timer); alarm.timer = null; }
}
function flashTitle(on){
  if (on){
    if (alarm.titleTimer) return;
    var flip = false;
    alarm.titleTimer = setInterval(function(){
      flip = !flip;
      document.title = flip ? "🔔 새 주문!" : "🔔 새 주문 " + pendingNos().length + "건";
    }, 1500);
    document.title = "🔔 새 주문!";
  } else {
    if (alarm.titleTimer) clearInterval(alarm.titleTimer);
    alarm.titleTimer = null;
    document.title = alarm.baseTitle;
  }
}
function raiseAlarm(fresh){
  if (!fresh || !fresh.length) return;
  if (alarm.on){
    playChime();
    setTimeout(sayOrder, 1900);
  }
  renderBanner();
  refreshAlarmUI();
  ensureRinging();
  if (state.tab === "orders") renderOrders();
}
function checkNewOrders(list){
  list = list || state.orders || [];
  var now = Date.now();
  if (!alarm.seeded){
    /* 처음 켠 기기: 지금까지의 주문은 '이미 본 것'으로 두고 새로 들어오는 것만 알린다 */
    alarm.seeded = true;
    list.forEach(function(o){ if (o && o.no) alarm.ack[o.no] = now; });
    alarmSave();
    refreshAlarmUI();
    return;
  }
  var fresh = [], touched = false;
  list.forEach(function(o){
    if (!o || !o.no) return;
    var st = oStatus(o);
    if (st !== "received"){
      if (!alarm.ack[o.no]){ alarm.ack[o.no] = now; touched = true; }
      if (alarm.pending[o.no]){ delete alarm.pending[o.no]; touched = true; }
      return;
    }
    if (alarm.ack[o.no]) return;
    var at = Number(o.at || 0);
    if (at && now - at > ALARM_WINDOW){ alarm.ack[o.no] = now; touched = true; return; }
    if (!alarm.pending[o.no]){ alarm.pending[o.no] = true; fresh.push(o); touched = true; }
  });
  if (touched) alarmSave();
  if (fresh.length) raiseAlarm(fresh);
  else if (pendingNos().length){ renderBanner(); refreshAlarmUI(); ensureRinging(); }
  else { refreshAlarmUI(); }
}
function alarmSync(){
  renderBanner();
  refreshAlarmUI();
  ensureRinging();
  if (state.tab === "orders") renderOrders();
}

/* ── 토글 · 화면 꺼짐 방지 ── */
function setAlarm(on, quiet){
  alarm.on = !!on;
  alarmSave();
  if (alarm.on){
    ensureAudio();
    playChime(1);                 /* 켤 때 테스트 '딩동' 한 번 */
  } else {
    stopRinging(); stopVoice(); flashTitle(false);
  }
  alarm.sig = "";            /* 알림 배너 안내문도 방금 바뀐 소리 상태로 다시 그린다 */
  renderBanner();
  refreshAlarmUI();
  ensureRinging();
  if (!quiet) toast(alarm.on ? "🔊 주문 알림음을 켰어요 (테스트 소리)" : "🔕 주문 알림음을 껐어요");
}
function refreshAlarmUI(){
  var btn = $("#alarmBtn");
  if (!btn) return;
  var n = pendingNos().length;
  btn.classList.toggle("on", alarm.on);
  btn.setAttribute("aria-pressed", alarm.on ? "true" : "false");
  if ($("#alarmIc")) $("#alarmIc").textContent = alarm.on ? "🔊" : "🔕";
  if (alarm.on){
    $("#alarmTitle").textContent = "주문 알림 켜짐";
    $("#alarmSub").textContent = "실시간 감시 중"
      + (audioRunning() ? "" : " · 🔈 눌러서 소리 켜기")
      + (n ? " · 새 주문 " + n + "건" : "");
  } else {
    $("#alarmTitle").textContent = "주문 알림 꺼짐";
    $("#alarmSub").textContent = "여기를 눌러 소리 켜기" + (n ? " · 새 주문 " + n + "건" : "");
  }
  var kb = $("#keepBtn");
  if (kb) kb.classList.toggle("on", !!wakeLock);
  if (kb) kb.textContent = wakeLock ? "☀️" : "🌙";
}
function canWake(){ return !!(navigator.wakeLock && navigator.wakeLock.request); }
function requestWake(){
  if (!canWake()){ toast("이 브라우저는 화면 꺼짐 방지를 지원하지 않아요"); return; }
  keepWanted = true;
  navigator.wakeLock.request("screen").then(function(lock){
    wakeLock = lock;
    try { lock.addEventListener("release", function(){ wakeLock = null; refreshAlarmUI(); }); } catch(e){}
    refreshAlarmUI();
    toast("☀️ 화면이 꺼지지 않게 고정했어요");
  }).catch(function(){
    keepWanted = false;
    refreshAlarmUI();
    toast("화면 꺼짐 방지를 켜지 못했어요 (화면이 보일 때만 가능)");
  });
}
function releaseWake(){
  keepWanted = false;
  if (wakeLock){ try { wakeLock.release(); } catch(e){} wakeLock = null; }
  refreshAlarmUI();
  toast("화면 꺼짐 방지를 해제했어요");
}
function toggleWake(){ if (wakeLock || keepWanted) releaseWake(); else requestWake(); }

function alarmBoot(){
  var top = document.querySelector(".top"), modal = $("#alarmModal");
  function fitBanner(){
    if (modal && top) modal.style.top = Math.max(0, top.getBoundingClientRect().bottom) + "px";
  }
  fitBanner();
  window.addEventListener("resize", fitBanner);
  if (alarm.on) ensureAudio();
  refreshAlarmUI();
  ensureRinging();
  document.addEventListener("visibilitychange", function(){
    if (document.hidden) return;
    fitBanner();
    refreshAlarmUI();
    if (keepWanted && !wakeLock) requestWake();
    if (pendingNos().length) playChime();
  });
  function unlockAudio(){
    if (alarm.on && !audioRunning()){ ensureAudio(); setTimeout(refreshAlarmUI, 220); }
  }
  document.addEventListener("pointerdown", unlockAudio, true);
  document.addEventListener("keydown", unlockAudio, true);
  checkNewOrders(state.orders);
}

function syncPullAll(){
  if (!sbOn()) return;
  /* 알림이 켜져 있으면 화면이 가려져 있어도 주문을 계속 받아 온다 */
  if (document.hidden && !alarm.on) return;
  pullCatalog();
  pullOrders();
  pullClaims();
}
function syncStart(){
  if (!sbOn()) return;
  syncPullAll();
  startPoll();
  document.addEventListener("visibilitychange", syncPullAll);
  window.addEventListener("online", syncPullAll);
}
/* 화면이 가려져도 5초 폴링이 밀리지 않도록 웹워커 타이머로 돌린다 */
function startPoll(){
  stopPoll();
  try {
    var src = "var t=0;onmessage=function(e){if(t)clearInterval(t);if(e.data>0)t=setInterval(function(){postMessage(1)},e.data);};";
    var url = URL.createObjectURL(new Blob([src], {type: "application/javascript"}));
    var w = new Worker(url);
    w.onmessage = syncPullAll;
    w.postMessage(SB_POLL_MS);
    pollWorker = w;
  } catch(e){
    sbTimer = setInterval(syncPullAll, SB_POLL_MS);
  }
}
function stopPoll(){
  if (pollWorker){ try { pollWorker.terminate(); } catch(e){} pollWorker = null; }
  if (sbTimer){ clearInterval(sbTimer); sbTimer = null; }
}








var state = {
  tab: "orders",
  filter: "all",
  cf: "all",
  q: "",
  expandedProducts: new Set(),
  catalog: {},
  orders: [],
  claims: []
};
var syncTimer = null;
var summaryHtml = '고친 내용은 이 기기 저장소에 저장돼 손님 화면과 함께 씁니다.';






function pad(n){ return String(n).padStart(2, "0"); }
function dayStr(d){
  d = d || new Date();
  return d.getFullYear() + "-" + pad(d.getMonth()+1) + "-" + pad(d.getDate());
}
function isToday(ts){
  if (!ts) return false;
  return dayStr(new Date(ts)) === dayStr();
}
function hhmm(ts){
  var v = tsMs(ts);
  if (!v) return "";          /* 읽을 수 없는 시각은 빈칸 — NaN:NaN 을 찍지 않는다 */
  var d = new Date(v);
  return pad(d.getHours()) + ":" + pad(d.getMinutes());
}
function isYesterday(ts){
  if (!ts) return false;
  var d = new Date(ts), y = new Date();
  y.setDate(y.getDate() - 1);
  return dayStr(d) === dayStr(y);
}
/* 날짜 꼬리표 — 오늘·어제·11월 22일 */
function dayTag(ts){
  if (isToday(ts)) return "오늘";
  if (isYesterday(ts)) return "어제";
  var d = new Date(ts);
  return (d.getMonth() + 1) + "월 " + d.getDate() + "일";
}
