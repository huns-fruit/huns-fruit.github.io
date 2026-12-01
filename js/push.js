/* push.js — 손님 화면 '🔔 특가 알림 받기' (웹푸시, 2026-12-01)
   - 광고성 정보 수신에 동의한 손님만 이 기기를 구독시킨다. 신청하지 않아도 주문은 그대로.
   - 아이폰: 홈 화면에 추가한 앱에서만 알림이 되므로(애플 규칙) 기종·브라우저에 맞게 추가 방법을 안내.
   - 안드로이드·PC: 지원 브라우저면 바로 신청. 카카오톡·네이버 앱 안에서는 브라우저로 열도록 안내.
   - 이 파일의 어떤 오류도 주문 흐름에 닿지 않게 전부 try/catch 로 감싼다. 불러오는 순서: core.js 뒤 아무 때나.
   - 알림 클릭으로 열린 주소(#deals · #cat-fruit 등)로 화면을 옮겨 주는 일도 여기서 한다. */
(function(){
  "use strict";
  var PUSH_KEY = "hoonie_push_v1";              /* 이 기기 신청 상태 {on, at, endpoint} */
  var STORE_NAME = "훈이네과일야채 단구점";
  var STORE_TEL = "033-765-1531";

  /* ── 환경 판별 ─────────────────────────────────────── */
  var UA = navigator.userAgent || "";
  var isIPad = /iPad/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
  var isIOS = /iPhone|iPod/.test(UA) || isIPad;
  var isAndroid = /Android/.test(UA);
  var iosVer = (function(){ var m = UA.match(/OS (\d+)[_.](\d+)/); return m ? Number(m[1]) + Number(m[2]) / 100 : 0; })();
  var inApp = /KAKAOTALK/i.test(UA) ? "kakao" : /NAVER\(inapp|; NAVER|NAVER\//.test(UA) ? "naver"
            : /Instagram/.test(UA) ? "instagram" : /FBAN|FBAV/.test(UA) ? "facebook" : /Line\//.test(UA) ? "line"
            : /DaumApps/.test(UA) ? "daum" : /; wv\)/.test(UA) ? "webview" : "";
  var iosBrowser = !isIOS ? "" : /CriOS/.test(UA) ? "chrome" : /EdgiOS/.test(UA) ? "edge" : /FxiOS/.test(UA) ? "firefox"
                 : /Whale/.test(UA) ? "whale" : "safari";
  function standalone(){
    try { return !!(navigator.standalone || (window.matchMedia && matchMedia("(display-mode: standalone)").matches)); } catch(e){ return false; }
  }
  function supported(){
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && window.isSecureContext !== false;
  }
  function platform(){ return isIOS ? "ios" : isAndroid ? "android" : /Windows|Macintosh|Linux|CrOS/.test(UA) ? "desktop" : "other"; }

  function readState(){ try { return JSON.parse(localStorage.getItem(PUSH_KEY) || "null") || {}; } catch(e){ return {}; } }
  function saveState(s){ try { localStorage.setItem(PUSH_KEY, JSON.stringify(s)); } catch(e){} }
  function e$(s){ return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function stamp(d){
    d = d ? new Date(d) : new Date();
    function p(n){ return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "년 " + (d.getMonth() + 1) + "월 " + d.getDate() + "일 " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function b64ToBytes(s){
    var pad = "=".repeat((4 - s.length % 4) % 4), raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
    var a = new Uint8Array(raw.length); for (var i = 0; i < raw.length; i++) a[i] = raw.charCodeAt(i); return a;
  }
  function rpc(fn, args){
    if (typeof sbRpc === "function") return sbRpc(fn, args);
    return Promise.reject(new Error("no sbRpc"));
  }

  /* ── 구독 ─────────────────────────────────────────── */
  function registration(){
    return navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(function(){ return navigator.serviceWorker.ready; });
  }
  function currentSub(){
    if (!supported()) return Promise.resolve(null);
    return navigator.serviceWorker.getRegistration("/").then(function(r){ return r ? r.pushManager.getSubscription() : null; }).catch(function(){ return null; });
  }
  /* 동의 버튼을 누른 순간 호출 — 알림 허용 창은 사용자의 누름 안에서 바로 띄워야 한다 */
  function subscribe(){
    var perm = Notification.requestPermission();
    var permP = (perm && perm.then) ? perm : Promise.resolve(perm);
    return Promise.all([permP, registration(), rpc("push_public_key", {})]).then(function(r){
      if (r[0] !== "granted") { var er = new Error("denied"); er.code = "denied"; throw er; }
      if (!r[2]) { var e2 = new Error("nokey"); e2.code = "nokey"; throw e2; }
      return r[1].pushManager.getSubscription().then(function(old){
        return old || r[1].pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(String(r[2])) });
      }).then(function(sub){
        var j = sub.toJSON();
        return rpc("push_subscribe", { p: { endpoint: j.endpoint, keys: j.keys, platform: platform(), consent: true } }).then(function(res){
          if (!res || !res.ok){ var e3 = new Error(res && res.code || "fail"); e3.code = res && res.code || "fail"; throw e3; }
          saveState({ on: true, at: res.at || new Date().toISOString(), endpoint: j.endpoint });
          /* 수신 동의 결과 알림 (전송자·일시·결과) — 알림이 실제로 뜨는지도 바로 확인된다 */
          try {
            r[1].showNotification("🔔 특가 알림 신청 완료", {
              body: STORE_NAME + " 광고성 정보 수신에 동의했어요 (" + stamp(res.at) + "). 끄려면 소매몰 위쪽 🔔 버튼을 눌러 주세요.",
              icon: "/assets/icons/icon-192.png", badge: "/assets/icons/badge-72.png", tag: "huns-optin", data: { url: "/" }
            });
          } catch(e){}
          return res;
        });
      });
    });
  }
  function unsubscribe(){
    return currentSub().then(function(sub){
      var ep = (sub && sub.endpoint) || readState().endpoint || "";
      var p = sub ? sub.unsubscribe().catch(function(){}) : Promise.resolve();
      return p.then(function(){ return ep ? rpc("push_unsubscribe", { p_endpoint: ep }) : { ok: true, at: new Date().toISOString() }; })
        .then(function(res){ saveState({ on: false, offAt: (res && res.at) || new Date().toISOString() }); return res; });
    });
  }

  /* ── 화면 ─────────────────────────────────────────── */
  var sheet = null;
  function ensureSheet(){
    if (sheet) return sheet;
    sheet = document.createElement("div");
    sheet.className = "psheet"; sheet.id = "pushSheet"; sheet.hidden = true;
    sheet.setAttribute("role", "dialog"); sheet.setAttribute("aria-modal", "true"); sheet.setAttribute("aria-labelledby", "pushTitle");
    document.body.appendChild(sheet);
    sheet.addEventListener("click", function(ev){
      if (ev.target === sheet || ev.target.closest("[data-pclose]")) { closeSheet(); return; }
      if (ev.target.closest("#pushAgreeBtn")) { onAgree(); return; }
      if (ev.target.closest("#pushOffBtn")) { onOff(); return; }
    });
    sheet.addEventListener("change", function(ev){
      if (ev.target.id === "pushAgreeCk") { var b = document.getElementById("pushAgreeBtn"); if (b) b.disabled = !ev.target.checked; }
    });
    document.addEventListener("keydown", function(ev){ if (ev.key === "Escape" && sheet && !sheet.hidden) closeSheet(); });
    return sheet;
  }
  function openSheet(html){
    var s = ensureSheet();
    s.innerHTML = '<div class="pcard"><button type="button" class="pclose" data-pclose aria-label="닫기">✕</button>' + html + '</div>';
    s.hidden = false; document.body.classList.add("psheet-on");
    var f = s.querySelector("button:not(.pclose), input"); if (f) try { f.focus(); } catch(e){}
  }
  function closeSheet(){ if (sheet){ sheet.hidden = true; document.body.classList.remove("psheet-on"); } }

  var CONSENT_HTML =
      '<div class="pconsent">'
    + '<b>광고성 정보 수신 동의 (선택)</b>'
    + '<dl><dt>보내는 곳</dt><dd>' + STORE_NAME + ' (' + STORE_TEL + ')</dd>'
    + '<dt>내용</dt><dd>특가·할인·행사·신상품 소식 (광고)</dd>'
    + '<dt>방법</dt><dd>이 기기의 웹 푸시 알림</dd>'
    + '<dt>시간</dt><dd>아침 8시 ~ 밤 9시 사이에만 보내요</dd>'
    + '<dt>해지</dt><dd>언제든 이 버튼의 ‘알림 끄기’ 또는 휴대폰 알림 설정에서</dd></dl>'
    + '<p>동의하지 않아도 주문은 지금처럼 이용할 수 있어요. 알림 신청에 이름·전화번호는 필요 없어요.</p></div>';

  function viewConsent(){
    openSheet('<h2 id="pushTitle">🔔 특가·행사 알림 받기</h2>'
      + '<p class="plead">오늘 들어온 특가, 반짝 행사 소식을 가장 먼저 알려드려요.</p>'
      + CONSENT_HTML
      + '<label class="pagree"><input type="checkbox" id="pushAgreeCk"><span>[선택] 위 광고성 정보 수신에 동의합니다</span></label>'
      + '<button type="button" class="pbtn" id="pushAgreeBtn" disabled>동의하고 알림 받기</button>'
      + '<p class="pmsg" id="pushMsg" hidden></p>');
  }
  function viewOn(st){
    openSheet('<h2 id="pushTitle">🔔 특가 알림 받는 중</h2>'
      + '<p class="plead">이 기기로 ' + e$(STORE_NAME) + ' 특가·행사 소식을 받고 있어요.'
      + (st && st.at ? '<br><small>수신 동의: ' + e$(stamp(st.at)) + '</small>' : '') + '</p>'
      + '<button type="button" class="pbtn ghost" id="pushOffBtn">알림 끄기 (수신 해지)</button>'
      + '<p class="pmsg" id="pushMsg" hidden></p>');
  }
  function viewInApp(){
    var url = location.origin + "/";
    var kakao = inApp === "kakao";
    var name = { kakao: "카카오톡", naver: "네이버 앱", instagram: "인스타그램", facebook: "페이스북", line: "라인", daum: "다음 앱" }[inApp] || "앱";
    openSheet('<h2 id="pushTitle">🔔 특가 알림 받기</h2>'
      + '<p class="plead">' + name + ' 안에서는 알림을 받을 수 없어요. ' + (isIOS ? 'Safari' : 'Chrome·삼성 인터넷') + '로 열어 주세요.</p>'
      + (kakao
          ? '<a class="pbtn" href="kakaotalk://web/openExternal?url=' + encodeURIComponent(url) + '">브라우저로 열기</a>'
          : '<ol class="psteps"><li>화면 오른쪽 위(또는 아래) <b>⋯</b> 메뉴를 눌러요</li><li><b>‘다른 브라우저로 열기’</b> 또는 <b>‘' + (isIOS ? 'Safari로 열기' : '기본 브라우저로 열기') + '’</b>를 눌러요</li><li>열린 화면 위쪽 <b>🔔 특가 알림</b>을 다시 눌러요</li></ol>')
      + '<p class="pnote">주소: <b>' + e$(url.replace(/^https?:\/\//, "")) + '</b></p>');
  }
  function viewIOS(){
    if (iosVer && iosVer < 16.04){
      openSheet('<h2 id="pushTitle">🔔 특가 알림 받기</h2>'
        + '<p class="plead">아이폰 알림은 <b>iOS 16.4 이상</b>에서 받을 수 있어요. 지금 기기는 iOS ' + e$(String(Math.floor(iosVer)) + "." + String(Math.round((iosVer % 1) * 100))) + '이에요.</p>'
        + '<ol class="psteps"><li><b>설정 → 일반 → 소프트웨어 업데이트</b>에서 업데이트해요</li><li>업데이트 뒤 이 화면에서 다시 신청해요</li></ol>');
      return;
    }
    var dev = isIPad ? "아이패드" : "아이폰";
    var shareIco = '<span class="pshare" aria-hidden="true"></span>';
    var steps;
    if (iosBrowser === "safari"){
      steps = '<li>' + (isIPad ? '화면 <b>위쪽 오른쪽</b>' : '화면 <b>아래쪽 가운데</b>') + '의 공유 버튼 ' + shareIco + ' 을 눌러요'
            + '<small>안 보이면 주소창 옆 <b>⋯</b>를 누른 뒤 <b>공유</b>를 눌러요 (iOS 26)</small></li>'
            + '<li>목록을 위로 올려 <b>‘홈 화면에 추가’</b>를 누르고, 오른쪽 위 <b>추가</b>를 눌러요</li>';
    } else {
      var bname = { chrome: "Chrome", edge: "Edge", firefox: "Firefox", whale: "웨일" }[iosBrowser] || "브라우저";
      steps = '<li>' + bname + ' 주소창 오른쪽의 공유 버튼 ' + shareIco + ' 을 눌러요 <small>(없으면 <b>⋯</b> 메뉴 → 공유)</small></li>'
            + '<li><b>‘홈 화면에 추가’</b>를 누르고 <b>추가</b>를 눌러요<small>목록에 없으면 Safari로 이 주소를 열어 같은 방법으로 해 주세요</small></li>';
    }
    openSheet('<h2 id="pushTitle">🔔 ' + dev + '에서 특가 알림 받기</h2>'
      + '<p class="plead">' + dev + '은 소매몰을 <b>홈 화면에 추가</b>한 뒤 그 아이콘으로 열어야 알림을 받을 수 있어요. (애플 정책)</p>'
      + '<ol class="psteps">' + steps
      + '<li>홈 화면에 생긴 <b class="picon">훈이네</b> 아이콘으로 소매몰을 열어요</li>'
      + '<li>위쪽 <b>🔔 특가 알림</b>을 다시 누르고 동의하면 끝!</li></ol>'
      + '<p class="pnote">홈 화면에 추가해도 주문 방법은 똑같아요.</p>');
  }
  function viewUnsupported(){
    openSheet('<h2 id="pushTitle">🔔 특가 알림 받기</h2>'
      + '<p class="plead">이 브라우저는 알림을 지원하지 않아요. ' + (isAndroid ? '<b>Chrome</b>이나 <b>삼성 인터넷</b>' : '<b>Chrome · Edge · Safari</b> 최신 버전') + '으로 열어 주세요.</p>');
  }
  function viewDenied(){
    openSheet('<h2 id="pushTitle">🔔 알림이 꺼져 있어요</h2>'
      + '<p class="plead">이 기기에서 소매몰 알림을 막아 두셨어요. 다시 켜려면:</p>'
      + '<ol class="psteps">' + (isIOS
          ? '<li><b>설정 → 알림 → 훈이네</b>에서 알림 허용을 켜요</li>'
          : '<li>주소창 왼쪽 <b>🔒(또는 ⓘ)</b>를 눌러요</li><li><b>권한 → 알림</b>을 <b>허용</b>으로 바꿔요</li>')
      + '<li>이 화면에서 다시 신청해요</li></ol>');
  }

  function msg(t, bad){ var m = document.getElementById("pushMsg"); if (!m) return; m.textContent = t; m.hidden = !t; m.classList.toggle("bad", !!bad); }
  function onAgree(){
    var ck = document.getElementById("pushAgreeCk"), b = document.getElementById("pushAgreeBtn");
    if (!ck || !ck.checked) { msg("동의에 체크해 주세요", true); return; }
    b.disabled = true; b.textContent = "신청하는 중…";
    var p;
    try { p = subscribe(); } catch(e){ p = Promise.reject(e); }
    p.then(function(res){
      renderBtn();
      openSheet('<h2 id="pushTitle">✅ 특가 알림 신청 완료</h2>'
        + '<p class="plead">이제 특가·행사 소식을 이 기기로 보내드릴게요.</p>'
        + '<div class="presult"><div><span>보내는 곳</span><b>' + e$(STORE_NAME) + '</b></div>'
        + '<div><span>처리 내용</span><b>광고성 정보 수신 동의</b></div>'
        + '<div><span>처리 일시</span><b>' + e$(stamp(res && res.at)) + '</b></div></div>'
        + '<p class="pnote">끄고 싶으면 언제든 위쪽 🔔 버튼 → ‘알림 끄기’를 눌러 주세요.</p>'
        + '<button type="button" class="pbtn" data-pclose>확인</button>');
    }).catch(function(e){
      var c = e && e.code;
      if (c === "denied") { viewDenied(); return; }
      b.disabled = false; b.textContent = "동의하고 알림 받기";
      msg(c === "nokey" ? "알림 기능을 준비 중이에요. 잠시 뒤 다시 시도해 주세요."
        : c === "too_many" ? "잠시 뒤 다시 시도해 주세요."
        : "신청하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.", true);
    });
  }
  function onOff(){
    var b = document.getElementById("pushOffBtn");
    if (b){ b.disabled = true; b.textContent = "해지하는 중…"; }
    unsubscribe().then(function(res){
      renderBtn();
      openSheet('<h2 id="pushTitle">특가 알림을 껐어요</h2>'
        + '<div class="presult"><div><span>보내는 곳</span><b>' + e$(STORE_NAME) + '</b></div>'
        + '<div><span>처리 내용</span><b>광고성 정보 수신 해지</b></div>'
        + '<div><span>처리 일시</span><b>' + e$(stamp(res && res.at)) + '</b></div></div>'
        + '<p class="pnote">다시 받으려면 위쪽 🔔 버튼을 눌러 주세요.</p>'
        + '<button type="button" class="pbtn" data-pclose>확인</button>');
    }).catch(function(){
      if (b){ b.disabled = false; b.textContent = "알림 끄기 (수신 해지)"; }
      msg("해지하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.", true);
    });
  }

  function onBtn(){
    try {
      if (inApp) { viewInApp(); return; }
      if (isIOS && !standalone()) { viewIOS(); return; }
      if (!supported()) { viewUnsupported(); return; }
      currentSub().then(function(sub){
        var st = readState();
        if (sub && st.on) { viewOn(st); return; }
        if (Notification.permission === "denied") { viewDenied(); return; }
        viewConsent();
      });
    } catch(e){}
  }

  var btn = null;
  function renderBtn(){
    if (!btn) return;
    currentSub().then(function(sub){
      var on = !!(sub && readState().on);
      btn.classList.toggle("on", on);
      btn.innerHTML = on ? '🔔<span class="pl">알림 켜짐</span>' : '🔔<span class="pl">특가 알림</span><span class="pl2"> 받기</span>';
      btn.setAttribute("aria-label", on ? "특가 알림 받는 중 · 설정" : "특가 알림 받기");
    });
  }
  function mountBtn(){
    var row = document.querySelector("#viewShop .hd-row");
    if (!row || document.getElementById("pushBtn")) return;
    btn = document.createElement("button");
    btn.type = "button"; btn.id = "pushBtn"; btn.className = "hd-push";
    var call = document.getElementById("callBtn");
    row.insertBefore(btn, call || null);
    btn.addEventListener("click", onBtn);
    renderBtn();
  }

  /* ── 알림을 눌러 들어온 주소로 화면 옮기기 (#deals · #cat-fruit …) ── */
  function goHash(){
    try {
      var h = String(location.hash || "");
      var m = h.match(/^#cat-([a-z]+)$/);
      if (m){
        var cb = document.querySelector("#catIn [data-cat='" + m[1] + "']");
        if (cb){ cb.click(); var menus = document.querySelector(".menus"); if (menus) menus.scrollIntoView({ block: "start" }); }
      } else if (h === "#deals"){
        var d = document.getElementById("dealSec");
        if (d && !d.hidden) d.scrollIntoView({ block: "start" });
        else { var c2 = document.querySelector("#catIn [data-cat='deal']"); if (c2) c2.click(); }
      }
    } catch(e){}
  }

  function start(){
    try { mountBtn(); } catch(e){}
    /* 홈 화면 추가용 정보(manifest)가 생겨도 안드로이드가 '앱 설치' 띠를 갑자기 띄우지 않게 — 기존 화면 그대로 */
    window.addEventListener("beforeinstallprompt", function(ev){ try { ev.preventDefault(); } catch(e){} });
    setTimeout(goHash, 600);                     /* 상품 목록이 그려진 뒤 */
    window.addEventListener("hashchange", goHash);
    /* 아이폰 홈 화면 앱으로 처음 열렸고 아직 신청 전이면 안내를 한 번만 띄워 준다 */
    try {
      if (isIOS && standalone() && supported() && !readState().on && !readState().askedStandalone && Notification.permission === "default"){
        var s = readState(); s.askedStandalone = 1; saveState(s);
        setTimeout(viewConsent, 1200);
      }
    } catch(e){}
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();

  window.hooniePush = { open: onBtn, state: readState };   /* 시험·디버그용 */
})();
