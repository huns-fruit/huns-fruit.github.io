/* admin/5-manage.js — 상품 관리, 주문 보안 로그·알림 주제, 푸시 알림 관리
   admin 화면 코드를 나눈 5/6번째 파일. 모두 전역 함수이고, HTML 에서 1→6 순서로 불러온다. */
/* ── 상품 관리 ──────────────────────────── */
function prodMatches(p){
  var q = state.q.trim().toLowerCase();
  if (!q) return true;
  var hay = p.name + " " + p.unit + " " + (p.origin || "") + " " + (p.desc || "") + " " + (p.tags || []).join(" ");
  return hay.toLowerCase().indexOf(q) > -1;
}
function prodRowHtml(p){
  var sold = isSold(p), stock = effStock(p), cmt = ov(p.id).comment || "";
  var low = (!sold && stock !== null && stock <= 5) ? '<span class="low' + (stock <= 2 ? '' : ' soon') + '">오늘 ' + stock + unitWord(p) + ' 남음</span>' : '';
  var expanded = state.expandedProducts.has(p.id);
  var h = '<div class="prow' + (sold ? ' sold' : '') + '" data-pid="' + p.id + '">';
  h += '<div class="th">' + thumb(p) + (sold ? '<span class="so">품절</span>' : '') + '</div>';
  h += '<div class="pbody"><div class="pname"><b>' + esc(p.name) + '</b><small>' + esc(p.unit) + '</small>'
    + (sold ? '<span class="low soldtag">품절</span>' : '') + low + gradeChipHtml(p) + '</div>';
  h += '<div class="pctl">';
  var staff = isStaff();   /* 직원: 가격·등급·코멘트는 보기만 */
  if (p.opts){
    h += '<button class="pexpand" data-expand="' + p.id + '" aria-controls="product-options-' + p.id + '" aria-expanded="' + expanded + '">옵션 ' + p.opts.length + '개 가격</button>';
  } else if (staff){
    h += '<span class="pro"><label>가격</label>' + money(effPrice(p, 0)) + '원</span>';
  } else {
    h += '<span class="pfield"><label>가격</label><input type="number" inputmode="numeric" data-price="' + p.id + '" value="' + effPrice(p, 0) + '" aria-label="' + esc(p.name) + ' 가격"><em>원</em></span>';
    h += pickupFieldHtml(p, 0);
  }
  if (!p.opts && staff && pickupPriceOf(p, ov(p.id), 0, effPrice(p, 0)) !== null){
    h += '<span class="pro pk"><label>포장가</label>' + money(pickupPriceOf(p, ov(p.id), 0, effPrice(p, 0))) + '원</span>';
  }
  h += '<span class="pfield"><label>남은 수량</label><input type="number" inputmode="numeric" data-stock="' + p.id + '" value="' + (stock === null ? "" : stock) + '" placeholder="—" aria-label="' + esc(p.name) + ' 남은 수량"><em>' + unitWord(p) + '</em></span>';
  h += '<button class="ptoggle' + (sold ? ' off' : '') + '" data-sold="' + p.id + '" aria-pressed="' + (sold ? 'true' : 'false') + '">'
    + (sold ? '품절 해제' : '판매중') + '</button>';
  if (p.grade && !staff){
    h += '<span class="pfield gfield"><label>등급</label><select data-grade="' + p.id + '" aria-label="' + esc(p.name) + ' 등급">'
      + gradeOpts(adminGrade(p)) + '</select></span>';
  }
  h += '</div>';
  if (p.opts){
    h += '<div class="popts" id="product-options-' + p.id + '"' + (expanded ? '' : ' hidden') + '>';
    for (var i=0;i<p.opts.length;i++){
      if (staff){ h += '<div class="popt"><span class="ol">' + esc(p.opts[i].label) + '</span><span class="pro">' + money(effPrice(p, i)) + '원</span></div>'; continue; }
      h += '<div class="popt"><span class="ol">' + esc(p.opts[i].label) + '</span>'
        +  '<span class="pfield"><input type="number" inputmode="numeric" data-opt="' + p.id + '" data-oi="' + i + '" value="' + effPrice(p, i) + '" aria-label="' + esc(p.name) + ' ' + esc(p.opts[i].label) + ' 가격"><em>원</em></span>'
        +  pickupFieldHtml(p, i) + '</div>';
    }
    h += '</div>';
  }
  if (staff) h += (cmt ? '<p class="pcmt-ro">💬 ' + esc(cmt) + '</p>' : '');
  else h += '<input class="pcmt" type="text" data-comment="' + p.id + '" value="' + esc(cmt) + '" maxlength="60" placeholder="사장님 한 줄 코멘트 (예: 오늘 새벽에 들어왔어요)" aria-label="' + esc(p.name) + ' 코멘트">';
  h += '</div></div>';
  return h;
}
/* 포장(매장픽업) 행사가 칸 — 비워 두면 행사 없음 · 배달 가격보다 싸야 적용 (catalog.js pickupPriceOf) */
function pickupRaw(p, oi){
  var o = ov(p.id), v = p.opts ? (o.pickupOpts || [])[oi] : o.pickup;
  return (typeof v === "number" && v > 0) ? v : "";
}
function pickupFieldHtml(p, oi){
  var v = pickupRaw(p, oi), on = v !== "" && v < effPrice(p, oi);
  return '<span class="pfield pkfield' + (on ? ' on' : '') + '"><label>🏪 포장가</label>'
    + '<input type="number" inputmode="numeric" data-pickup="' + p.id + '" data-oi="' + oi + '" value="' + v + '" placeholder="없음" aria-label="' + esc(p.name) + (p.opts ? ' ' + esc(p.opts[oi].label) : '') + ' 포장가"><em>원</em></span>';
}
function savePickup(pid, oi, raw){
  var p = byId(pid);
  if (!p) return;
  var v = parseInt(String(raw).trim(), 10);
  var clear = String(raw).trim() === "" || !v || v <= 0;
  if (!clear){
    var d = effPrice(p, oi);
    if (v < 100){ toast("포장가는 100원 이상으로 넣어 주세요"); deferRender(); return; }
    if (v >= d){ toast("포장가는 배달 가격(" + money(d) + "원)보다 싸야 해요"); deferRender(); return; }
  }
  var name = p.name + (p.opts ? " " + p.opts[oi].label : "");
  if (p.opts){
    var arr = (ov(pid).pickupOpts || []).slice();
    for (var i=0;i<p.opts.length;i++) if (typeof arr[i] !== "number") arr[i] = null;
    arr[oi] = clear ? null : v;
    var any = arr.some(function(x){ return typeof x === "number" && x > 0; });
    patchItem(pid, {pickupOpts: any ? arr : undefined});
  } else {
    patchItem(pid, {pickup: clear ? undefined : v});
  }
  toast(clear ? name + " 포장가 행사를 껐어요" : name + " 포장가 " + money(v) + "원 · 포장 주문에만 적용돼요");
  deferRender();
}
/* 입/블러·클릭 이벤트 중에 innerHTML 을 갈아치우면 방금 누른 버튼이 사라지므로 한 박자 늦춘다 */
function deferRender(){ setTimeout(renderProducts, 0); }
function orderAdminProducts(products){
  var families = [/딸기/, /귤|홍매향|황금향|한라봉|천혜향|레드향/, /사과/, /수박/, /샤인머스켓|포도/, /키위/, /바나나/, /두부/, /콩나물|숙주/, /왕란|대란|특란/];
  var available = new Map(), soldOut = new Map();
  products.forEach(function(p){
    var group = families.findIndex(function(pattern){ return pattern.test(p.name); });
    var key = group === -1 ? p.id : group;
    var sections = isSold(p) ? soldOut : available;
    if (!sections.has(key)) sections.set(key, []);
    sections.get(key).push(p);
  });
  var ordered = [];
  [available, soldOut].forEach(function(sections){
    sections.forEach(function(group){ ordered.push.apply(ordered, group); });
  });
  return ordered;
}
function renderProducts(){
  var visible = PRODUCTS.filter(function(p){ return !p.endsOnSale || productAvailable(p); });
  var list = orderAdminProducts(visible.filter(prodMatches));
  $("#prodList").innerHTML = list.map(prodRowHtml).join("");
  var soldN = 0, lowN = 0;
  visible.forEach(function(p){
    if (isSold(p)) soldN++;
    else { var s = effStock(p); if (s !== null && s <= 5) lowN++; }
  });
  var base = '<b>손님 화면에 바로 반영</b>됩니다.';
  summaryHtml = (state.q ? list.length + '종 찾음 · ' : '')
    + (soldN ? '품절 ' + soldN + '종 · ' : '') + (lowN ? '임박 ' + lowN + '종 · ' : '')
    + base;
  if (!catSave.failed && !catSave.busy) $("#syncbar").innerHTML = summaryHtml;   /* 저장 실패·저장 중 안내는 지우지 않는다 */
}

