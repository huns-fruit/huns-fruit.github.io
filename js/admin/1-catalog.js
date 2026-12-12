/* admin/1-catalog.js — 상품 정보 저장, 입금 확인, 사진 접수 동기화
   admin 화면 코드를 나눈 1/6번째 파일. 모두 전역 함수이고, HTML 에서 1→6 순서로 불러온다. */
/* admin.js — 사장님 화면. 공용 코드는 core.js·catalog.js 에 있습니다. */

/* 공용 모듈 연결 — 손님 화면과 같은 규칙, 사장님 화면 문구만 짧게 */
var pollWorker = null;
function statusLabel(o){ return coreStatusLabel(o, true); }
function gradeChipHtml(p){ return coreGradeChip(adminGrade(p)); }

/* ── 상품 정보 ── */
/* ── 상품 정보(가격·품절·수량·등급·코멘트) 저장 ──
   예전에는 이 기기에 있던 상품 문서 '전체'를 그대로 올렸다. 그러면 마지막으로 받아 온 뒤(최대 5초)
   손님 주문으로 줄어든 남은 수량을 예전 숫자로 되돌려 덮을 수 있었고(초과 판매),
   올리기가 실패해도 화면엔 '✅ 반영됐어요'가 떠서 사장님이 알 수 없었다.
   이제는 ① 이 기기 화면에 바로 반영하고 ② 올리기 직전에 공용 DB 최신본을 받아 '고친 항목만' 얹어 올린다.
   ③ 실패하면 3번까지 다시 보내고, 그래도 안 되면 빨간 안내를 띄운 채 5초마다 자동으로 다시 시도한다. */
var catSave = { pending: [], busy: false, failed: false };
var CAT_RETRY_WAIT = [0, 1500, 4000];
function applyItemPatch(items, pid, patch){
  var it = items[pid] ? JSON.parse(JSON.stringify(items[pid])) : {};
  if (typeof patch === "function") patch(it);
  else for (var k in patch){
    if (patch[k] === undefined) delete it[k];
    else it[k] = patch[k];
  }
  if (!Object.keys(it).length) delete items[pid];
  else items[pid] = it;
}
function saveLocalCatalog(doc){
  try { localStorage.setItem(CATALOG_KEY, JSON.stringify(doc)); } catch(e){}
  state.catalog = doc.items || {};
}
function setSaveState(kind){
  var el = $("#syncbar");
  catSave.failed = kind === "fail";
  if (!el) return;
  clearTimeout(syncTimer);
  el.classList.toggle("fail", kind === "fail");
  if (kind === "saving"){ el.classList.remove("flash"); el.innerHTML = '⏳ <b>저장 중…</b>'; return; }
  if (kind === "fail"){
    el.classList.remove("flash");
    el.innerHTML = '⚠️ <b>아직 손님 화면에 반영 안 됐어요</b> · 인터넷 연결을 확인해 주세요 (자동으로 다시 보내는 중)';
    return;
  }
  flashSync();
}
/* 고친 내용을 줄에 세워 차례로 올린다 (동시에 두 번 올려 서로 덮지 않게) */
function queueCatalogSave(mutate){
  catSave.pending.push(mutate);
  if (!sbOn()){ flashSync(); return; }
  setSaveState("saving");
  runCatalogSave();
}
function runCatalogSave(){
  if (catSave.busy || !catSave.pending.length) return;
  catSave.busy = true;
  var batch = catSave.pending.slice();
  function attempt(i){
    return new Promise(function(r){ setTimeout(r, CAT_RETRY_WAIT[i]); }).then(function(){
      return corePullCatalogValue();
    }).then(function(v){
      /* 공용 DB 문서를 못 읽었으면(비어 있음) 이 기기 문서를 바탕으로 쓴다 — 빈 문서에 한 칸만 올려 전체를 지우지 않게 */
      var base = v ? v : readCatalog();
      var doc = { items: JSON.parse(JSON.stringify(base.items || {})), updatedAt: 0 };
      batch.forEach(function(fn){ fn(doc); });
      doc.updatedAt = Math.max(Date.now(), Number(base.updatedAt || 0) + 1, Number(readCatalog().updatedAt || 0));
      var row = { value: doc, updated_at: isoAt() };
      if (!v){
        row.key = SB_CATALOG;
        return sbCall("app_state", {
          method: "POST",
          headers: { "Prefer": "return=minimal" },
          body: JSON.stringify([row])
        }).then(function(){ return doc; });
      }
      var revision = v.updatedAt == null ? "is.null" : "eq." + encodeURIComponent(String(v.updatedAt));
      var path = "app_state?key=eq." + encodeURIComponent(SB_CATALOG)
        + "&value->>updatedAt=" + revision + "&select=key";
      return sbCall(path, {
        method: "PATCH",
        headers: { "Prefer": "return=representation" },
        body: JSON.stringify(row)
      }).then(function(rows){
        if (!Array.isArray(rows) || rows.length !== 1) throw new Error("Catalog changed before save");
        return doc;
      });
    }).catch(function(e){
      if (i + 1 < CAT_RETRY_WAIT.length) return attempt(i + 1);
      throw e;
    });
  }
  attempt(0).then(function(doc){
    catSave.pending.splice(0, batch.length);
    catSave.busy = false;
    /* 그사이 또 고친 게 있으면 그 내용도 얹어 둔다 */
    var local = { items: JSON.parse(JSON.stringify(doc.items)), updatedAt: doc.updatedAt };
    catSave.pending.forEach(function(fn){ fn(local); });
    saveLocalCatalog(local);
    if (catSave.pending.length) runCatalogSave();
    else setSaveState("ok");
  }, function(){
    catSave.busy = false;
    if (!catSave.failed) toast("⚠️ 저장이 안 됐어요 · 인터넷을 확인해 주세요 (자동으로 다시 보내요)");
    setSaveState("fail");
  });
}
function pullCatalog(){
  if (!sbOn()) return Promise.resolve();
  /* 아직 못 올린 수정이 있으면 받아 오지 않고 먼저 다시 올린다 (화면의 고친 값이 되돌아가지 않게) */
  if (catSave.pending.length){ runCatalogSave(); return Promise.resolve(); }
  return corePullCatalogValue().then(function(v){
    if (catSave.pending.length) return;
    if (!v) return;
    var local = readCatalog();
    if (Number(v.updatedAt || 0) <= Number(local.updatedAt || 0)) return;
    v.updatedAt = Number(v.updatedAt || Date.now());
    try { localStorage.setItem(CATALOG_KEY, JSON.stringify(v)); } catch(e){}
    state.catalog = v.items || {};
    renderOrders();
    if (state.tab === "products") renderProducts();
  }).catch(function(){});
}


