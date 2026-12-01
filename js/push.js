/* push.js — 훈이네 특가 알림(웹 푸시) · 손님 화면 (2026-12-01)
   · 손님이 버튼을 직접 눌렀을 때만 알림 권한을 묻는다. 거절해도 주문은 그대로 된다.
   · 광고성 알림 수신 동의는 체크칸으로 따로 받고, 동의·철회는 서버(push_consent_log)에 남는다.
   · 아이폰은 '홈 화면에 추가'한 아이콘으로 열었을 때만 알림이 되므로 그 방법을 안내한다.
   · 카카오톡 등 앱 안 브라우저는 알림이 안 돼서 크롬·사파리로 열도록 안내한다.
   · 이 파일은 주문·장바구니 코드를 건드리지 않는다. 주문 쪽에는 pushCampaignForOrder() 하나만 제공한다.
   core.js(sbRpc) 다음에 불러온다. 사장님 페이지에서도 불러서 '시험 기기 등록'에 쓴다(안내창은 안 띄움). */
(function(){
  "use strict";

  var CONSENT_VERSION = "2026-12-01-v1";
  var KEY_SUB = "hoonie_push_sub_v1";        /* {endpoint, secret, consentAd, consentAt, watch:{pid:{restock,interest}}} */
  var KEY_LATER = "hoonie_push_later_v1";    /* '나중에 받기' 누른 시각 */
  var KEY_PC = "hoonie_push_campaign_v1";    /* 눌러서 들어온 알림 {id, at} — 24시간 안 주문에 붙인다 */
  var KEY_CLICKED = "hoonie_push_clicked_v1";
  var LATER_DAYS = 14;
  var RECONSENT_DAYS = 700;                  /* 동의 2년(730일) 되기 전에 다시 묻기 */

  var IS_ADMIN = !!document.getElementById("tabOrders");
  var IS_TEST_SITE = /\/push-test\//.test(location.pathname);
  var ua = navigator.userAgent || "";
  var IOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  var ANDROID = /Android/i.test(ua);
  var INAPP = /KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|Line\/|DaumApps|everytimeApp|BAND\/|Whale\/.*inapp/i.test(ua);
  var STANDALONE = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  var SUPPORTED = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && window.isSecureContext;

  function $(s, r){ return (r || document).querySelector(s); }
  function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
  function rd(k){ try { return JSON.parse(localStorage.getItem(k) || "null"); } catch(e){ return null; } }
  function wr(k, v){ try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch(e){} }
  function sub(){ return rd(KEY_SUB); }
  function rpc(fn, args){ return (typeof sbRpc === "function") ? sbRpc(fn, args) : Promise.reject(new Error("no db")); }
  function toast2(m){ if (typeof toast === "function") toast(m); else alert(m); }
  function ymd(t){ var d = new Date(t); return d.getFullYear() + "년 " + (d.getMonth()+1) + "월 " + d.getDate() + "일"; }
  function platform(){ return IOS ? "ios" : (ANDROID ? "android" : "desktop"); }
  function permission(){ return SUPPORTED ? Notification.permission : "unsupported"; }

  /* ── 서비스워커 (알림 전용 · 캐시 없음) ── */
  var swReady = null;
  function registerSW(){
    if (!SUPPORTED) return Promise.reject(new Error("unsupported"));
    if (!swReady) swReady = navigator.serviceWorker.register("sw.js?v=20261201-push1", { scope: "./" })
      .then(function(){ return navigator.serviceWorker.ready; });
    return swReady;
  }
  function b64ToU8(s){
    var pad = "=".repeat((4 - s.length % 4) % 4), b = (s + pad).replace(/-/g, "+").replace(/_/g, "/");
    var raw = atob(b), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  var pubKey = null;
  function loadKey(){
    if (pubKey) return Promise.resolve(pubKey);
    return rpc("push_public_key", {}).then(function(k){
      if (!k) throw new Error("알림 서버 준비 전이에요");
      pubKey = k; return k;
    });
  }

  /* ── 구독 ──
     opt.consentAd: 광고 동의 여부 · opt.test: 시험 기기 · 권한 요청은 반드시 버튼 클릭 안에서 먼저 부른다 */
  var readyReg = null;   /* 미리 준비해 둔 서비스워커 — 버튼 클릭 안에서 바로 subscribe 를 부르기 위해 (아이폰) */
  function prepare(){
    return Promise.all([loadKey(), registerSW()]).then(function(r){ readyReg = r[1]; return r; });
  }
  function subscribe(opt){
    opt = opt || {};
    var subP;
    if (readyReg && pubKey){
      /* 클릭 안에서 곧바로 부른다 → 브라우저가 권한 창을 띄운다 (iOS 사파리 요구사항) */
      subP = readyReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(pubKey) })
        .catch(function(e){
          if (Notification.permission === "denied"){ var d = new Error("denied"); d.denied = true; throw d; }
          return readyReg.pushManager.getSubscription().then(function(s){ if (s) return s; throw e; });
        });
    } else {
      var permP = Notification.permission === "granted" ? Promise.resolve("granted") : Notification.requestPermission();
      subP = Promise.all([permP, prepare()]).then(function(r){
        if (r[0] !== "granted") { var e = new Error("denied"); e.denied = true; throw e; }
        var reg = r[1][1];
        return reg.pushManager.getSubscription().then(function(s){
          return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(pubKey) });
        });
      });
    }
    return subP.then(function(ps){
      var j = ps.toJSON(), old = sub() || {};
      return rpc("push_subscribe", {
        p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth,
        p_platform: platform(), p_ua: ua.slice(0, 300),
        p_consent_ad: !!opt.consentAd, p_consent_version: CONSENT_VERSION,
        p_secret: old.secret || null
      }).then(function(res){
        var s = { endpoint: j.endpoint, secret: res.secret, consentAd: !!res.consent_ad,
                  consentAt: res.consent_at ? Date.parse(res.consent_at) : (old.consentAt || null),
                  test: !!res.is_test, watch: old.watch || {} };
        wr(KEY_SUB, s);
        return s;
      });
    });
  }
  function unsubscribe(all){
    var s = sub();
    if (!s) return Promise.resolve();
    return rpc("push_unsubscribe", { p_endpoint: s.endpoint, p_secret: s.secret, p_all: all !== false }).then(function(){
      if (all === false){ s.consentAd = false; wr(KEY_SUB, s); return; }
      wr(KEY_SUB, null);
      if (SUPPORTED) return registerSW().then(function(reg){ return reg.pushManager.getSubscription(); })
        .then(function(ps){ return ps && ps.unsubscribe(); }).catch(function(){});
    });
  }
  /* 기기에 남은 구독과 서버 상태 맞추기 (브라우저가 구독을 지웠으면 정리) */
  function syncStatus(){
    var s = sub();
    if (!s || !SUPPORTED) return Promise.resolve(s);
    return registerSW().then(function(reg){ return reg.pushManager.getSubscription(); }).then(function(ps){
      if (!ps || ps.endpoint !== s.endpoint || Notification.permission !== "granted"){ wr(KEY_SUB, null); return null; }
      return rpc("push_my_status", { p_endpoint: s.endpoint, p_secret: s.secret }).then(function(st){
        if (!st || !st.active){ wr(KEY_SUB, null); return null; }
        s.consentAd = !!st.consent_ad; s.consentAt = st.consent_at ? Date.parse(st.consent_at) : null; s.test = !!st.is_test;
        s.watch = {};
        (st.watch || []).forEach(function(w){ (s.watch[w.product_id] = s.watch[w.product_id] || {})[w.kind] = true; });
        wr(KEY_SUB, s); paintWatch();
        return s;
      });
    }).catch(function(){ return s; });
  }

  /* ── 화면: 시트(바닥에서 올라오는 창) ── */
  function sheet(html){
    closeSheet();
    var el = document.createElement("div");
    el.className = "psheet"; el.id = "pushSheet";
    el.innerHTML = '<div class="psh-bg" data-pclose></div><div class="psh-card" role="dialog" aria-modal="true">'
      + '<button class="psh-x" type="button" data-pclose aria-label="닫기">✕</button>' + html + '</div>';
    document.body.appendChild(el);
    requestAnimationFrame(function(){ el.classList.add("on"); });
    return el;
  }
  function closeSheet(){ var el = $("#pushSheet"); if (el) el.parentNode.removeChild(el); }

  var pendingWatch = null;   /* {pid, kind} — 재입고 버튼에서 들어온 경우 */

  function openStart(watch){
    pendingWatch = watch || null;
    if (INAPP) return sheetInApp();
    if (IOS && !STANDALONE) return sheetIOS();
    if (!SUPPORTED) return sheet('<h3>이 브라우저는 알림을 못 받아요</h3><p class="psh-p">크롬이나 삼성인터넷, 사파리 최신 버전으로 열어 주세요.</p>');
    if (Notification.permission === "denied") return sheetDenied();
    prepare().catch(function(){});           /* 권한 창이 뜨기 전에 키·서비스워커를 미리 준비 */
    sheetConsent();
  }

  function sheetConsent(){
    var w = pendingWatch, s = sub();
    var title = w ? (w.kind === "restock" ? "다시 들어오면 알려 드릴게요" : "관심 상품으로 담아 둘게요") : "훈이네 특가 소식을 가장 먼저 받아보세요!";
    var el = sheet(
        '<div class="psh-ic">🔔</div><h3>' + esc(title) + '</h3>'
      + (w ? '<p class="psh-p"><b>' + esc(w.name || "") + '</b> ' + (w.kind === "restock" ? "재입고" : "가격·행사") + ' 소식을 알림으로 보내 드려요.</p>'
           : '<p class="psh-p">원가세일, 한정수량 특가, 신상품 입고 소식을 무료로 알려드립니다.</p>')
      + '<label class="psh-agree"><input type="checkbox" id="pushAgree"' + (s && s.consentAd ? ' checked' : '') + '>'
      +   '<span><b>[' + (w && w.kind === "restock" ? '선택' : '필수') + '] 광고성 정보(특가·행사·신상품 알림) 수신 동의</b><br>'
      +   '<small>보내는 곳: 훈이네과일야채 단구점 · 받는 방법: 이 기기의 웹 알림 · 보관: 동의 철회 시까지(2년마다 다시 확인) · '
      +   '알림은 오전 8시~오후 9시에만 보내요 · 동의하지 않아도 주문은 그대로 할 수 있어요 · 언제든 화면 아래 ‘🔔 특가 알림 설정’에서 끌 수 있어요</small></span></label>'
      + '<button type="button" class="psh-main" id="pushGo">' + (w ? '알림 받기' : '무료 특가 알림 받기') + '</button>'
      + '<button type="button" class="psh-sub" data-plater>나중에 받기</button>'
    );
    var go = $("#pushGo", el), agree = $("#pushAgree", el);
    function sync(){ go.disabled = !(w && w.kind === "restock") && !agree.checked; }   /* 재입고 알림만 동의 없이 가능 */
    agree.addEventListener("change", sync); sync();
    go.addEventListener("click", function(){
      var consent = agree.checked;
      go.disabled = true; go.textContent = "알림 켜는 중…";
      subscribe({ consentAd: consent }).then(function(s){
        if (w) return setWatch(w.pid, w.kind, true).then(function(){ return s; });
        return s;
      }).then(function(s){ sheetDone(s); }).catch(function(e){
        if (e && e.denied) return sheetDenied();
        go.disabled = false; go.textContent = "다시 시도";
        toast2("알림을 켜지 못했어요" + (e && e.message ? " (" + e.message + ")" : ""));
      });
    });
  }

  /* 동의 결과 알림 (정보통신망법: 동의·철회 처리 결과를 손님에게 알린다) */
  function sheetDone(s){
    hideBanner();
    sheet('<div class="psh-ic">✅</div><h3>알림 신청이 끝났어요</h3>'
      + '<div class="psh-box">'
      +   (s.consentAd ? '<p>광고성 정보 수신 <b>동의</b> · ' + ymd(s.consentAt || Date.now()) + '</p>' : '<p>재입고·관심 상품 알림만 받아요 (광고 알림은 받지 않음)</p>')
      +   '<p>보내는 곳: 훈이네과일야채 단구점 (033-765-1531)</p>'
      + '</div>'
      + '<p class="psh-p">끄고 싶으면 언제든 화면 아래 <b>🔔 특가 알림 설정</b>에서 해제할 수 있어요.</p>'
      + '<button type="button" class="psh-main" data-pclose>확인</button>');
    paintWatch(); paintFooter();
  }

  function sheetDenied(){
    sheet('<div class="psh-ic">🔕</div><h3>알림이 꺼져 있어요</h3>'
      + '<p class="psh-p">이 기기에서 알림을 거절해 두셔서 다시 물어볼 수 없어요. 받고 싶으시면 직접 켜 주세요.</p>'
      + '<ul class="psh-steps">'
      + (IOS ? '<li>설정 → 알림 → <b>훈이네</b> → 알림 허용</li>'
             : '<li>주소창 왼쪽 <b>자물쇠(또는 ⓘ)</b> 누르기</li><li><b>권한 → 알림 → 허용</b></li><li>이 화면 새로고침 후 다시 ‘특가 알림 받기’</li>')
      + '</ul><button type="button" class="psh-main" data-pclose>확인</button>');
  }

  function sheetIOS(){
    sheet('<div class="psh-ic">📱</div><h3>아이폰은 홈 화면에 추가하면 알림을 받을 수 있어요</h3>'
      + '<ol class="psh-steps">'
      + '<li>사파리 아래쪽 <b>공유 버튼</b> <span class="psh-k">⬆︎</span> 누르기</li>'
      + '<li><b>홈 화면에 추가</b> 누르기 → 오른쪽 위 <b>추가</b></li>'
      + '<li>홈 화면에 생긴 <b>훈이네</b> 아이콘으로 다시 열기</li>'
      + '<li>‘🔔 무료 특가 알림 받기’ 누르고 <b>허용</b></li>'
      + '</ol><p class="psh-p"><small>iOS 16.4 이상에서 돼요. 주문은 지금 화면에서도 그대로 하실 수 있어요.</small></p>'
      + '<button type="button" class="psh-main" data-pclose>알겠어요</button>'
      + '<button type="button" class="psh-sub" data-plater>나중에 받기</button>');
  }

  function sheetInApp(){
    var url = location.origin + location.pathname;
    var kakao = /KAKAOTALK/i.test(ua);
    var openBtn = "";
    if (kakao) openBtn = '<a class="psh-main" href="kakaotalk://web/openExternal?url=' + encodeURIComponent(url) + '">기본 브라우저로 열기</a>';
    else if (ANDROID) openBtn = '<a class="psh-main" href="intent://' + url.replace(/^https?:\/\//, "") + '#Intent;scheme=https;package=com.android.chrome;end">크롬으로 열기</a>';
    sheet('<div class="psh-ic">🌐</div><h3>' + (kakao ? "카카오톡" : "이 앱") + ' 안에서는 알림을 받을 수 없어요</h3>'
      + '<p class="psh-p">' + (IOS ? "오른쪽 아래(또는 위) <b>⋯ 메뉴 → ‘Safari로 열기’</b>를 눌러 주세요." : "<b>크롬</b>이나 <b>삼성인터넷</b>으로 열어 주세요.") + '</p>'
      + openBtn
      + '<button type="button" class="psh-sub" id="pushCopy">주소 복사하기</button>'
      + '<p class="psh-p"><small>주문은 지금 화면에서도 그대로 하실 수 있어요.</small></p>');
    var c = $("#pushCopy");
    if (c) c.addEventListener("click", function(){
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function(){ toast2("주소를 복사했어요"); },
        function(){ prompt("주소를 길게 눌러 복사하세요", url); });
    });
  }

  /* ── 설정 화면 (언제든 해제) ── */
  function sheetSettings(){
    var s = sub();
    var perm = permission();
    var watchList = [];
    if (s && s.watch) Object.keys(s.watch).forEach(function(pid){
      ["restock","interest"].forEach(function(k){ if (s.watch[pid][k]) watchList.push({pid: pid, kind: k}); });
    });
    var h = '<div class="psh-ic">🔔</div><h3>특가 알림 설정</h3>';
    if (!s){
      h += '<p class="psh-p">지금은 알림을 받지 않고 있어요.</p>'
        + '<button type="button" class="psh-main" data-pstart>무료 특가 알림 받기</button>';
    } else {
      h += '<div class="psh-box">'
        + '<p>이 기기 알림: <b>켜짐</b>' + (s.test ? ' (시험 기기)' : '') + '</p>'
        + '<p>광고성 정보 수신: ' + (s.consentAd ? '<b>동의</b> · ' + (s.consentAt ? ymd(s.consentAt) : "") : '<b>동의 안 함</b>') + '</p>'
        + '</div>';
      if (watchList.length){
        h += '<h4 class="psh-h4">신청한 상품 알림</h4><ul class="psh-watch">';
        watchList.forEach(function(w){
          var p = (typeof PRODUCTS !== "undefined") ? PRODUCTS.find(function(x){ return x.id === w.pid; }) : null;
          h += '<li><span>' + (w.kind === "restock" ? "🔔 재입고 · " : "♡ 관심 · ") + esc(p ? p.name + " " + p.unit : w.pid) + '</span>'
            +  '<button type="button" data-punwatch="' + esc(w.pid) + '" data-kind="' + w.kind + '">취소</button></li>';
        });
        h += '</ul>';
      }
      if (!s.consentAd) h += '<button type="button" class="psh-main" data-pstart>특가 알림도 받기 (광고 수신 동의)</button>';
      if (s.consentAd) h += '<button type="button" class="psh-sub" data-poff="ad">특가(광고) 알림만 끄기</button>';
      h += '<button type="button" class="psh-sub danger" data-poff="all">모든 알림 해제</button>';
    }
    if (perm === "denied") h += '<p class="psh-p"><small>이 기기에서 알림 권한이 꺼져 있어요.</small></p>';
    sheet(h);
  }

  /* ── 재입고·관심 ── */
  function setWatch(pid, kind, on){
    var s = sub();
    if (!s) return Promise.reject(new Error("구독 전"));
    return rpc("push_watch", { p_endpoint: s.endpoint, p_secret: s.secret, p_product_id: pid, p_kind: kind, p_on: !!on }).then(function(ok){
      if (!ok) throw new Error("다시 신청해 주세요");
      s = sub() || s; s.watch = s.watch || {};
      s.watch[pid] = s.watch[pid] || {};
      if (on) s.watch[pid][kind] = true; else { delete s.watch[pid][kind]; if (!Object.keys(s.watch[pid]).length) delete s.watch[pid]; }
      wr(KEY_SUB, s); paintWatch();
    });
  }
  function watching(pid, kind){ var s = sub(); return !!(s && s.watch && s.watch[pid] && s.watch[pid][kind]); }

  /* 상품 목록이 다시 그려질 때마다 버튼을 붙인다 (shop.js 렌더 코드는 그대로) */
  function paintWatch(){
    var list = document.getElementById("menuList");
    if (!list || IS_ADMIN) return;
    var rows = list.querySelectorAll("article.mrow[data-id]");
    for (var i = 0; i < rows.length; i++){
      var row = rows[i], pid = row.getAttribute("data-id"), sold = row.classList.contains("sold");
      var right = row.querySelector(".mright");
      if (!right) continue;
      var b = right.querySelector(".pwatch");
      var kind = sold ? "restock" : "interest";
      if (!b){
        b = document.createElement("button");
        b.type = "button"; b.className = "pwatch";
        right.appendChild(b);
      }
      var on = watching(pid, kind);
      b.setAttribute("data-pwatch", pid); b.setAttribute("data-kind", kind);
      b.classList.toggle("on", on);
      b.textContent = sold ? (on ? "🔔 재입고 신청됨" : "🔔 재입고 알림") : (on ? "♥ 관심" : "♡ 관심");
      b.setAttribute("aria-pressed", on ? "true" : "false");
    }
  }

  function onWatchClick(b){
    var pid = b.getAttribute("data-pwatch"), kind = b.getAttribute("data-kind");
    var p = (typeof PRODUCTS !== "undefined") ? PRODUCTS.find(function(x){ return x.id === pid; }) : null;
    var name = p ? p.name + " " + p.unit : "";
    var cur = sub();
    if (!cur || (kind === "interest" && !cur.consentAd)) return openStart({ pid: pid, kind: kind, name: name });
    var on = !watching(pid, kind);
    setWatch(pid, kind, on).then(function(){
      toast2(on ? (kind === "restock" ? "다시 들어오면 알림으로 알려 드릴게요" : "관심 상품에 담았어요 · 행사하면 알려 드려요") : "알림 신청을 취소했어요");
    }).catch(function(e){ toast2("신청하지 못했어요 (" + (e.message || "") + ")"); });
  }

  /* ── 홈 안내 카드 ── */
  function shouldShowBanner(){
    if (IS_ADMIN) return false;
    var s = sub();
    if (s){
      /* 동의 2년 되기 전 재확인 */
      return s.consentAd && s.consentAt && (Date.now() - s.consentAt) > RECONSENT_DAYS * 86400000 ? "reconsent" : false;
    }
    if (permission() === "denied") return false;                 /* 거절한 손님에게는 다시 안 띄운다 */
    var later = rd(KEY_LATER);
    if (later && Date.now() - later < LATER_DAYS * 86400000) return false;
    return "new";
  }
  function showBanner(){
    var mode = shouldShowBanner();
    if (!mode || $("#pushBanner")) return;
    var anchor = document.getElementById("dealSec") || document.getElementById("menuList");
    if (!anchor) return;
    var el = document.createElement("section");
    el.id = "pushBanner"; el.className = "pbanner";
    el.innerHTML = mode === "reconsent"
      ? '<div class="pb-t"><b>🔔 특가 알림 수신 동의 2년이 다 돼 가요</b><p>계속 받으시려면 한 번만 다시 동의해 주세요.</p></div>'
        + '<div class="pb-a"><button type="button" class="pb-go" data-pstart>다시 동의하기</button><button type="button" class="pb-later" data-poff="ad">그만 받기</button></div>'
      : '<div class="pb-t"><b>🔔 훈이네 특가 소식을 가장 먼저 받아보세요!</b><p>원가세일, 한정수량 특가, 신상품 입고 소식을 무료로 알려드립니다.</p></div>'
        + '<div class="pb-a"><button type="button" class="pb-go" data-pstart>무료 특가 알림 받기</button><button type="button" class="pb-later" data-plater>나중에 받기</button></div>';
    anchor.parentNode.insertBefore(el, anchor);
  }
  function hideBanner(){ var el = $("#pushBanner"); if (el) el.parentNode.removeChild(el); }

  /* 가게 정보 아래 '알림 설정' 줄 (언제든 해제) */
  function paintFooter(){
    if (IS_ADMIN) return;
    var host = document.querySelector(".sinfo");
    if (!host) return;
    var b = $("#pushFootBtn");
    if (!b){
      b = document.createElement("button");
      b.type = "button"; b.id = "pushFootBtn"; b.className = "pfoot";
      b.setAttribute("data-psettings", "");
      host.appendChild(b);
    }
    var s = sub();
    b.textContent = "🔔 특가 알림 설정 · " + (s ? (s.consentAd ? "받는 중" : "상품 알림만") : "꺼짐");
  }

  /* ── 알림을 눌러 들어온 경우 (?pc=캠페인) ── */
  function readCampaignParam(){
    var q; try { q = new URL(location.href); } catch(e){ return; }
    var pc = q.searchParams.get("pc"), set = q.searchParams.get("push"), pp = q.searchParams.get("p");
    if (pp && /^[a-z0-9-]{1,80}$/.test(pp)){
      /* 알림에서 고른 상품으로 바로 이동 */
      setTimeout(function(){
        var row = document.querySelector('#menuList article[data-id="' + pp + '"]');
        if (row){ row.scrollIntoView({ block: "center", behavior: "smooth" }); row.classList.add("pflash"); setTimeout(function(){ row.classList.remove("pflash"); }, 2500); }
      }, 700);
    }
    if (pc && /^[0-9a-f-]{36}$/i.test(pc)){
      wr(KEY_PC, { id: pc, at: Date.now() });
      var clicked = rd(KEY_CLICKED) || [];
      if (clicked.indexOf(pc) < 0){
        clicked.push(pc); wr(KEY_CLICKED, clicked.slice(-30));
        rpc("push_click", { p_campaign: pc }).catch(function(){});
      }
    }
    if (pc || set || pp){
      q.searchParams.delete("pc"); q.searchParams.delete("push"); q.searchParams.delete("p");
      try { history.replaceState(null, "", q.pathname + q.search + q.hash); } catch(e){}
    }
    if (set === "settings") setTimeout(sheetSettings, 400);
  }
  /* shop.js 가 주문을 만들 때 부른다 — 24시간 안에 알림을 눌러 들어왔으면 그 알림 번호 */
  window.pushCampaignForOrder = function(){
    var x = rd(KEY_PC);
    return (x && x.id && Date.now() - x.at < 86400000) ? x.id : undefined;
  };

  /* ── 클릭 연결 ── */
  document.addEventListener("click", function(e){
    var t = e.target;
    if (!t || !t.closest) return;
    var b;
    if ((b = t.closest("[data-pwatch]"))){ e.preventDefault(); e.stopPropagation(); onWatchClick(b); return; }
    if (t.closest("[data-pclose]")){ closeSheet(); return; }
    if (t.closest("[data-plater]")){ wr(KEY_LATER, Date.now()); hideBanner(); closeSheet(); toast2("다음에 다시 알려 드릴게요 · 화면 아래 ‘특가 알림 설정’에서 언제든 켤 수 있어요"); return; }
    if (t.closest("[data-pstart]")){ openStart(null); return; }
    if (t.closest("[data-psettings]")){ syncStatus().then(sheetSettings); return; }
    if ((b = t.closest("[data-punwatch]"))){
      setWatch(b.getAttribute("data-punwatch"), b.getAttribute("data-kind"), false).then(sheetSettings, function(){ toast2("취소하지 못했어요"); });
      return;
    }
    if ((b = t.closest("[data-poff]"))){
      var all = b.getAttribute("data-poff") === "all";
      if (!confirm(all ? "이 기기의 모든 훈이네 알림을 해제할까요?" : "특가(광고) 알림을 끌까요? 재입고 신청 알림은 계속 받아요.")) return;
      unsubscribe(all).then(function(){
        hideBanner(); paintFooter(); paintWatch();
        /* 철회 처리 결과 알림 */
        sheet('<div class="psh-ic">🔕</div><h3>' + (all ? "모든 알림을 해제했어요" : "특가(광고) 알림을 껐어요") + '</h3>'
          + '<div class="psh-box"><p>광고성 정보 수신 <b>철회</b> · ' + ymd(Date.now()) + '</p><p>훈이네과일야채 단구점</p></div>'
          + '<button type="button" class="psh-main" data-pclose>확인</button>');
      }, function(){ toast2("해제하지 못했어요. 잠시 뒤 다시 해 주세요"); });
    }
  }, true);

  /* ── 사장님 페이지에서 쓰는 것 ── */
  window.PushClient = {
    supported: SUPPORTED, ios: IOS, standalone: STANDALONE,
    current: sub,
    prepare: function(){ return SUPPORTED ? prepare().catch(function(){}) : Promise.resolve(); },
    registerTestDevice: function(){ return subscribe({ consentAd: true, test: true }); },
    unsubscribe: unsubscribe
  };

  /* ── 시작 ── */
  function start(){
    readCampaignParam();
    if (SUPPORTED && (sub() || STANDALONE)) registerSW().catch(function(){});
    syncStatus().then(function(){ paintFooter(); paintWatch(); });
    paintFooter();
    setTimeout(showBanner, 2500);
    var list = document.getElementById("menuList");
    if (list && "MutationObserver" in window){
      var pending = false;
      new MutationObserver(function(){
        if (pending) return; pending = true;
        requestAnimationFrame(function(){ pending = false; paintWatch(); });
      }).observe(list, { childList: true });
      paintWatch();
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