/* ── 주문 보안 로그 (2026-12-01) ─────────────────────────────
   서버 보안 기록(order_security_log)을 읽어 보여 주고, 번호·IP 차단과 보안 설정을 바꾼다.
   읽기·쓰기 모두 DB 가 사장님 계정인지 다시 확인한다(RLS·함수). 직원·손님은 볼 수 없다.
   기록: 주문 시도(정상·실패·차단·재시도), 사장님·직원 주문 조작(취소·수정·삭제·입금 확인), 설정 변경. */
var sec = { rows: [], filter: "all", loaded: false, bound: false, settings: null, phones: [], ips: [] };
var SEC_FLAG_TEXT = {
  ip_many: "같은 IP 주문 많음",
  sum_mismatch: "상품 합계와 금액이 다름",
  total_over_sub: "결제금액이 상품 합계보다 큼",
  legacy: "예전 화면에서 주문"
};
var SEC_RESULT = {
  ok: ["정상 접수", "ok"], retry: ["재시도(이미 접수)", "retry"], fail: ["실패", "fail"],
  blocked: ["⛔ 차단", "blocked"], done: ["👤 조작", "admin"]
};
function secFlagText(f){
  f = String(f || "");
  var i = f.indexOf(":");
  if (i > -1){
    var p = byId(f.slice(i + 1)), nm = p ? p.name : f.slice(i + 1);
    if (f.indexOf("price_low") === 0) return "가격이 사장님 가격보다 많이 쌈 (" + nm + ")";
    if (f.indexOf("stock_short") === 0) return "남은 수량보다 많이 주문 (" + nm + ")";
  }
  return SEC_FLAG_TEXT[f] || f;
}
/* 주문 카드 '확인 필요' 표시 — 서버가 금액·재고·IP 이상을 붙인 주문 */
function secFlagHtml(o){
  var fl = (o && Array.isArray(o.secFlags)) ? o.secFlags.filter(function(f){ return f !== "legacy"; }) : [];
  if (!fl.length || isStaff()) return "";
  return '<div class="orow secflag"><span>⚠️ 확인 필요</span><b>' + fl.map(function(f){ return esc(secFlagText(f)); }).join(" · ") + '</b></div>';
}
/* 기기·브라우저 — 접속 기록의 user-agent 를 쉬운 말로 */
function secDevice(ua){
  ua = String(ua || "");
  if (!ua) return "—";
  var dev = /iPad/.test(ua) ? "iPad" : /iPhone/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android"
          : /Windows/.test(ua) ? "Windows PC" : /Macintosh|Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "기타 기기";
  var m = ua.match(/Android [\d.]+; ([^;)]+)[;)]/);
  if (m && dev === "Android" && !/^K$|wv/.test(m[1])) dev += " (" + m[1].trim() + ")";
  var br = /KAKAOTALK/i.test(ua) ? "카카오톡" : /NAVER\(inapp|NAVER/.test(ua) ? "네이버 앱" : /Whale/.test(ua) ? "웨일"
         : /SamsungBrowser/.test(ua) ? "삼성 인터넷" : /Edg\//.test(ua) ? "Edge" : /Firefox|FxiOS/.test(ua) ? "Firefox"
         : /CriOS|Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari"
         : /curl|python|wget|okhttp|axios|node/i.test(ua) ? "⚠️ 프로그램 (브라우저 아님)" : "기타 브라우저";
  return dev + " · " + br;
}
function secStamp(iso){
  var d = new Date(iso);
  if (isNaN(d)) return "—";
  function p(n){ return (n < 10 ? "0" : "") + n; }
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
}
function secDateVal(d){
  function p(n){ return (n < 10 ? "0" : "") + n; }
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}
function secMsg(t){ var el = $("#secMsg"); if (!el) return; el.textContent = t || ""; el.hidden = !t; }
function secDbMissing(e){
  return e && (e.status === 404 || e.status === 400);
}

