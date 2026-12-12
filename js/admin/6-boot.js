/* admin/6-boot.js — 탭, 이벤트 연결, 로그인·권한, 시작(authStart)
   admin 화면 코드를 나눈 6/6번째 파일. 모두 전역 함수이고, HTML 에서 1→6 순서로 불러온다. */
/* ── 탭 ────────────────────────────────── */
function setTab(t){
  if (isStaff() && (t === "claims" || t === "security" || t === "push")) t = "orders";
  state.tab = t;
  $$("#tabs button").forEach(function(b){ b.classList.toggle("on", b.getAttribute("data-tab") === t); });
  $("#tabOrders").hidden = t !== "orders";
  $("#tabClaims").hidden = t !== "claims";
  $("#tabProducts").hidden = t !== "products";
  $("#tabSecurity").hidden = t !== "security";
  $("#tabPush").hidden = t !== "push";
  if (t === "orders") renderOrders();
  else if (t === "claims") renderClaims();
  else if (t === "security") openSecurity();
  else if (t === "push") openPush();
  else renderProducts();
  window.scrollTo(0, 0);
}

/* 지난 주문은 접수일(한국 시간)로 따로 조회하고, 오늘 주문 목록과 동기화에 섞지 않는다. */
function historyDate(daysAgo){
  return new Date(Date.now() + (9 - daysAgo * 24) * 3600000).toISOString().slice(0, 10);
}
function historyOrdersFor(date, offset){
  var start = new Date(date + "T00:00:00+09:00");
  var end = new Date(start.getTime() + 86400000);
  var pageSize = 100;
  var path = "retail_orders?select=id,status,created_at,data->name,data->phone,data->addr,data->mode,data->items,data->total"
    + "&created_at=gte." + encodeURIComponent(start.toISOString())
    + "&created_at=lt." + encodeURIComponent(end.toISOString())
    + "&order=created_at.desc,id.desc&limit=" + pageSize + "&offset=" + offset;
  return sbCall(path).then(function(rows){
    if (rows.length < pageSize) return rows;
    return historyOrdersFor(date, offset + pageSize).then(function(rest){ return rows.concat(rest); });
  });
}
function historyOrderHtml(row){
  var time = new Intl.DateTimeFormat("ko-KR", {timeZone:"Asia/Seoul", hour:"2-digit", minute:"2-digit", hourCycle:"h23"});
  var items = Array.isArray(row.items) ? row.items : [];
  return '<article class="history-order"><b>' + esc(row.name || "손님") + ' · ' + esc(row.id) + '</b>'
    + '<p>' + esc(time.format(new Date(row.created_at))) + ' · ' + (row.mode === "pickup" ? "포장" : "배달")
    + ' · ' + statusLabel(row) + ' · ' + money(row.total) + '원</p>'
    + '<p>전화번호 ' + esc(row.phone || "미등록") + '</p>'
    + (row.mode === "pickup" ? '' : '<p>배달 주소 ' + esc(row.addr || "미등록") + '</p>')
    + '<p>' + items.map(function(item){
      return esc(item.name || "") + (item.opt ? ' ' + esc(item.opt) : '') + ' × ' + esc(item.qty);
    }).join(', ') + '</p></article>';
}
function bindOrderHistory(){
  if (isStaff()) return;
  var panel = $("#orderHistory"), form = $("#historyForm"), input = $("#historyDate");
  var status = $("#historyStatus"), results = $("#historyResults"), request = 0;
  panel.hidden = false;
  input.value = historyDate(1);
  function search(){
    var date = input.value;
    var current = ++request;
    results.textContent = "";
    if (date > historyDate(0)){
      status.textContent = "오늘 또는 지난 날짜를 선택해 주세요.";
      return;
    }
    status.textContent = "주문을 불러오는 중이에요.";
    historyOrdersFor(date, 0).then(function(rows){
      if (current !== request) return;
      results.innerHTML = rows.map(historyOrderHtml).join("");
      status.textContent = date + " 접수 주문 " + rows.length + "건";
    }).catch(function(){
      if (current === request) status.textContent = "주문을 불러오지 못했어요. 다시 조회해 주세요.";
    });
  }
  form.addEventListener("submit", function(e){ e.preventDefault(); search(); });
  form.addEventListener("click", function(e){
    var button = e.target.closest("[data-history-days]");
    if (!button) return;
    input.value = historyDate(Number(button.getAttribute("data-history-days")));
    search();
  });
}