var ORDERS_PULL_LIMIT = 100;
/* 두 시간이 넘었는데도 공용 DB에 올라간 적 없는 주문 — 목록에서는 빼되 보관해 두고 되돌릴 수 있게 한다 */
var ORPHAN_MIN_AGE = 2 * 60 * 60 * 1000;
var ORPHAN_KEY = "hoonie_retail_orders_orphans_v1";
function readOrphans(){
  try { var d = JSON.parse(localStorage.getItem(ORPHAN_KEY) || "[]"); return Array.isArray(d) ? d : []; }
  catch(e){ return []; }
}
function saveOrphans(list){
  var cur = readOrphans(), byNo = {};
  cur.forEach(function(o){ if (o && o.no) byNo[o.no] = o; });
  (list || []).forEach(function(o){ if (o && o.no) byNo[o.no] = o; });
  var out = Object.keys(byNo).map(function(k){ return byNo[k]; });
  out.sort(function(a, b){ return (b.at || 0) - (a.at || 0); });
  try { localStorage.setItem(ORPHAN_KEY, JSON.stringify(out.slice(0, 20))); } catch(e){}
}
function renderOrphanBar(){
  var box = $("#orphanBar");
  if (!box) return;
  var list = readOrphans();
  if (!list.length){ box.hidden = true; box.innerHTML = ""; return; }
  box.innerHTML = '<span>🗂 <b>공용 DB에 없는 주문 ' + list.length + '건</b>을 목록에서 뺐어요'
    + '<i>결제 실패·지운 주문이면 그대로 두시고, 손님 주문이면 되돌려 주세요.</i></span>'
    + '<div class="obtns"><button type="button" id="orphanRestore">되돌리기</button>'
    + '<button type="button" id="orphanDrop" class="drop" aria-label="안내 닫기">✕</button></div>';
  box.hidden = false;
}
function dropOrphans(){
  try { localStorage.removeItem(ORPHAN_KEY); } catch(e){}
  renderOrphanBar();
  toast("안내를 닫았어요");
}
function restoreOrphans(){
  if (isStaff()) return;
  var list = readOrphans();
  if (!list.length) return;
  var cur = readOrders();
  var byNo = {};
  cur.forEach(function(o){ if (o && o.no) byNo[o.no] = o; });
  list.forEach(function(o){
    o.keepLocal = true;                  /* 다음 조회에서 또 빠지지 않게 */
    if (!byNo[o.no]) byNo[o.no] = o;
  });
  var all = Object.keys(byNo).map(function(k){ return byNo[k]; });
  all.sort(function(a, b){ return (b.at || 0) - (a.at || 0); });
  writeOrders(all);
  try { localStorage.removeItem(ORPHAN_KEY); } catch(e){}
  renderOrders();
  renderOrphanBar();
  toast("주문 " + list.length + "건을 목록으로 되돌렸어요");
}
var ordersSig = null, ordersFullAt = 0, ORDERS_FULL_EVERY = 60 * 1000, ordersPulling = 0;
function pullOrders(){
  /* 앞 조회가 아직 안 끝났으면 겹쳐 보내지 않는다 — 단, 20초 넘게 응답이 없으면 막힌 것으로 보고 새로 보낸다 */
  if (!sbOn() || (ordersPulling && Date.now() - ordersPulling < 20000)) return Promise.resolve();
  var mine = ordersPulling = Date.now();
  var force = Date.now() - ordersFullAt > ORDERS_FULL_EVERY;
  return sbCall("retail_orders?select=id,status,updated_at&order=created_at.desc&limit=" + ORDERS_PULL_LIMIT)
    .then(function(rows){ return JSON.stringify(rows || []); }, function(){ return null; })
    .then(function(sig){
      if (!force && sig !== null && sig === ordersSig) return;      /* 바뀐 주문 없음 */
      return pullOrdersFull().then(function(ok){
        if (ok){ ordersSig = sig; ordersFullAt = Date.now(); }
      });
    })
    .then(function(){ if (ordersPulling === mine) ordersPulling = 0; }, function(){ if (ordersPulling === mine) ordersPulling = 0; });
}
function pullOrdersFull(){
  return sbCall("retail_orders?select=id,status,data&order=created_at.desc&limit=" + ORDERS_PULL_LIMIT).then(function(rows){
    rows = rows || [];
    var local = readOrders();
    var byNo = {};
    local.forEach(function(o){ byNo[o.no] = o; });
    var changed = false, dbIds = [];
    rows.forEach(function(r){
      var d = r.data || {};
      var no = d.no || r.id;
      dbIds.push(no);
      var cur = byNo[no];
      if (!cur){
        d.no = no; d.status = normStatus(r.status || d.status, d.mode);
        d.paid = (d.paid === true);        /* 예전 주문엔 paid 가 없다 — 없으면 미입금으로 읽는다 */
        if (!d.paid){ d.paidAt = null; d.paidBy = null; }
        byNo[no] = d; changed = true;
      } else {
        var nx = r.status ? normStatus(r.status, cur.mode) : "";
        if (nx && nx !== oStatus(cur) && !statusInFlight[no]){
          cur.status = nx; cur.statusAt = cur.statusAt || Date.now();
          /* 사장님이 취소한 경우 사유도 같이 받아 온다 */
          if (d.cancelReason) cur.cancelReason = d.cancelReason;
          if (d.cancelAt) cur.cancelAt = d.cancelAt;
          if (d.prevStatus) cur.prevStatus = d.prevStatus;
          changed = true;
        }
        /* 입금 확인 상태도 공용 DB 를 따른다 — 자동 대조나 다른 기기에서 누른 것까지 이 기기에 따라온다 */
        if (!paidInFlight[no]){
          var pNow = (d.paid === true);
          if (pNow !== isPaid(cur)
              || (pNow && (String(d.paidAt || "") !== String(cur.paidAt || "") || String(d.paidBy || "") !== String(cur.paidBy || "")))){
            cur.paid = pNow;
            cur.paidAt = pNow ? (d.paidAt || cur.paidAt || null) : null;
            cur.paidBy = pNow ? (d.paidBy || cur.paidBy || null) : null;
            changed = true;
          }
        }
      }
    });
    /* 공용 DB에서 지운 주문(결제 실패·중복)은 이 기기 목록에서도 뺀다.
       DB에 올린 적이 없는 오래된 주문도 목록에서는 빼되, 지워 버리지 않고 보관해 두고
       카드 아래 안내에서 '되돌리기'를 누를 수 있게 한다(손님 주문이 통신 오류로 안 올라간 경우).
       100건을 다 받아 왔을 땐 오래된 주문을 지운 것으로 오해할 수 있어 건드리지 않는다. */
    var complete = rows.length < ORDERS_PULL_LIMIT;
    var split = splitDeletedOrders(Object.keys(byNo).map(function(k){ return byNo[k]; }), dbIds,
                                   complete ? null : [], {reconcile: complete, minAge: ORPHAN_MIN_AGE});
    var gone = split.dead.concat(split.orphans.map(function(o){ return o.no; }));
    if (split.orphans.length) saveOrphans(split.orphans);
    if (gone.length){
      gone.forEach(function(no){ delete byNo[no]; delete alarm.pending[no]; });
      changed = true;
    }
    if (!changed) return true;
    var list = Object.keys(byNo).map(function(k){ return byNo[k]; });
    list.sort(function(a, b){ return (b.at || 0) - (a.at || 0); });
    writeOrders(list);
    renderOrders();
    checkNewOrders(list);
    renderOrphanBar();
    return true;
  }).catch(function(){ return false; });
}
/* 상태를 공용 DB로 보내는 중인 주문 — 그동안 5초 조회가 화면을 예전 상태로 잠깐 되돌리지 않게 한다 */
var statusInFlight = {};
/* 입금 확인을 올리는 중인 주문 — 같은 이유로 5초 조회가 입금 표시를 되돌리지 않게 한다 */
var paidInFlight = {};
function pushOrderStatus(no, next){
  if (!sbOn()) return Promise.resolve(false);
  var list = readOrders(), found = null;
  for (var i=0;i<list.length;i++) if (list[i].no === no){ found = list[i]; break; }
  if (!found) return Promise.resolve(false);
  found.status = next;
  statusInFlight[no] = (statusInFlight[no] || 0) + 1;
  function done(ok){
    statusInFlight[no]--;
    if (statusInFlight[no] <= 0) delete statusInFlight[no];
    if (!ok) ordersSig = null;      /* 못 올렸으면 다음 조회(5초)에서 전체를 받아 화면을 실제 상태로 되돌린다 */
    return ok;
  }
  function send(left){
    return sbCall("retail_orders", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify([{ id: no, data: found, status: next, created_at: isoAt(found.at), updated_at: isoAt() }])
    }).then(function(){ return true; }).catch(function(){
      if (left <= 0) return false;
      /* 한 번 더 시도 — 손님 화면이 취소·진행 상태를 놓치지 않게 */
      return new Promise(function(r){ setTimeout(r, 1200); }).then(function(){ return send(left - 1); });
    });
  }
  return send(2).then(done);
}
/* ── 입금 확인 (2026-11-30) ────────────────────────────────
   무통장입금 주문 카드의 ‘💰 입금 확인’ → 주문 data 에
     paid: true · paidAt: 확인 시각(ISO) · paidBy: "manual"(사장님이 누름) | "auto"(농협 입금 메일 대조)
   를 남긴다. 주문 상태(status)는 건드리지 않는다 — 새 주문·배달 완료 표시는 그대로.
   자동 대조는 window.markOrderPaid(주문번호) 만 부르면 같은 일이 된다. */