function secLoad(){
  if (isStaff() || !sbOn()) return Promise.resolve();
  var from = $("#sqFrom").value, to = $("#sqTo").value;
  if (!from){ from = secDateVal(new Date()); $("#sqFrom").value = from; }
  if (!to){ to = from; $("#sqTo").value = to; }
  if (to < from){ var t = to; to = from; from = t; $("#sqFrom").value = from; $("#sqTo").value = to; }
  var start = new Date(from + "T00:00:00"), end = new Date(to + "T00:00:00");
  end.setDate(end.getDate() + 1);
  var qs = ["select=*", "order=at.desc", "limit=1000",
            "at=gte." + encodeURIComponent(start.toISOString()), "at=lt." + encodeURIComponent(end.toISOString())];
  var ph = phoneDigits($("#sqPhone").value), ip = String($("#sqIp").value || "").trim();
  if (ph) qs.push("phone=like." + encodeURIComponent("*" + ph + "*"));
  if (ip) qs.push("ip=eq." + encodeURIComponent(ip));
  secMsg("불러오는 중…");
  return sbCall("order_security_log?" + qs.join("&")).then(function(rows){
    sec.rows = rows || [];
    sec.loaded = true;
    secMsg(sec.rows.length >= 1000 ? "1,000건까지만 보여요. 날짜를 좁혀 찾아 주세요." : "");
    renderSecurity();
  }, function(e){
    secMsg(secDbMissing(e) ? "보안 기록 DB가 아직 준비되지 않았어요. (DB 반영 후 사용할 수 있어요)" : "보안 기록을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.");
  });
}
function secLoadBlocks(){
  if (isStaff() || !sbOn()) return Promise.resolve();
  return Promise.all([
    sbCall("sec_blocked_phones?select=*&order=created_at.desc"),
    sbCall("sec_blocked_ips?select=*&order=created_at.desc"),
    sbCall("sec_settings?select=*")
  ]).then(function(r){
    sec.phones = r[0] || []; sec.ips = r[1] || []; sec.settings = (r[2] || [])[0] || null;
    renderSecBlocks(); renderSecSettings();
  }, function(e){
    $("#secBlockBody").innerHTML = '<p class="secnote">' + (secDbMissing(e) ? "DB 반영 후 사용할 수 있어요." : "불러오지 못했어요.") + '</p>';
    $("#secSetBody").innerHTML = $("#secBlockBody").innerHTML;
  });
}