/* ── 이벤트 ─────────────────────────────── */
function bind(){
  bindOrderHistory();
  $("#alarmBtn").addEventListener("click", function(){ setAlarm(!alarm.on); });
  $("#keepBtn").addEventListener("click", toggleWake);
  $("#alarmModal").addEventListener("click", function(e){
    var row = e.target.closest("[data-amno]");
    if (row){ ackOrder(row.getAttribute("data-amno")); return; }
    if (e.target.closest("#amAck")) ackAll();
  });
  $("#tabs").addEventListener("click", function(e){
    var b = e.target.closest("[data-tab]");
    if (b) setTab(b.getAttribute("data-tab"));
  });
  $("#filters").addEventListener("click", function(e){
    var b = e.target.closest("[data-f]");
    if (!b) return;
    state.filter = b.getAttribute("data-f");
    renderOrders();
  });
  var pab = $("#printAll");
  if (pab) pab.addEventListener("click", printAllReceipts);
  var ob = $("#orphanBar");
  if (ob) ob.addEventListener("click", function(e){
    if (e.target.closest("#orphanRestore")){ restoreOrphans(); return; }
    if (e.target.closest("#orphanDrop")) dropOrphans();
  });
  $("#orderList").addEventListener("click", function(e){
    var bk = e.target.closest("[data-blockphone]");
    if (bk){ toggleCustBlock(bk.getAttribute("data-blockname"), bk.getAttribute("data-blockphone")); return; }
    var sp = e.target.closest("[data-shopprint]");
    if (sp){ sendShopPrint(sp.getAttribute("data-shopprint")); return; }
    var rp = e.target.closest("[data-rcpt]");
    if (rp){ printOrderReceipt(rp.getAttribute("data-rcpt")); return; }
    var bb = e.target.closest("[data-b2b]");
    if (bb){ sendB2bInvite(bb.getAttribute("data-b2b")); return; }
    var cx = e.target.closest("[data-cancel]");
    if (cx){ openCancel(cx.getAttribute("data-cancel")); return; }
    /* 입금 확인 / 입금 취소 */
    var pb = e.target.closest("[data-paid]");
    if (pb){
      var pcard = pb.closest(".ocard");
      var pno = pb.getAttribute("data-order-id") || (pcard && pcard.getAttribute("data-no")) || "";
      var wantPaid = pb.getAttribute("data-paid") === "1";
      if (!wantPaid && !window.confirm(pno + " 입금 확인을 취소하고 ‘미입금’으로 되돌릴까요?")) return;
      setOrderPaid(pno, wantPaid, "manual");
      return;
    }
    var b = e.target.closest("[data-act]");
    if (!b) return;
    var card = e.target.closest(".ocard");
    if (!card) return;
    setStatus(card.getAttribute("data-no"), b.getAttribute("data-act"));
  });

  var bbox = $("#blockedBox");
  if (bbox) bbox.addEventListener("click", function(e){
    var ub = e.target.closest("[data-unblockh]");
    if (ub) unblockHash(ub.getAttribute("data-unblockh"));
  });

  /* 주문 취소 사유 모달 */
  var cxm = $("#cxModal");
  if (cxm) cxm.addEventListener("click", function(e){
    var r = e.target.closest("[data-cx]");
    if (r){ cancelOrder(r.getAttribute("data-cxno"), r.getAttribute("data-cx")); return; }
    if (e.target.closest("#cxClose") || e.target === cxm) closeCancel();
  });
  document.addEventListener("keydown", function(e){ if (e.key === "Escape") closeCancel(); });

  /* 사진 접수 탭 */
  $("#clFilters").addEventListener("click", function(e){
    var b = e.target.closest("[data-cf]");
    if (!b) return;
    state.cf = b.getAttribute("data-cf");
    renderClaims();
  });
  $("#claimList").addEventListener("click", function(e){
    var bk = e.target.closest("[data-blockphone]");
    if (bk){ toggleCustBlock(bk.getAttribute("data-blockname"), bk.getAttribute("data-blockphone")); return; }
    var ph = e.target.closest("[data-photo]");
    if (ph){ ph.classList.toggle("big"); return; }
    var b = e.target.closest("[data-cact]");
    if (!b) return;
    var card = e.target.closest(".ccard");
    if (!card) return;
    setClaimStatus(card.getAttribute("data-cno"), b.getAttribute("data-cact"));
  });

  var pq = $("#pq");
  pq.addEventListener("input", function(){
    state.q = pq.value;
    renderProducts();
  });
  $("#resetAll").addEventListener("click", function(){
    if (isStaff()){ toast("직원 계정은 전체 초기화를 할 수 없어요"); return; }
    /* 실수로 한 번 눌러도 오늘 가격·품절·남은 수량이 전부 지워지지 않게 두 번 확인한다 */
    if (!window.confirm("정말 전체 초기화할까요?\n\n오늘 고친 가격·품절·남은 수량·코멘트·등급이 모두 지워지고\n손님 화면이 처음 가격으로 바로 바뀝니다.")) return;
    if (!window.confirm("되돌릴 수 없어요. 그래도 초기화할까요?")) return;
    catSave.pending = [];
    /* 주문 막은 손님 명단은 가격 초기화와 관계없이 그대로 둔다 */
    var keepBlk = readCatalog().items[BLOCK_ITEM_KEY], keep0 = {};
    if (keepBlk) keep0[BLOCK_ITEM_KEY] = keepBlk;
    saveLocalCatalog({items: keep0, updatedAt: Date.now()});
    queueCatalogSave(function(d){ var b = d.items && d.items[BLOCK_ITEM_KEY], k = {}; if (b) k[BLOCK_ITEM_KEY] = b; d.items = k; });
    renderProducts();
    toast("원래 가격·판매 상태로 되돌렸어요");
  });

  $("#prodList").addEventListener("click", function(e){
    var ex = e.target.closest("[data-expand]");
    if (ex){
      var pid = ex.getAttribute("data-expand");
      var panel = document.getElementById(ex.getAttribute("aria-controls"));
      if (!panel) return;
      var expanded = panel.hidden;
      if (expanded) state.expandedProducts.add(pid);
      else state.expandedProducts.delete(pid);
      panel.hidden = !expanded;
      ex.setAttribute("aria-expanded", String(expanded));
      return;
    }
    var so = e.target.closest("[data-sold]");
    if (so){
      var soldPid = so.getAttribute("data-sold");
      var soldP = byId(soldPid);
      var cur = isSold(soldP);
      if (cur){
        /* 품절 해제 — 남은 수량이 0이면 살 수 없으므로 1로 올려 준다 (한 번에 저장) */
        patchItem(soldPid, function(it){
          delete it.soldout;
          var stock = soldP ? catalogStock(soldP, it) : null;
          if (stock !== null && stock <= 0) it.stock = 1;
          it.stockRevision = PRICE_REVISION;
        });
      } else patchItem(soldPid, {soldout: true});
      deferRender();
      toast(cur ? (soldP ? soldP.name : "상품") + " 품절을 풀었어요" : (soldP ? soldP.name : "상품") + "을(를) 품절로 바꿨어요");
      return;
    }
  });

  var timers = {}, timerFns = {};
  function debounced(el, key, fn, wait){
    clearTimeout(timers[key]);
    timerFns[key] = fn;
    timers[key] = setTimeout(function(){ delete timers[key]; delete timerFns[key]; fn(); }, wait || 320);
  }
  /* 칸을 벗어나면(change) 기다리던 저장을 바로 한다 */
  function flushDebounced(key){
    if (!timerFns[key]) return;
    clearTimeout(timers[key]);
    var fn = timerFns[key];
    delete timers[key]; delete timerFns[key];
    fn();
  }
  /* 가격은 치는 도중 값(1 → 12 → 120 …)이 손님 화면에 잠깐씩 나가지 않게 1.5초 기다린다.
     100원 미만이거나 지금 가격의 절반 아래로 확 내려가면 자동 저장하지 않고, 칸을 벗어날 때 확인을 받는다. */
  var PRICE_WAIT = 1500, PRICE_MIN = 100;
  function priceLooksOk(oldV, v){ return v >= PRICE_MIN && !(oldV && v < oldV * 0.5); }
  function priceConfirm(name, oldV, v){
    if (v < PRICE_MIN){ toast("가격은 " + money(PRICE_MIN) + "원 이상으로 넣어 주세요"); return false; }
    if (oldV && v < oldV * 0.5) return window.confirm(name + " 가격을 " + money(oldV) + "원 → " + money(v) + "원으로 크게 내릴까요?");
    return true;
  }
  $("#prodList").addEventListener("input", function(e){
    var t = e.target;
    if (isStaff() && (t.matches("[data-price]") || t.matches("[data-opt]") || t.matches("[data-comment]"))) return;
    if (t.matches("[data-price]")){
      var pid = t.getAttribute("data-price"), v = parseInt(t.value, 10);
      if (!v || v <= 0){ clearTimeout(timers["p" + pid]); delete timerFns["p" + pid]; return; }
      var pp = byId(pid), old = pp ? effPrice(pp, 0) : 0;
      if (!priceLooksOk(old, v)){ clearTimeout(timers["p" + pid]); delete timerFns["p" + pid]; return; }
      debounced(t, "p" + pid, function(){ patchItem(pid, {price: v}); }, PRICE_WAIT);
      return;
    }
    if (t.matches("[data-opt]")){
      var pid2 = t.getAttribute("data-opt"), oi = parseInt(t.getAttribute("data-oi"), 10), v2 = parseInt(t.value, 10);
      var okey = "o" + pid2 + "_" + oi;
      if (!v2 || v2 <= 0){ clearTimeout(timers[okey]); delete timerFns[okey]; return; }
      var po = byId(pid2), oldo = po ? effPrice(po, oi) : 0;
      if (!priceLooksOk(oldo, v2)){ clearTimeout(timers[okey]); delete timerFns[okey]; return; }
      debounced(t, okey, function(){
        var p = byId(pid2), arr = [];
        for (var i=0;i<p.opts.length;i++) arr[i] = effPrice(p, i);
        arr[oi] = v2;
        patchItem(pid2, {opts: arr});
      }, PRICE_WAIT);
      return;
    }
    if (t.matches("[data-stock]")){
      var pid3 = t.getAttribute("data-stock");
      debounced(t, "s" + pid3, function(){
        var raw = t.value.trim();
        if (raw === ""){ patchItem(pid3, {stock: undefined}); return; }
        var n = parseInt(raw, 10);
        if (isNaN(n) || n < 0) return;
        patchItem(pid3, {stock: n});
        if (n <= 5) deferRender();
      });
      return;
    }
    if (t.matches("[data-comment]")){
      var pid4 = t.getAttribute("data-comment");
      debounced(t, "c" + pid4, function(){
        var v4 = t.value.trim();
        patchItem(pid4, {comment: v4 ? v4 : undefined});
      });
    }
  });
  // 수량 입력 후 포커스를 벗어나면 배지 갱신
  $("#prodList").addEventListener("change", function(e){
    if (e.target.matches("[data-grade]")){
      if (isStaff()) return;
      var pidg = e.target.getAttribute("data-grade");
      patchItem(pidg, {grade: e.target.value});
      deferRender();
      var pg = byId(pidg);
      toast((pg ? pg.name : "상품") + " 등급을 바꿨어요");
      return;
    }
    var t = e.target;
    if (t.matches("[data-pickup]")){
      if (isStaff()) return;
      savePickup(t.getAttribute("data-pickup"), parseInt(t.getAttribute("data-oi"), 10) || 0, t.value);
      return;
    }
    if (!isStaff() && t.matches("[data-price]")){
      var pid = t.getAttribute("data-price"), p = byId(pid), v = parseInt(t.value, 10), old = p ? effPrice(p, 0) : 0;
      if (timerFns["p" + pid]) flushDebounced("p" + pid);
      else if (v > 0 && v !== old){
        if (priceConfirm(p ? p.name : "상품", old, v)) patchItem(pid, {price: v});
        else t.value = old;
      }
    } else if (!isStaff() && t.matches("[data-opt]")){
      var pid2 = t.getAttribute("data-opt"), oi = parseInt(t.getAttribute("data-oi"), 10), p2 = byId(pid2);
      var v2 = parseInt(t.value, 10), old2 = p2 ? effPrice(p2, oi) : 0, okey = "o" + pid2 + "_" + oi;
      if (timerFns[okey]) flushDebounced(okey);
      else if (p2 && v2 > 0 && v2 !== old2){
        if (priceConfirm(p2.name + " " + p2.opts[oi].label, old2, v2)){
          var arr = [];
          for (var i=0;i<p2.opts.length;i++) arr[i] = effPrice(p2, i);
          arr[oi] = v2;
          patchItem(pid2, {opts: arr});
        } else t.value = old2;
      }
    } else if (t.matches("[data-stock]")) flushDebounced("s" + t.getAttribute("data-stock"));
    else if (!isStaff() && t.matches("[data-comment]")) flushDebounced("c" + t.getAttribute("data-comment"));
    if (t.matches("[data-stock]") || t.matches("[data-price]") || t.matches("[data-opt]")) deferRender();
  });

  /* 손님 화면에서 주문이 들어오면 바로 새로고침 */
  window.addEventListener("storage", function(e){
    if (!e.key) return;
    if (e.key === ORDERS_KEY){ state.orders = readOrders(); if (state.tab === "orders") renderOrders(); checkNewOrders(state.orders); }
    else if (e.key === CATALOG_KEY){ state.catalog = readCatalog().items; if (state.tab === "products") renderProducts(); renderOrders(); }
    else if (e.key === CLAIM_KEY){ state.claims = readClaims(); renderClaimNums(); if (state.tab === "claims") renderClaims(); }
  });
}