function isBankOrder(o){
  return String((o && o.pay) || "무통장입금").indexOf("무통장") > -1;
}
function isPaid(o){ return !!(o && o.paid === true); }
/* 입금 확인 시각 — 오늘이면 시:분, 지난 날이면 11월 29일 14:03 */
function paidAtText(o){
  var t = tsMs(o && o.paidAt);
  if (!t) return "";
  var d = new Date(t);
  return (isToday(t) ? "" : (d.getMonth() + 1) + "월 " + d.getDate() + "일 ") + hhmm(t);
}
function setOrderPaid(no, paid, by){
  no = String(no || "");
  paid = !!paid;
  if (!no) return Promise.resolve(false);
  if (paid && isStaff()){ toast("입금 확인은 사장님 계정에서 해 주세요"); return Promise.resolve(false); }
  if (!sbOn()){ toast("인터넷 연결을 확인해 주세요"); return Promise.resolve(false); }
  var list = readOrders(), found = null;
  for (var i=0;i<list.length;i++) if (list[i].no === no){ found = list[i]; break; }
  if (!found){ toast("주문을 찾을 수 없어요 · 새로고침 해 주세요"); return Promise.resolve(false); }
  if (isPaid(found) === paid){ renderOrders(); return Promise.resolve(true); }   /* 이미 그 상태 */
  var before = { paid: found.paid, paidAt: found.paidAt, paidBy: found.paidBy };
  if (paid){ found.paid = true; found.paidAt = isoAt(); found.paidBy = (by === "auto") ? "auto" : "manual"; }
  else { found.paid = false; found.paidAt = null; found.paidBy = null; }
  writeOrders(list);
  paidInFlight[no] = (paidInFlight[no] || 0) + 1;
  renderOrders();
  function done(ok){
    paidInFlight[no]--;
    if (paidInFlight[no] <= 0) delete paidInFlight[no];
    if (!ok){
      /* 못 올렸으면 화면도 되돌린다 — 새로고침하면 사라질 표시를 남기지 않게 */
      var l = readOrders();
      for (var j=0;j<l.length;j++) if (l[j].no === no){
        l[j].paid = before.paid; l[j].paidAt = before.paidAt; l[j].paidBy = before.paidBy;
        break;
      }
      writeOrders(l);
      ordersSig = null;          /* 다음 조회(5초)에서 실제 상태를 다시 받아 온다 */
      renderOrders();
    }
    return ok;
  }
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
  var p = send(2).then(done);
  p.then(function(ok){
    if (ok) toast(paid ? ("💰 입금 확인했어요" + (by === "auto" ? " · 자동 대조" : "")) : "↩️ 미입금으로 되돌렸어요");
    else warnSaveFail(no + " 입금 확인을 공용 DB에 저장하지 못했어요. 다시 눌러 주세요.");
  });
  return p;
}
/* 자동 대조(농협 입금 메일)가 부르는 창구 — 주문번호만 넘기면 입금 확인으로 맞춘다 */
window.markOrderPaid = function(no, opt){
  return setOrderPaid(no, true, (opt && opt.by) || "auto");
};
window.unmarkOrderPaid = function(no){ return setOrderPaid(no, false, "manual"); };
/* 자동 대조가 대조할 주문 목록(입금 상태 포함)을 한 번에 읽는 창구 */
window.orderPayInfo = function(){
  return todayOrders().map(function(o){
    return { no: o.no, name: o.name || "", depositor: o.depositor || "", total: Number(o.total || 0),
             pay: o.pay || "", mode: o.mode || "", status: oStatus(o), at: o.at || 0,
             paid: isPaid(o), paidAt: o.paidAt || null, paidBy: o.paidBy || null };
  });
};
/* 저장 실패는 토스트(1.8초)로는 놓치기 쉬워 창으로 알린다 */
function warnSaveFail(msg){
  try { window.alert("⚠️ " + msg + "\n인터넷 연결을 확인하고 다시 눌러 주세요."); } catch(e){ toast("⚠️ " + msg); }
}

