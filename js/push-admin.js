/* push-admin.js — 사장님 페이지 '📣 푸시 알림' 탭 (2026-12-01)
   발송은 모두 Supabase Edge Function(push-send)에서 사장님 로그인 토큰을 확인한 뒤에만 된다.
   이 화면은 작성·미리보기·확인만 하고, 가격 수정·상품 등록으로 자동 발송되는 일은 없다.
   admin.js 다음에 불러온다 (state · PRODUCTS · IMG · singlePrice · catalogStock · productAvailable · sbToken · toast 사용). */
var PushAdmin = (function(){
  "use strict";
  var FN = SB_URL + "/functions/v1/push-send";
  var SITE = location.origin + location.pathname.replace(/admin\.html$/, "");
  var built = false, data = { stats: null, items: [] };

  function $(s, r){ return (r || document).querySelector(s); }
  function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
  function won(n){ return Number(n || 0).toLocaleString("ko-KR"); }
  function kstHour(d){ return new Date((d || new Date()).getTime() + 9 * 3600000).getUTCHours(); }
  function inAdHours(d){ var h = kstHour(d); return h >= 8 && h < 21; }
  function fmt(t){ if (!t) return ""; var d = new Date(t); return (d.getMonth()+1) + "/" + d.getDate() + " " + String(d.getHours()).padStart(2,"0") + ":" + String(d.getMinutes()).padStart(2,"0"); }

  function call(action, body){
    var b = Object.assign({ action: action }, body || {});
    return fetch(FN, {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": SB_KEY, "Authorization": "Bearer " + (sbToken || "") },
      body: JSON.stringify(b)
    }).then(function(r){
      return r.json().catch(function(){ return {}; }).then(function(j){
        if (!r.ok){ var e = new Error(j.error || ("서버 응답 " + r.status)); e.status = r.status; throw e; }
        return j;
      });
    });
  }

  /* ── 상품 (사장님 페이지와 같은 가격 계산) ── */
  function ov(pid){ return (state.catalog && state.catalog[pid]) || {}; }
  function priceNow(p){ return p.opts ? Math.min.apply(null, p.opts.map(function(_, i){ return optionPrice(p, ov(p.id), i); })) : singlePrice(p, ov(p.id)); }
  function soldNow(p){ var o = ov(p.id), s = catalogStock(p, o); return !!o.soldout || (s !== null && s <= 0) || !productAvailable(p); }
  function prod(pid){ return PRODUCTS.find(function(p){ return p.id === pid; }); }
  function imgOf(p){ var src = p && p.img && IMG[p.img]; return src ? "/" + src.replace(/\?.*$/, "") : ""; }

  function build(){
    var host = $("#tabPush");
    host.innerHTML =
        '<div class="pa-grid" id="paStats"><div class="pa-stat"><b>…</b><span>불러오는 중</span></div></div>'
      + '<div class="pa-card"><h3>✍️ 알림 보내기</h3>'
      +   '<div class="pa-row"><label>알림 종류</label><select id="paKind">'
      +     '<option value="ad">특가·행사 (광고 수신 동의한 손님 전체)</option>'
      +     '<option value="restock">재입고 알림 (그 상품 재입고 신청한 손님)</option>'
      +     '<option value="interest">관심 상품 알림 (관심 담고 광고 수신 동의한 손님)</option></select></div>'
      +   '<div class="pa-row"><label>상품 고르기 (고르면 이름·가격·사진·링크가 자동으로 들어가요)</label><select id="paProd"><option value="">— 상품 없이 직접 쓰기 —</option></select></div>'
      +   '<div class="pa-row"><label>제목 (맨 앞에 "(광고) 훈이네과일야채"가 자동으로 붙어요)</label><input id="paTitle" maxlength="70" placeholder="딸기 폭탄세일!"></div>'
      +   '<div class="pa-row"><label>내용</label><textarea id="paBody" maxlength="200" placeholder="딸기 500g 8,500원! 한정수량, 소진 시 종료."></textarea></div>'
      +   '<div class="pa-row"><label>보내는 방법</label><div class="pa-modes">'
      +     '<label><input type="radio" name="paMode" value="test" checked> 🧪 테스트 (시험 기기만)</label>'
      +     '<label><input type="radio" name="paMode" value="now"> ⚡ 지금 보내기</label>'
      +     '<label><input type="radio" name="paMode" value="schedule"> ⏰ 예약</label></div></div>'
      +   '<div class="pa-row" id="paWhenRow" hidden><label>예약 시간 (오전 8시~오후 9시 전)</label><input type="datetime-local" id="paWhen"></div>'
      +   '<div id="paWarn"></div>'
      +   '<label class="pa-note" style="display:block">미리보기 (안드로이드 기준 · 아이폰은 큰 사진 없이 제목·내용만 보여요)</label>'
      +   '<div class="pa-preview" id="paPrev"></div>'
      +   '<p class="pa-note" id="paCount">받는 기기 수 확인 중…</p>'
      +   '<div class="pa-btns"><button type="button" class="go" id="paSend">보내기 전 최종 확인</button></div>'
      +   '<p class="pa-note">· 광고 알림은 30분에 한 번만, 같은 날 같은 내용은 한 번만 보내져요.<br>· 예약 알림은 보내기 직전에 가격·품절을 다시 확인하고, 달라졌으면 보내지 않아요.<br>· 가격을 고치거나 상품을 올려도 알림이 저절로 나가지 않아요.</p>'
      + '</div>'
      + '<div class="pa-card"><h3>🔔 재입고·관심 신청 현황</h3><ul class="pa-watch" id="paWatch"><li>불러오는 중…</li></ul></div>'
      + '<div class="pa-card"><h3>📜 보낸 알림</h3><div style="overflow-x:auto"><table class="pa-hist" id="paHist"></table></div>'
      +   '<p class="pa-note">주문 수는 이 화면에 불러온 최근 주문 중 알림을 눌러 들어와 24시간 안에 주문한 건이에요.</p></div>'
      + '<div class="pa-card"><h3>🧪 시험 기기</h3><p class="pa-note" id="paTestNote"></p>'
      +   '<div class="pa-btns"><button type="button" id="paTestReg">이 기기를 시험 기기로 등록</button><button type="button" id="paReload">새로고침</button></div></div>';

    var sel = $("#paProd"), h = "";
    PRODUCTS.filter(function(p){ return productAvailable(p) || soldNow(p); }).forEach(function(p){
      h += '<option value="' + esc(p.id) + '">' + esc(p.name + " " + p.unit) + " · " + won(priceNow(p)) + "원" + (p.opts ? "부터" : "") + (soldNow(p) ? " (품절)" : "") + '</option>';
    });
    sel.insertAdjacentHTML("beforeend", h);

    sel.addEventListener("change", fillFromProduct);
    $("#paKind").addEventListener("change", function(){ fillFromProduct(); refreshCount(); });
    ["paTitle","paBody","paWhen"].forEach(function(id){ $("#" + id).addEventListener("input", preview); });
    Array.prototype.forEach.call(document.querySelectorAll('input[name="paMode"]'), function(r){
      r.addEventListener("change", function(){ $("#paWhenRow").hidden = mode() !== "schedule"; preview(); refreshCount(); });
    });
    $("#paSend").addEventListener("click", confirmSend);
    $("#paTestReg").addEventListener("click", registerTest);
    $("#paReload").addEventListener("click", load);
    host.addEventListener("click", function(e){
      var b = e.target.closest("[data-pacancel]");
      if (b) return cancel(b.getAttribute("data-pacancel"));
      b = e.target.closest("[data-pawrite]");
      if (b){ $("#paKind").value = b.getAttribute("data-kind"); $("#paProd").value = b.getAttribute("data-pawrite"); fillFromProduct(); refreshCount(); window.scrollTo(0, 0); }
    });
    built = true;
  }

  function mode(){ var r = document.querySelector('input[name="paMode"]:checked'); return r ? r.value : "test"; }

  function fillFromProduct(){
    var p = prod($("#paProd").value), k = $("#paKind").value;
    if (!p){ preview(); return; }
    var price = won(priceNow(p)) + "원" + (p.opts ? "부터" : "");
    if (k === "restock"){ $("#paTitle").value = p.name + " 다시 들어왔어요!"; $("#paBody").value = p.name + " " + p.unit + " " + price + " · 신청하신 상품이 재입고됐어요. 소진 전에 주문하세요."; }
    else if (k === "interest"){ $("#paTitle").value = "관심 상품 " + p.name + " 소식!"; $("#paBody").value = p.name + " " + p.unit + " " + price + "! 한정수량, 소진 시 종료."; }
    else { $("#paTitle").value = p.name + " 특가!"; $("#paBody").value = p.name + " " + p.unit + " " + price + "! 한정수량, 소진 시 종료."; }
    preview();
  }

  function finalTitle(){
    var t = $("#paTitle").value.trim().replace(/^\(광고\)\s*/, "");
    var k = $("#paKind").value;
    if (k === "ad" || k === "interest" || mode() === "test"){
      if (t.indexOf("훈이네") < 0) t = "훈이네과일야채 " + t;
      t = "(광고) " + t;
    }
    return t;
  }
  function finalBody(){
    var b = $("#paBody").value.trim(), k = $("#paKind").value;
    if ((k === "ad" || k === "interest" || mode() === "test") && b.indexOf("수신거부") < 0) b += "\n수신거부: 사이트 하단 '알림 설정'";
    return b;
  }

  function preview(){
    var p = prod($("#paProd").value), img = imgOf(p);
    $("#paPrev").innerHTML = '<img class="ic" src="assets/icon/icon-192.png" alt="">'
      + '<div class="tx"><b>' + esc(finalTitle() || "제목") + '</b><p>' + esc(finalBody() || "내용") + '</p>'
      + (img ? '<img class="big" src="' + esc(img) + '" alt="">' : '') + '</div>';
    var w = [];
    var m = mode();
    if (m === "now" && !inAdHours()) w.push("지금은 보낼 수 없는 시간이에요 (오전 8시~오후 9시 전만 가능).");
    if (m === "schedule"){
      var t = new Date($("#paWhen").value);
      if ($("#paWhen").value && !inAdHours(t)) w.push("예약 시간이 오전 8시~오후 9시 밖이에요.");
    }
    if (p && soldNow(p) && $("#paKind").value !== "restock") w.push("이 상품은 지금 품절이에요. 품절 상품은 보낼 수 없어요.");
    if (p && soldNow(p) && $("#paKind").value === "restock") w.push("재입고 알림은 판매중으로 바꾼 뒤에 보내 주세요.");
    $("#paWarn").innerHTML = w.map(function(x){ return '<div class="pa-warn">⚠️ ' + esc(x) + '</div>'; }).join("");
  }

  var countSeq = 0;
  function refreshCount(){
    var m = mode(), k = $("#paKind").value, pid = $("#paProd").value, my = ++countSeq;
    var target = m === "test" ? "test" : (k === "ad" ? "all" : "watchers");
    if (target === "watchers" && !pid){ $("#paCount").textContent = "재입고·관심 알림은 상품을 골라야 받는 사람이 정해져요."; return; }
    $("#paCount").textContent = "받는 기기 수 확인 중…";
    call("count", { target: target, kind: k, product_id: pid }).then(function(r){
      if (my !== countSeq) return;
      $("#paCount").innerHTML = "받는 기기: <b>" + won(r.count) + "대</b>" + (target === "test" ? " (시험 기기)" : "");
      $("#paCount").setAttribute("data-n", r.count);
    }).catch(function(e){ if (my === countSeq) $("#paCount").textContent = "받는 기기 수를 못 불러왔어요 (" + e.message + ")"; });
  }

  function confirmSend(){
    var m = mode(), k = $("#paKind").value, pid = $("#paProd").value, p = prod(pid);
    var title = $("#paTitle").value.trim(), body = $("#paBody").value.trim();
    if (!title || !body){ toast("제목과 내용을 넣어 주세요"); return; }
    if ((k === "restock" || k === "interest") && !pid){ toast("재입고·관심 알림은 상품을 골라 주세요"); return; }
    var when = m === "schedule" ? new Date($("#paWhen").value) : null;
    if (m === "schedule" && (!when || isNaN(when.getTime()))){ toast("예약 시간을 골라 주세요"); return; }
    var n = $("#paCount").getAttribute("data-n") || "?";
    var msg = "이대로 보낼까요?\n\n"
      + "방법: " + (m === "test" ? "테스트 (시험 기기만)" : m === "now" ? "지금 바로 손님에게" : "예약 " + fmt(when)) + "\n"
      + "받는 기기: " + n + "대\n\n"
      + "제목: " + finalTitle() + "\n내용: " + finalBody()
      + (p ? "\n\n상품: " + p.name + " " + p.unit + " · 지금 " + won(priceNow(p)) + "원" : "")
      + (m === "test" ? "" : "\n\n※ 보낸 알림은 되돌릴 수 없어요.");
    if (!confirm(msg)) return;
    if (m !== "test" && !confirm("정말 손님들에게 " + (m === "now" ? "지금" : "예약해서") + " 보낼까요? (마지막 확인)")) return;
    var btn = $("#paSend"); btn.disabled = true; btn.textContent = "보내는 중…";
    call("create", {
      mode: m, kind: k, title: title, body: body, product_id: pid || null,
      price_snapshot: p ? priceNow(p) : null,
      image: p ? imgOf(p) : null,
      url: p ? "/?p=" + encodeURIComponent(p.id) : "/",
      scheduled_at: when ? when.toISOString() : null, confirm: true
    }).then(function(r){
      toast(r.scheduled ? "예약했어요 · " + fmt(when) : "보냈어요 · 성공 " + won(r.ok) + " · 실패 " + won(r.fail));
      load();
    }).catch(function(e){ toast("못 보냈어요: " + e.message); load(); })
      .then(function(){ btn.disabled = false; btn.textContent = "보내기 전 최종 확인"; });
  }

  function cancel(id){
    if (!confirm("이 예약 알림을 취소할까요?")) return;
    call("cancel", { id: id }).then(function(r){ toast(r.ok ? "예약을 취소했어요" : "이미 보냈거나 취소된 알림이에요"); load(); },
      function(e){ toast("취소 실패: " + e.message); });
  }

  function registerTest(){
    if (!window.PushClient || !PushClient.supported){
      toast(window.PushClient && PushClient.ios && !PushClient.standalone ? "아이폰은 이 화면을 홈 화면에 추가한 뒤 그 아이콘으로 열어서 등록해 주세요" : "이 브라우저는 알림을 받을 수 없어요");
      return;
    }
    PushClient.registerTestDevice().then(function(s){
      return call("mark-test", { endpoint: s.endpoint, on: true }).then(function(r){
        if (!r.ok) throw new Error("서버에서 기기를 못 찾았어요");
        s.test = true; try { localStorage.setItem("hoonie_push_sub_v1", JSON.stringify(s)); } catch(e){}
      });
    }).then(function(){ toast("이 기기를 시험 기기로 등록했어요"); paintTest(); refreshCount(); load(); },
      function(e){ toast(e && e.denied ? "알림이 차단돼 있어요. 브라우저 설정에서 허용해 주세요" : "등록 실패: " + (e && e.message)); });
  }
  function paintTest(){
    var s = window.PushClient && PushClient.current();
    $("#paTestNote").innerHTML = s && s.test ? "✅ 이 기기는 시험 기기로 등록돼 있어요. 🧪 테스트 발송은 시험 기기에만 가요."
      : "테스트 발송을 받으려면 사장님 폰에서 이 화면을 열고 아래 버튼을 눌러 주세요. (아이폰은 홈 화면에 추가한 아이콘으로 열어야 해요)";
  }

  function paintStats(){
    var s = data.stats;
    if (!s) return;
    var box = function(v, l){ return '<div class="pa-stat"><b>' + won(v) + '</b><span>' + l + '</span></div>'; };
    $("#paStats").innerHTML = box(s.total, "전체 구독 기기") + box(s.valid, "유효한 구독") + box(s.adConsent, "광고 수신 동의")
      + box(s.newToday, "오늘 신규 구독") + box(s.withdrawn, "알림 해제(철회)") + box(s.campaigns, "누적 발송 횟수")
      + box(s.sent, "발송 성공") + box(s.failed, "발송 실패") + box(s.clicks, "알림 클릭");
    var w = s.watch || {}, ids = Object.keys(w), h = "";
    ids.sort(function(a, b){ return (w[b].restock + w[b].interest) - (w[a].restock + w[a].interest); });
    ids.forEach(function(pid){
      var p = prod(pid), name = p ? p.name + " " + p.unit : pid, sold = p ? soldNow(p) : true;
      if (w[pid].restock) h += '<li><span>🔔 재입고 · ' + esc(name) + ' <b>' + w[pid].restock + '명</b>' + (sold ? ' <small>(아직 품절)</small>' : ' <small style="color:#159C97">(지금 판매중)</small>') + '</span>'
        + (sold ? '' : '<button type="button" data-pawrite="' + esc(pid) + '" data-kind="restock">알림 작성</button>') + '</li>';
      if (w[pid].interest) h += '<li><span>♡ 관심 · ' + esc(name) + ' <b>' + w[pid].interest + '명</b></span>'
        + '<button type="button" data-pawrite="' + esc(pid) + '" data-kind="interest">알림 작성</button></li>';
    });
    $("#paWatch").innerHTML = h || '<li>아직 신청이 없어요.</li>';
  }

  var ST = { draft:"작성", scheduled:"예약됨", sending:"보내는 중", sent:"보냄", canceled:"취소", failed:"실패", blocked:"막힘" };
  var KD = { ad:"특가", restock:"재입고", interest:"관심", test:"테스트" };
  function paintHist(){
    var orders = (state.orders || []);
    var h = '<tr><th>시간</th><th>종류</th><th>제목</th><th>상태</th><th>받음/실패</th><th>클릭</th><th>주문</th><th></th></tr>';
    data.items.forEach(function(c){
      var oc = orders.filter(function(o){ return o.pushCampaign === c.id; }).length;
      h += '<tr><td>' + fmt(c.sent_at || c.scheduled_at || c.created_at) + '</td><td>' + (KD[c.kind] || c.kind) + '</td>'
        + '<td>' + esc(c.title) + (c.status_note ? '<br><small style="color:#d9534f">' + esc(c.status_note) + '</small>' : '') + '</td>'
        + '<td class="st ' + c.status + '">' + (ST[c.status] || c.status) + '</td>'
        + '<td>' + won(c.sent_count) + ' / ' + won(c.fail_count) + '</td><td>' + won(c.click_count) + '</td><td>' + oc + '</td>'
        + '<td>' + (c.status === "scheduled" ? '<button type="button" data-pacancel="' + c.id + '">예약 취소</button>' : '') + '</td></tr>';
    });
    if (!data.items.length) h += '<tr><td colspan="8">아직 보낸 알림이 없어요.</td></tr>';
    $("#paHist").innerHTML = h;
  }

  function load(){
    paintTest();
    return call("setup").then(function(){
      return Promise.all([call("stats"), call("list")]);
    }).then(function(r){
      data.stats = r[0]; data.items = r[1].items || [];
      paintStats(); paintHist(); refreshCount();
    }).catch(function(e){
      $("#paStats").innerHTML = '<div class="pa-warn">⚠️ 알림 서버에 연결하지 못했어요: ' + esc(e.message) + '</div>';
    });
  }

  function render(){
    if (!built) build();
    if (window.PushClient && PushClient.prepare) PushClient.prepare();   /* 아이폰: 버튼 누를 때 바로 구독되게 미리 준비 */
    preview(); load();
  }
  return { render: render };
})();