function init(){
  state.catalog = readCatalog().items;
  state.orders = readOrders();
  state.claims = readClaims();
  alarmRead();
  /* 배포본(htmlpreview)에서는 상대 경로가 깨지므로 손님 화면 주소를 직접 계산한다 */
  var link = document.querySelector(".shoplink");
  if (link && location.hostname.indexOf("htmlpreview.github.io") > -1){
    link.href = "https://htmlpreview.github.io/?https://github.com/hhh3350-lab/hoonie-b2b/blob/main/shop.html";
  }
  tick();
  setInterval(tick, 30000);
  renderOrders();
  renderClaimNums();
  renderOrphanBar();
  bind();
  alarmBoot();          /* 알림 토글·새 주문 감지 준비 (첫 화면 주문은 '이미 본 것' 처리) */
  syncStart();          /* 손님 화면·공용 DB와 5초마다 맞추기 */
}

/* ── 로그인 게이트 ─────────────────────────────────
   admin.html 은 로그인 전에는 아무 데이터도 부르지 않는다.
   로그인에 성공해야 init() 이 돌아 주문·접수·상품을 불러온다.
   아이디·비밀번호는 코드에 없다 — 화면에서 입력받은 값을 Supabase 에 확인한다. */
/* ── 권한: 완전 관리자(ADMIN) / 직원(STAFF) ──
   관리자: ADMIN_EMAILS 에 있거나 Supabase app_metadata.role === "admin".
   직원: STAFF_EMAILS 에 있거나 app_metadata.role === "staff" (user_metadata.role 은 @huns-fruit.kr 계정만 인정).
   어느 명단에도 없는 계정은 데이터를 하나도 불러오지 않고 바로 로그아웃 (2026-11-29 보안 강화).
   직원은 주문 진행(접수·배달·포장·완료)과 품절/판매중·남은 수량만 바꾼다.
   매출, 사진 접수, 주문 취소·되돌리기, 가격·등급·코멘트 수정, 전체 초기화는 숨기고 막는다.
   ⚠️ 화면에서 막는 것이라 DB 권한(RLS)까지 나뉜 것은 아니다. */