/* ── 사진 접수 ── */
function pullClaims(){
  if (!sbOn()) return Promise.resolve();
  return sbCall("retail_claims?select=id,status,data&order=created_at.desc&limit=50").then(function(rows){
    if (!rows || !rows.length) return;
    var local = readClaims();
    var byNo = {};
    local.forEach(function(c){ byNo[c.no] = c; });
    var changed = false;
    rows.forEach(function(r){
      var d = r.data || {};
      var no = d.no || r.id;
      var cur = byNo[no];
      if (!cur){
        d.no = no; d.status = r.status || d.status || "checking";
        byNo[no] = d; changed = true;
      } else if (r.status && r.status !== (cur.status || "checking")){
        cur.status = r.status; cur.statusAt = cur.statusAt || Date.now(); changed = true;
      }
    });
    if (!changed) return;
    var list = Object.keys(byNo).map(function(k){ return byNo[k]; });
    list.sort(function(a, b){ return (b.at || 0) - (a.at || 0); });
    writeClaims(list);
    renderClaimNums();
    if (state.tab === "claims") renderClaims();
  }).catch(function(){});
}
function pushClaimStatus(no, next){
  if (!sbOn()) return Promise.resolve();
  var list = readClaims(), found = null;
  for (var i=0;i<list.length;i++) if (list[i].no === no){ found = list[i]; break; }
  if (!found) return Promise.resolve();
  found.status = next;
  return sbCall("retail_claims", {
    method: "POST",
    headers: { "Prefer": "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify([{ id: no, data: found, status: next, created_at: isoAt(found.at) }])
  }).catch(function(){
    warnSaveFail(no + " 사진 접수 처리 결과를 저장하지 못했어요.");
  });
}