function secMatch(r, f){
  if (f === "all") return true;
  if (f === "admin") return r.kind !== "order";
  if (r.kind !== "order") return false;
  if (f === "suspect") return !!r.suspect;
  return r.result === f;
}
function renderSecurity(){
  var rows = sec.rows;
  var c = { ok: 0, blocked: 0, fail: 0, suspect: 0 };
  rows.forEach(function(r){
    if (r.kind !== "order") return;
    if (r.result === "ok") c.ok++;
    if (r.result === "blocked") c.blocked++;
    if (r.result === "fail") c.fail++;
    if (r.suspect) c.suspect++;
  });
  $("#secSums").innerHTML =
      '<div class="sum hot"><b>' + c.ok + '</b><span>정상 접수</span></div>'
    + '<div class="sum amber"><b>' + c.suspect + '</b><span>의심</span></div>'
    + '<div class="sum red"><b>' + c.blocked + '</b><span>차단</span></div>'
    + '<div class="sum"><b>' + c.fail + '</b><span>실패</span></div>';
  var n = $("#tabSecNum");
  if (n){ n.textContent = c.blocked + c.suspect; n.hidden = !(c.blocked + c.suspect); }
  $$("#secFilters button").forEach(function(b){ b.classList.toggle("on", b.getAttribute("data-sf") === sec.filter); });
  var list = rows.filter(function(r){ return secMatch(r, sec.filter); });
  if (!sec.loaded){ $("#secList").innerHTML = ""; return; }
  if (!list.length){ $("#secList").innerHTML = '<div class="empty"><b>기록이 없어요</b><span>날짜나 조건을 바꿔 찾아 보세요</span></div>'; return; }
  var blockedPh = {}, blockedIp = {};
  sec.phones.forEach(function(x){ blockedPh[x.phone] = 1; });
  sec.ips.forEach(function(x){ blockedIp[x.ip] = 1; });
  $("#secList").innerHTML = list.map(function(r){
    var res = r.kind === "order" ? (SEC_RESULT[r.result] || [r.result, ""]) : ["👤 " + (r.kind === "setting" ? "설정" : "관리자 조작"), "admin"];
    var flags = (r.flags || []).map(secFlagText);
    var h = '<article class="secrow r-' + esc(res[1]) + (r.suspect ? ' sus' : '') + '">'
      + '<div class="sr1"><b class="srres">' + esc(res[0]) + (r.suspect ? ' · ⚠️ 의심' : '') + '</b>'
      + '<span class="srt">' + esc(secStamp(r.at)) + '</span>'
      + (r.order_no ? '<span class="srno">' + esc(r.order_no) + '</span>' : '') + '</div>';
    if (r.kind === "order"){
      h += '<div class="sr2">' + esc(r.name || "이름 없음") + ' · ' + esc(r.phone || "—")
        + (r.amount !== null && r.amount !== undefined ? ' · <b>' + money(r.amount) + '원</b>' : '') + '</div>'
        + '<div class="sr3">IP ' + esc(r.ip || "알 수 없음") + ' · ' + esc(secDevice(r.ua)) + '</div>';
    } else {
      h += '<div class="sr2"><b>' + esc(r.action || "") + '</b>' + (r.name ? ' · ' + esc(r.name) : '')
        + (r.phone && r.kind === "setting" ? ' · ' + esc(r.phone) : '') + (r.ip && r.kind === "setting" ? ' · IP ' + esc(r.ip) : '') + '</div>'
        + '<div class="sr3">조작 계정 <b>' + esc(r.actor || "—") + '</b>' + (r.ip ? ' · IP ' + esc(r.ip) : '') + ' · ' + esc(secDevice(r.ua)) + '</div>';
    }
    if (r.reason && r.kind === "order") h += '<div class="srwhy">' + esc(r.reason) + '</div>';
    else if (r.reason && r.kind === "setting" && r.reason !== r.action) h += '<div class="srwhy">사유: ' + esc(r.reason) + '</div>';
    if (flags.length) h += '<div class="srflag">⚠️ ' + flags.map(esc).join(" · ") + '</div>';
    if (r.kind === "order" && (r.phone || r.ip)){
      h += '<div class="srbtn">'
        + (r.phone ? (blockedPh[r.phone] ? '<span class="srdone">번호 차단됨</span>'
                     : '<button type="button" data-secblock="phone" data-v="' + esc(r.phone) + '" data-label="' + esc(r.name || "") + '">🚫 번호 차단</button>') : '')
        + (r.ip ? (blockedIp[r.ip] ? '<span class="srdone">IP 차단됨</span>'
                  : '<button type="button" data-secblock="ip" data-v="' + esc(r.ip) + '">🚫 IP 차단</button>') : '')
        + '</div>';
    }
    return h + '</article>';
  }).join("");
}
function renderSecBlocks(){
  var rowsP = sec.phones.map(function(x){
    return '<div class="blkrow"><b>' + esc(x.phone) + (x.label ? ' · ' + esc(x.label) : '') + '</b>'
      + '<span>' + esc(x.reason || "사유 없음") + ' · ' + esc(secStamp(x.created_at)) + '</span>'
      + '<button type="button" data-secunblock="phone" data-v="' + esc(x.phone) + '">해제</button></div>';
  }).join("");
  var rowsI = sec.ips.map(function(x){
    return '<div class="blkrow"><b>IP ' + esc(x.ip) + '</b>'
      + '<span>' + esc(x.reason || "사유 없음") + ' · ' + esc(secStamp(x.created_at)) + '</span>'
      + '<button type="button" data-secunblock="ip" data-v="' + esc(x.ip) + '">해제</button></div>';
  }).join("");
  var oldN = blockedList(state.catalog).length;
  $("#secBlockBody").innerHTML =
      '<form class="secadd" id="secAddBlock">'
    + '<select id="sbType" aria-label="차단 종류"><option value="phone">전화번호</option><option value="ip">IP</option></select>'
    + '<input id="sbVal" placeholder="010-1234-5678 또는 IP" aria-label="차단할 번호 또는 IP">'
    + '<input id="sbWhy" placeholder="차단 사유 (예: 허위 주문)" aria-label="차단 사유">'
    + '<button type="submit">차단하기</button></form>'
    + (rowsP || rowsI ? rowsP + rowsI : '<p class="secnote">여기서 막은 번호·IP가 아직 없어요.</p>')
    + (oldN ? '<p class="secnote">주문 카드의 ‘이 손님 주문 막기’로 막은 손님 ' + oldN + '명은 주문 탭 아래 명단에 있고, 서버에서도 똑같이 막혀요.</p>' : '');
}
function renderSecSettings(){
  var s = sec.settings;
  if (!s){ $("#secSetBody").innerHTML = '<p class="secnote">설정을 불러오지 못했어요.</p>'; return; }
  function num(id, v, min, max, unit){
    return '<label class="secset"><span>' + unit[0] + '</span><input type="number" id="' + id + '" value="' + esc(v) + '" min="' + min + '" max="' + max + '" inputmode="numeric"><em>' + unit[1] + '</em></label>';
  }
  $("#secSetBody").innerHTML =
      '<label class="secset sw"><span>주문 보안 기능</span><input type="checkbox" id="ssOn"' + (s.enabled ? ' checked' : '') + '><em>' + (s.enabled ? '켜짐' : '꺼짐 — 차단·횟수 제한 없이 기록만') + '</em></label>'
    + num("ssGap", s.phone_gap_sec, 0, 3600, ["같은 번호 연속 주문 간격", "초"])
    + num("ssPMax", s.phone_max, 1, 100, ["같은 번호 최대 주문", "회"])
    + num("ssPWin", s.phone_window_min, 1, 1440, ["… 기준 시간", "분"])
    + num("ssIMax", s.ip_max, 1, 1000, ["같은 IP 최대 주문", "회"])
    + num("ssIWin", s.ip_window_min, 1, 1440, ["… 기준 시간", "분"])
    + '<label class="secset"><span>같은 IP 초과 시</span><select id="ssIMode">'
    +   '<option value="log"' + (s.ip_mode === "log" ? ' selected' : '') + '>기록·의심 표시만 (추천)</option>'
    +   '<option value="block"' + (s.ip_mode === "block" ? ' selected' : '') + '>차단</option>'
    +   '<option value="off"' + (s.ip_mode === "off" ? ' selected' : '') + '>보지 않음</option></select></label>'
    + num("ssDup", s.dup_window_min, 0, 1440, ["같은 내용 주문 중복 막기", "분 (0=끔)"])
    + '<label class="secset"><span>금액·가격·재고 이상</span><select id="ssPMode">'
    +   '<option value="flag"' + (s.price_mode === "flag" ? ' selected' : '') + '>의심 표시</option>'
    +   '<option value="off"' + (s.price_mode === "off" ? ' selected' : '') + '>보지 않음</option></select></label>'
    + num("ssKeep", s.log_retention_days, 7, 365, ["주문 시도 기록 보관", "일 (조작 기록은 1년)"])
    + '<button type="button" class="secsave" id="ssSave">설정 저장</button>'
    + '<p class="secnote">마지막 변경: ' + esc(secStamp(s.updated_at)) + (s.updated_by ? ' · ' + esc(s.updated_by) : '') + '</p>'
    + ntfyTopicHtml(s);
}