var LOGIN_DOMAIN = "@huns-fruit.kr";
/* 아이디만 넣었을 때 실제 계정 이메일 (Supabase 에 만들어 둔 계정) */
var LOGIN_ALIAS = { "daon1531": "daon1531@naver.com", "admin": "admin@huns-fruit.kr" };
var ADMIN_EMAILS = ["admin@huns-fruit.kr", "hhh3350@naver.com"];
var STAFF_EMAILS = ["daon1531@naver.com", "daon1531@huns-fruit.kr"];
var ROLE = "admin";
function jwtClaims(tok){
  try {
    var p = String(tok || "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    while (p.length % 4) p += "=";
    return JSON.parse(decodeURIComponent(escape(atob(p))));
  } catch(e){ return {}; }
}
function detectRole(){
  var s = authReadSession();
  var c = jwtClaims(s && s.access_token);
  var email = String(c.email || (s && s.email) || "").toLowerCase();
  var meta = c.user_metadata || {}, app = c.app_metadata || {};
  if (ADMIN_EMAILS.indexOf(email) > -1 || app.role === "admin") return "admin";
  if (STAFF_EMAILS.indexOf(email) > -1 || app.role === "staff") return "staff";
  if (meta.role === "staff" && /@huns-fruit\.kr$/.test(email)) return "staff";
  return "none";
}
function isStaff(){ return ROLE === "staff"; }
function applyRole(){
  ROLE = detectRole();
  document.body.classList.toggle("staff", isStaff());
  var b = $("#staffBadge"); if (b) b.hidden = !isStaff();
  var sn = $(".staffnote"), an = $(".adminnote");
  if (sn) sn.hidden = !isStaff();
  if (an) an.hidden = isStaff();
  var st = $("#secTabBtn"); if (st) st.hidden = isStaff();     /* 보안 로그는 사장님 계정만 */
  var pt = $("#pushTabBtn"); if (pt) pt.hidden = isStaff();    /* 푸시 알림도 사장님 계정만 */
}

var booted = false;
var authTimer = null;
var authBusy = false;

function setLoginMsg(msg){
  var el = $("#loginMsg");
  if (!el) return;
  el.textContent = msg || "";
  el.hidden = !msg;
}
function lockLogin(msg){
  document.body.classList.add("locked");
  var g = $("#loginGate");
  if (g) g.hidden = false;
  setLoginMsg(msg || "");
  var em = $("#loginEmail");
  if (em) setTimeout(function(){ try { em.focus(); } catch(e){} }, 150);
}
function unlockApp(){
  document.body.classList.remove("locked");
  var g = $("#loginGate");
  if (g) g.hidden = true;
}
function startAuthTimer(){
  if (authTimer) clearInterval(authTimer);
  authTimer = setInterval(function(){
    var s = authReadSession();
    if (s && authExpired(s)) renewAuth().catch(function(){});
  }, 60000);
}
/* refresh_token 으로 조용히 세션 갱신 */
function renewAuth(){
  var s = authReadSession();
  if (!s || !s.refresh_token) return Promise.reject(new Error("no session"));
  return authRefresh(s.refresh_token).then(function(d){
    var ns = authPack(d);
    if (!ns.email) ns.email = s.email;
    authSaveSession(ns, authIsKept());
    sbSetToken(ns.access_token);
    return ns;
  });
}
/* 401·403 — 한 번만 갱신해 보고, 안 되면 로그인 화면으로 돌아간다 */
function onAuthFail(){
  if (authBusy) return;
  authBusy = true;
  renewAuth().then(function(){
    authBusy = false;
    if (booted && sbOn()) syncPullAll();
  }).catch(function(){
    authBusy = false;
    endAuth("로그인이 만료됐어요. 다시 로그인해 주세요.");
  });
}
/* 세션 지우고 로그인 화면으로 (새로고침으로 남은 화면·타이머까지 정리) */
function endAuth(msg){
  var s = authReadSession();
  var tok = s && s.access_token;
  if (authTimer){ clearInterval(authTimer); authTimer = null; }
  authClearSession();
  sbSetToken(null); sbAuthFail = null;
  try { stopPoll(); } catch(e){}
  try { stopRinging(); stopVoice(); flashTitle(false); } catch(e){}
  try { if (msg) sessionStorage.setItem(AUTH_MSG_KEY, msg); } catch(e){}
  var done = tok ? authLogoutCall(tok).catch(function(){}) : Promise.resolve();
  Promise.race([done, new Promise(function(r){ setTimeout(r, 1200); })]).then(function(){
    location.reload();
  });
}
function doLogin(){
  var em = $("#loginEmail"), pw = $("#loginPassword"), keep = $("#loginKeep"), btn = $("#loginBtn");
  var email = ((em && em.value) || "").trim();
  var pass = (pw && pw.value) || "";
  if (!email || !pass){ setLoginMsg("아이디(이메일)와 비밀번호를 넣어 주세요"); return; }
  if (email.indexOf("@") < 0){   /* 아이디만: 등록된 별칭이 있으면 그 이메일, 없으면 @huns-fruit.kr */
    var idk = email.toLowerCase();
    email = LOGIN_ALIAS[idk] || (idk + LOGIN_DOMAIN);
  }
  setLoginMsg("");
  if (btn){ btn.disabled = true; btn.textContent = "로그인 중…"; }
  authLogin(email, pass).then(function(d){
    var s = authPack(d);
    authSaveSession(s, !!(keep && keep.checked));
    sbSetToken(s.access_token);
    sbAuthFail = onAuthFail;
    if (pw) pw.value = "";
    if (btn){ btn.disabled = false; btn.textContent = "로그인"; }
    startAuthTimer();
    bootAdmin();
    toast("로그인했어요");
  }).catch(function(err){
    if (btn){ btn.disabled = false; btn.textContent = "로그인"; }
    setLoginMsg((err && err.message) ? err.message : "로그인하지 못했어요");
  });
}
function bootAdmin(){
  if (booted) return;
  applyRole();
  if (ROLE === "none"){ endAuth("이 계정은 관리자 페이지 권한이 없어요. 사장님께 문의해 주세요."); return; }
  booted = true;
  unlockApp();
  init();
}
function bindAuth(){
  var f = $("#loginForm");
  if (f) f.addEventListener("submit", function(e){ e.preventDefault(); doLogin(); });
  var lb = $("#logoutBtn");
  if (lb) lb.addEventListener("click", function(){ endAuth("로그아웃했어요."); });
}
function authStart(){
  bindAuth();
  var notice = "";
  try { notice = sessionStorage.getItem(AUTH_MSG_KEY) || ""; sessionStorage.removeItem(AUTH_MSG_KEY); } catch(e){}
  var s = authReadSession();
  if (!s){ lockLogin(notice); return; }
  sbSetToken(s.access_token);
  sbAuthFail = onAuthFail;
  if (!authExpired(s)){ bootAdmin(); startAuthTimer(); return; }
  /* access_token 이 만료됐어도 refresh_token 이 남아 있으면 조용히 갱신하고 바로 들어간다 */
  renewAuth().then(function(){
    bootAdmin(); startAuthTimer();
  }).catch(function(){
    authClearSession(); sbSetToken(null); sbAuthFail = null;
    lockLogin("로그인 시간이 만료됐어요. 다시 로그인해 주세요.");
  });
}

/* 로그인 확인부터 시작 — 인증 전에는 init() 이 돌지 않는다 */
authStart();