/* ── 새 주문 알림(ntfy) 비밀 주제 (2026-12-12) ──
   손님 화면 코드에 적힌 공개 주제(NTFY 기본 주제)는 누구나 볼 수 있어 가짜 알림을 보낼 수 있다.
   서버(sec_settings.notify_topic)에 비밀 주제를 넣으면 주문이 들어올 때 서버가 그 주제로 알림을 보내고,
   손님 화면은 공개 주제로 보내지 않는다. 주제 이름은 관리자만 보고, 보안 로그에도 남지 않는다.
   순서: ① 새 주제 만들기 → ② 휴대폰 ntfy 앱에서 구독 → ③ 시험 알림 확인 → ④ 이 주제로 바꾸기 */
var ntfyDraft = "";
function ntfyNewTopic(){
  var a = new Uint8Array(12), abc = "abcdefghijkmnpqrstuvwxyz23456789", t = "";
  crypto.getRandomValues(a);
  for (var i = 0; i < a.length; i++) t += abc.charAt(a[i] % abc.length);
  return "hoonie-dangu-" + t;
}
function ntfyTopicHtml(s){
  var cur = s && s.notify_topic ? String(s.notify_topic) : "";
  var h = '<div class="secset ntfybox"><span>📲 새 주문 알림 (ntfy)</span>'
    + '<p class="secnote">' + (cur
        ? '지금은 <b>서버가 비밀 주제로</b> 알림을 보내요: <code>' + esc(cur) + '</code>'
        : '지금은 손님 화면이 <b>공개 주제</b>로 알림을 보내요. 주제 이름이 코드에 보여서 누군가 가짜 알림을 보낼 수 있어요.') + '</p>';
  if (ntfyDraft){
    h += '<p class="secnote">새 주제: <code>' + esc(ntfyDraft) + '</code><br>휴대폰 ntfy 앱에서 + 를 눌러 이 주제를 구독한 뒤 시험 알림이 오는지 확인하고 바꿔 주세요.</p>'
      + '<div class="srbtn"><button type="button" id="ntfyCopy">주제 복사</button>'
      + '<button type="button" id="ntfyTest">시험 알림 보내기</button>'
      + '<button type="button" id="ntfyUse">이 주제로 바꾸기</button></div>';
  } else {
    h += '<div class="srbtn"><button type="button" id="ntfyMake">' + (cur ? '비밀 주제 새로 만들기' : '비밀 주제 만들기') + '</button>'
      + (cur ? '<button type="button" id="ntfyTestCur">지금 주제로 시험 알림</button><button type="button" id="ntfyOff">서버 알림 끄기</button>' : '')
      + '</div>';
  }
  return h + '</div>';
}
function ntfySendTest(topic){
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(topic || "")){ toast("주제 이름을 확인해 주세요"); return; }
  fetch("https://ntfy.sh/" + topic, {
    method: "POST",
    headers: { "Title": "Hoonie Dangu Test", "Tags": "bell" },
    body: "시험 알림이에요. 이게 보이면 새 주문 알림을 받을 수 있어요."
  }).then(function(r){ toast(r.ok ? "📲 시험 알림을 보냈어요 · 휴대폰을 확인해 주세요" : "시험 알림을 보내지 못했어요"); },
          function(){ toast("시험 알림을 보내지 못했어요 · 인터넷을 확인해 주세요"); });
}
function ntfySaveTopic(topic){
  sbRpc("sec_admin_set_settings", { p: { notify_topic: topic || "" } }).then(function(r){
    sec.settings = Array.isArray(r) ? r[0] : r;
    ntfyDraft = "";
    renderSecSettings();
    toast(topic ? "✅ 이제 서버가 새 주제로 알림을 보내요" : "서버 알림을 껐어요 · 손님 화면이 공개 주제로 보내요");
  }, function(){ warnSaveFail("알림 주제를 저장하지 못했어요."); });
}
function ntfyClick(e){
  var cur = sec.settings && sec.settings.notify_topic ? String(sec.settings.notify_topic) : "";
  if (e.target.closest("#ntfyMake")){ ntfyDraft = ntfyNewTopic(); renderSecSettings(); return true; }
  if (e.target.closest("#ntfyCopy")){ b2bCopy(ntfyDraft).then(function(ok){ toast(ok ? "주제를 복사했어요" : "복사가 안 됐어요 · 직접 적어 주세요"); }); return true; }
  if (e.target.closest("#ntfyTest")){ ntfySendTest(ntfyDraft); return true; }
  if (e.target.closest("#ntfyTestCur")){ ntfySendTest(cur); return true; }
  if (e.target.closest("#ntfyUse")){
    if (window.confirm("새 주문 알림을 이 주제로 바꿀까요?\n휴대폰 ntfy 앱에서 이 주제를 구독했고 시험 알림이 왔는지 먼저 확인해 주세요.")) ntfySaveTopic(ntfyDraft);
    return true;
  }
  if (e.target.closest("#ntfyOff")){
    if (window.confirm("서버 알림을 끌까요?\n손님 화면이 예전 공개 주제로 알림을 보내게 돼요.")) ntfySaveTopic("");
    return true;
  }
  return false;
}
function secSaveSettings(){
  function n(id){ return Number($("#" + id).value); }
  var p = { enabled: $("#ssOn").checked, phone_gap_sec: n("ssGap"), phone_max: n("ssPMax"), phone_window_min: n("ssPWin"),
            ip_max: n("ssIMax"), ip_window_min: n("ssIWin"), ip_mode: $("#ssIMode").value,
            dup_window_min: n("ssDup"), price_mode: $("#ssPMode").value, log_retention_days: n("ssKeep") };
  for (var k in p) if (typeof p[k] === "number" && !isFinite(p[k])){ toast("숫자를 확인해 주세요"); return; }
  if (!p.enabled && !window.confirm("주문 보안 기능을 끌까요?\n차단 번호·횟수 제한 없이 모든 주문이 접수되고 기록만 남아요.")) return;
  sbRpc("sec_admin_set_settings", { p: p }).then(function(r){
    sec.settings = Array.isArray(r) ? r[0] : r;
    renderSecSettings();
    toast("✅ 보안 설정을 저장했어요");
  }, function(){ warnSaveFail("보안 설정을 저장하지 못했어요. 숫자 범위를 확인해 주세요."); });
}
function secBlock(type, v, label){
  var what = type === "phone" ? "번호 " + v : "IP " + v;
  var why = window.prompt(what + " 을(를) 차단할까요?\n차단 사유를 적어 주세요 (예: 허위 주문, 장난 주문)", "");
  if (why === null) return;
  sbRpc("sec_admin_block", { p_type: type, p_value: v, p_reason: why.trim() || null, p_label: label || null }).then(function(){
    toast("⛔ " + what + " 차단했어요");
    return secLoadBlocks().then(renderSecurity);
  }, function(){ warnSaveFail(what + " 차단을 저장하지 못했어요."); });
}
function secUnblock(type, v){
  var what = type === "phone" ? "번호 " + v : "IP " + v;
  if (!window.confirm(what + " 차단을 풀까요?")) return;
  sbRpc("sec_admin_unblock", { p_type: type, p_value: v }).then(function(){
    toast(what + " 차단을 풀었어요");
    return secLoadBlocks().then(renderSecurity);
  }, function(){ warnSaveFail(what + " 차단 해제를 저장하지 못했어요."); });
}
function secBind(){
  if (sec.bound) return;
  sec.bound = true;
  $("#secQuery").addEventListener("submit", function(e){ e.preventDefault(); secLoad(); });
  $("#secFilters").addEventListener("click", function(e){
    var b = e.target.closest("[data-sf]");
    if (!b) return;
    sec.filter = b.getAttribute("data-sf");
    renderSecurity();
  });
  $("#tabSecurity").addEventListener("click", function(e){
    var b = e.target.closest("[data-secblock]");
    if (b){ secBlock(b.getAttribute("data-secblock"), b.getAttribute("data-v"), b.getAttribute("data-label")); return; }
    var u = e.target.closest("[data-secunblock]");
    if (u){ secUnblock(u.getAttribute("data-secunblock"), u.getAttribute("data-v")); return; }
    if (ntfyClick(e)) return;
    if (e.target.closest("#ssSave")) secSaveSettings();
  });
  $("#tabSecurity").addEventListener("submit", function(e){
    if (e.target.id !== "secAddBlock") return;
    e.preventDefault();
    var type = $("#sbType").value, v = String($("#sbVal").value || "").trim(), why = String($("#sbWhy").value || "").trim();
    if (type === "phone") v = phoneDigits(v);
    if (type === "phone" ? v.length < 9 : !/^[0-9a-fA-F:.]{3,64}$/.test(v)){ toast(type === "phone" ? "전화번호를 확인해 주세요" : "IP를 확인해 주세요"); return; }
    sbRpc("sec_admin_block", { p_type: type, p_value: v, p_reason: why || null, p_label: null }).then(function(){
      toast("⛔ 차단했어요");
      return secLoadBlocks().then(renderSecurity);
    }, function(){ warnSaveFail("차단을 저장하지 못했어요."); });
  });
}
function openSecurity(){
  secBind();
  renderSecurity();
  secLoadBlocks().then(secLoad);
}

/* ── 푸시 알림 관리 (2026-12-01) ─────────────────────────────
   사장님 계정만. 손님 구독 원문은 볼 수 없고(DB 가 막음) 개수·기기 통계만 본다.
   발송: DB 함수 push_create_send 로 발송을 만들고 → Edge Function push-send 가 실제로 보낸다.
   광고 표기 '(광고)', 야간(21~08시) 제한, 30분 내 같은 알림 중복 방지는 DB 가 다시 확인한다.
   기존 사장님용 새 주문 ntfy 알림과는 별개다 (그대로 유지). */
var PUSH_FN_URL = SB_URL + "/functions/v1/push-send";
var pushAdm = { stats: null, sends: [], bound: false, busy: false };
var PUSH_STATUS = { queued: ["보내는 중", "q"], scheduled: ["예약됨", "s"], sending: ["보내는 중", "q"], done: ["완료", "d"], canceled: ["취소됨", "c"], failed: ["실패", "f"] };

function pushBar(t, bad){ var el = $("#pushMsgBar"); if (!el) return; el.textContent = t || ""; el.hidden = !t; el.classList.toggle("bad", !!bad); }
function pushLink(){ var v = $("#pfLink").value; return v === "custom" ? (String($("#pfCustom").value || "").trim() || "/") : v; }
function pushTitlePreview(){
  var t = String($("#pfTitle").value || "").trim().replace(/^\(광고\)\s*/, "");
  return ($("#pfKind").value === "ad" ? "(광고) " : "") + (t || "제목");
}
function pushRenderPreview(){
  $("#pvTitle").textContent = pushTitlePreview();
  $("#pvBody").textContent = String($("#pfBody").value || "").trim() || "내용";
  $("#pfCount").textContent = String($("#pfBody").value || "").length + " / 300";
  $("#pfCustomWrap").hidden = $("#pfLink").value !== "custom";
  $("#pfKindHelp").textContent = $("#pfKind").value === "ad"
    ? "제목 앞에 (광고)가 붙고, 밤 9시~아침 8시에는 보낼 수 없어요."
    : "할인·행사 내용이 들어가면 광고예요. 휴무·영업시간처럼 순수한 안내만 이 종류로 보내 주세요.";
}
function pushStamp(iso){ return iso ? secStamp(iso).slice(0, 16) : "—"; }

function pushLoad(){
  if (isStaff() || !sbOn()) return Promise.resolve();
  return Promise.all([
    sbRpc("push_stats", {}),
    sbCall("push_sends?select=*&order=id.desc&limit=30")
  ]).then(function(r){
    pushAdm.stats = r[0] || {}; pushAdm.sends = r[1] || [];
    pushBar("");
    renderPush();
  }, function(e){
    pushBar(e && (e.status === 404 || e.status === 400) ? "푸시 알림 DB가 아직 준비되지 않았어요. (DB 반영 후 사용할 수 있어요)" : "푸시 정보를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.", true);
  });
}
function renderPush(){
  var s = pushAdm.stats || {};
  $("#pushSums").innerHTML =
      '<div class="sum hot"><b>' + money(s.total || 0) + '</b><span>전체 구독자</span></div>'
    + '<div class="sum"><b>' + money(s.ios || 0) + '</b><span>아이폰</span></div>'
    + '<div class="sum"><b>' + money(s.android || 0) + '</b><span>안드로이드</span></div>'
    + '<div class="sum"><b>' + money((s.desktop || 0) + (s.other || 0)) + '</b><span>PC·기타</span></div>';
  var notes = [];
  if (s.night_now) notes.push("🌙 지금은 밤 9시~아침 8시라 광고 알림을 보낼 수 없어요 (예약은 아침 8시 이후로).");
  if (s.opt_out_30d) notes.push("최근 30일 해지 " + s.opt_out_30d + "명");
  if (s.reconfirm_due) notes.push("동의 2년이 다 된 구독자 " + s.reconfirm_due + "명 — 재동의 확인이 필요해요");
  $("#pushTestInfo").textContent = (s.test ? "테스트 기기 " + s.test + "대 등록됨. " : "")
    + "이 폰을 테스트 기기로 등록하면 ‘내 폰으로 테스트’ 알림을 받아요. 아이폰은 사장님 화면도 홈 화면에 추가한 뒤 열어야 해요.";
  var hist = pushAdm.sends.map(function(d){
    var st = PUSH_STATUS[d.status] || [d.status, ""];
    var rate = d.success ? Math.round((d.clicks || 0) * 100 / d.success) : 0;
    return '<article class="phrow p-' + esc(st[1]) + '">'
      + '<div class="ph1"><b class="phst">' + esc(st[0]) + '</b>'
      + (d.target === "test" ? '<span class="phtag">테스트</span>' : '') + (d.kind === "info" ? '<span class="phtag">안내</span>' : '')
      + '<span class="pht">' + esc(d.status === "scheduled" ? "예약 " + pushStamp(d.scheduled_at) : pushStamp(d.started_at || d.created_at)) + '</span></div>'
      + '<div class="ph2"><b>' + esc(d.title) + '</b><span>' + esc(d.body) + '</span></div>'
      + '<div class="ph3">' + (d.status === "done" || d.status === "failed"
          ? '보냄 <b>' + money(d.total) + '</b> · 성공 <b>' + money(d.success) + '</b> · 실패 <b>' + money(d.fail) + '</b> · 클릭 <b>' + money(d.clicks) + '</b>' + (d.success ? ' (' + rate + '%)' : '')
          : '열 화면 ' + esc(d.url)) + (d.error ? ' · <em>' + esc(d.error) + '</em>' : '') + ' · ' + esc(d.created_by || "") + '</div>'
      + ((d.status === "scheduled" || d.status === "queued") ? '<div class="ph4">'
          + (d.status === "queued" ? '<button type="button" data-pushgo="' + d.id + '">지금 보내기</button>' : '')
          + '<button type="button" class="cx" data-pushcancel="' + d.id + '">' + (d.status === "scheduled" ? "예약 취소" : "취소") + '</button></div>' : '')
      + '</article>';
  }).join("");
  $("#pushHistory").innerHTML = (notes.length ? '<p class="secnote">' + notes.map(esc).join("<br>") + '</p>' : '')
    + (hist || '<div class="empty"><b>보낸 알림이 없어요</b><span>위에서 알림을 써서 보내 보세요</span></div>');
}

/* 실제 발송 — Edge Function 이 사장님 로그인 토큰으로 다시 확인한 뒤 보낸다 */
function pushFire(id){
  return fetch(PUSH_FN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "apikey": SB_KEY, "Authorization": "Bearer " + (sbToken || "") },
    body: JSON.stringify({ send_id: id })
  }).then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){ j.httpStatus = r.status; return j; }); });
}
function pushConfirm(opts){
  var box = $("#pushConfirm");
  var s = pushAdm.stats || {};
  var who = opts.target === "test" ? "내 테스트 기기 " + (s.test || 0) + "대" : "구독자 " + money(s.total || 0) + "명";
  box.innerHTML = '<div class="cxcard" role="dialog" aria-modal="true" aria-labelledby="pcTitle">'
    + '<div class="cxhead" id="pcTitle">' + (opts.when ? "⏰ 이대로 예약할까요?" : opts.target === "test" ? "📱 테스트로 보낼까요?" : "📣 정말 보낼까요?") + '</div>'
    + '<div class="pcsum"><div><span>받는 사람</span><b>' + esc(who) + '</b></div>'
    + '<div><span>보내는 시간</span><b>' + esc(opts.when ? opts.whenText : "지금 바로") + '</b></div>'
    + '<div><span>누르면 열 화면</span><b>' + esc(opts.url) + '</b></div></div>'
    + '<div class="ppreview"><img src="assets/icons/icon-192.png?v=20261202-icon1" alt=""><div><b>' + esc(opts.titleView) + '</b><span>' + esc(opts.body) + '</span><em>huns-fruit.github.io</em></div></div>'
    + (opts.target === "all" && !opts.when ? '<p class="cxp">보낸 알림은 <b>되돌릴 수 없어요.</b> 내용을 한 번 더 확인해 주세요.</p>' : '')
    + '<div class="pcbtns"><button type="button" class="cxno" id="pcNo">그만두기</button><button type="button" class="go" id="pcYes">' + (opts.when ? "예약하기" : "보내기") + '</button></div></div>';
  box.hidden = false;
  return new Promise(function(res){
    function done(v){ box.hidden = true; box.innerHTML = ""; res(v); }
    box.onclick = function(e){ if (e.target === box || e.target.closest("#pcNo")) done(false); else if (e.target.closest("#pcYes")) done(true); };
    try { $("#pcYes").focus(); } catch(e){}
  });
}
function pushSend(target, scheduled){
  if (pushAdm.busy) return;
  var title = String($("#pfTitle").value || "").trim(), body = String($("#pfBody").value || "").trim();
  if (!title || !body){ toast("제목과 내용을 써 주세요"); return; }
  var kind = $("#pfKind").value, url = pushLink(), when = null, whenText = "";
  if (!/^\/(?!\/)/.test(url)){ toast("열 화면 주소는 / 로 시작하는 소매몰 안 주소만 돼요"); return; }
  if (scheduled){
    var v = $("#pfWhen").value;
    if (!v){ toast("예약 시간을 골라 주세요"); $("#pfWhen").focus(); return; }
    var d = new Date(v);
    if (isNaN(d) || d.getTime() < Date.now() + 60000){ toast("예약 시간은 지금보다 1분 이상 뒤로 골라 주세요"); return; }
    when = d.toISOString(); whenText = secStamp(when).slice(0, 16);
  }
  var opts = { target: target, when: when, whenText: whenText, url: url, titleView: (kind === "ad" ? "(광고) " : "") + title.replace(/^\(광고\)\s*/, ""), body: body };
  pushConfirm(opts).then(function(yes){
    if (!yes) return;
    pushAdm.busy = true;
    var create = function(force){
      return sbRpc("push_create_send", { p_title: title, p_body: body, p_url: url, p_kind: kind, p_target: target,
                                         p_scheduled_at: when, p_force: !!force });
    };
    create(false).then(function(r){
      if (r && !r.ok && r.code === "duplicate"){
        if (!window.confirm((r.msg || "30분 안에 같은 알림을 이미 보냈어요") + "\n그래도 한 번 더 보낼까요?")) return null;
        return create(true);
      }
      return r;
    }).then(function(r){
      if (!r) return;
      if (!r.ok){ warnSaveFail(r.msg || "알림을 만들지 못했어요"); return; }
      if (when){ toast("⏰ 예약했어요 · " + whenText); return; }
      toast(target === "test" ? "📱 테스트 알림을 보내는 중…" : "📣 보내는 중…");
      return pushFire(r.id).then(function(j){
        if (j && j.ok) toast("✅ 보냈어요 · " + (j.targets || 0) + "대");
        else warnSaveFail("발송이 끝나지 않았어요 (" + ((j && (j.code || j.error)) || j.httpStatus) + "). 발송 내역에서 ‘지금 보내기’로 다시 시도해 주세요.");
      }, function(){ warnSaveFail("발송 서버에 연결하지 못했어요. 발송 내역에서 ‘지금 보내기’로 다시 시도해 주세요."); });
    }).catch(function(){ warnSaveFail("알림을 만들지 못했어요. 인터넷 연결을 확인해 주세요."); })
      .then(function(){ pushAdm.busy = false; return pushLoad(); });
  });
}
function pushRegisterTest(){
  if (!("serviceWorker" in navigator) || !("PushManager" in window)){
    warnSaveFail("이 브라우저는 알림을 받을 수 없어요. 아이폰은 사장님 화면을 홈 화면에 추가해서 열어 주세요."); return;
  }
  var perm = Notification.requestPermission();
  Promise.all([perm && perm.then ? perm : Promise.resolve(perm),
               navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(function(){ return navigator.serviceWorker.ready; }),
               sbRpc("push_public_key", {})]).then(function(r){
    if (r[0] !== "granted") throw new Error("알림을 허용해 주세요");
    if (!r[2]) throw new Error("알림 공개키가 아직 설정되지 않았어요");
    var key = String(r[2]), pad = "=".repeat((4 - key.length % 4) % 4), raw = atob((key + pad).replace(/-/g, "+").replace(/_/g, "/"));
    var bytes = new Uint8Array(raw.length); for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return r[1].pushManager.getSubscription().then(function(old){
      return old || r[1].pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
    });
  }).then(function(sub){
    var j = sub.toJSON(), pf = /iPhone|iPad/.test(navigator.userAgent) ? "ios" : /Android/.test(navigator.userAgent) ? "android" : "desktop";
    return sbRpc("push_subscribe", { p: { endpoint: j.endpoint, keys: j.keys, platform: pf, consent: true } })
      .then(function(){ return sbRpc("push_register_test_device", { p_endpoint: j.endpoint }); });
  }).then(function(r){
    if (r && r.ok){ toast("📱 이 기기를 테스트 기기로 등록했어요"); pushLoad(); }
    else warnSaveFail("등록하지 못했어요");
  }).catch(function(e){ warnSaveFail((e && e.message) || "등록하지 못했어요"); });
}
function pushBind(){
  if (pushAdm.bound) return;
  pushAdm.bound = true;
  ["pfTitle", "pfBody", "pfKind", "pfLink", "pfCustom"].forEach(function(id){
    $("#" + id).addEventListener("input", pushRenderPreview);
    $("#" + id).addEventListener("change", pushRenderPreview);
  });
  $("#pfTest").addEventListener("click", function(){ pushSend("test", false); });
  $("#pfAll").addEventListener("click", function(){ pushSend("all", false); });
  $("#pfSchedule").addEventListener("click", function(){ pushSend("all", true); });
  $("#pushRefresh").addEventListener("click", pushLoad);
  $("#pushRegTest").addEventListener("click", pushRegisterTest);
  $("#pushHistory").addEventListener("click", function(e){
    var c = e.target.closest("[data-pushcancel]");
    if (c){
      if (!window.confirm("이 알림을 취소할까요?")) return;
      sbRpc("push_cancel_send", { p_id: Number(c.getAttribute("data-pushcancel")) }).then(pushLoad, function(){ warnSaveFail("취소하지 못했어요"); });
      return;
    }
    var g = e.target.closest("[data-pushgo]");
    if (g){
      g.disabled = true;
      pushFire(Number(g.getAttribute("data-pushgo"))).then(function(j){
        toast(j && j.ok ? "✅ 보냈어요 · " + (j.targets || 0) + "대" : "보내지 못했어요 (" + ((j && j.code) || "") + ")");
      }, function(){ toast("발송 서버에 연결하지 못했어요"); }).then(pushLoad);
    }
  });
}
function openPush(){
  pushBind();
  pushRenderPreview();
  renderPush();
  pushLoad();
}
