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
// Check a scalar revision on visible ticks. Keep the original save/retry path.
var catalogPending=null, catalogCheckedAt=0, catalogFallbackAt=0;
function catalogSnapshot(){
  var now=Date.now();
  function full(){
    return corePullCatalogValue(12000).then(function(doc){
      if(doc) catalogCheckedAt=Date.now();
      return doc;
    });
  }
  if(!catalogCheckedAt || now-catalogCheckedAt>=600000) return full();
  if(now-catalogFallbackAt<60000) return;
  return sbCallBounded("app_state?key=eq."+encodeURIComponent(SB_CATALOG)+"&select=rev:value->>updatedAt",{},8000)
    .then(function(rows){
      var rev=Number(rows && rows[0] && rows[0].rev);
      if(!(rev>0)) throw Error("revision unavailable");
      return rev>Number(readCatalog().updatedAt||0);
    }).catch(function(){catalogFallbackAt=Date.now();return true;})
    .then(function(changed){if(changed)return full();});
}
function pullCatalog(){
  if (!sbOn()) return Promise.resolve();
  /* 아직 못 올린 수정이 있으면 받아 오지 않고 먼저 다시 올린다 (화면의 고친 값이 되돌아가지 않게) */
  if (catSave.pending.length){ runCatalogSave(); return Promise.resolve(); }
  if(document.hidden)return Promise.resolve();
  if(catalogPending)return catalogPending;
  catalogPending=Promise.resolve().then(catalogSnapshot).then(function(v){
    if (catSave.pending.length) return;
    if (!v) return;
    var local = readCatalog();
    if (Number(v.updatedAt || 0) <= Number(local.updatedAt || 0)) return;
    v.updatedAt = Number(v.updatedAt || Date.now());
    try { localStorage.setItem(CATALOG_KEY, JSON.stringify(v)); } catch(e){}
    state.catalog = v.items || {};
    renderOrders();
    if (state.tab === "products") renderProducts();
  }).catch(function(){}).finally(function(){catalogPending=null;});
  return catalogPending;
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
/* 전송량 줄이기 (12/13): 예전에는 5초마다 최근 주문 100건의 상태 목록(약 9KB)을, 1분마다 주문 전체(약 110KB)를 받았다.
   → 5초마다는 '가장 최근 주문 번호 1개'만 본다 (새 주문 알림은 그대로 5초 안에).
     다른 기기에서 바꾼 상태는 1분마다 상태 목록으로, 전체 목록은 10분마다 한 번 다시 받는다. */
var ordersSig = null, ordersHead = null, ordersSigAt = 0, ordersFullAt = 0, ordersPulling = 0;
var ORDERS_SIG_EVERY = 60 * 1000, ORDERS_FULL_EVERY = 10 * 60 * 1000;
// Null means full reconciliation. Never pass a partial window to deletion detection.
function changedOrderIds(before,after){
  if(!before||!after)return null;
  var old=JSON.parse(before), rows=JSON.parse(after);
  if(!Array.isArray(old)||!Array.isArray(rows))return null;
  var prev=new Map(old.map(function(r){return [r.id,JSON.stringify(r)];}));
  var ids=rows.filter(function(r){return prev.get(r.id)!==JSON.stringify(r);}).map(function(r){return r.id;});
  if(!ids.length||ids.length>15||ids.some(function(id){return !/^[a-zA-Z0-9_-]{1,80}$/.test(id);}))return null;
  if(rows.length<ORDERS_PULL_LIMIT && old.some(function(o){return !rows.some(function(r){return r.id===o.id;});}))return null;
  return ids;
}
function pullOrders(){
  /* 앞 조회가 아직 안 끝났으면 겹쳐 보내지 않는다 — 단, 20초 넘게 응답이 없으면 막힌 것으로 보고 새로 보낸다 */
  if (!sbOn() || (ordersPulling && Date.now() - ordersPulling < 20000)) return Promise.resolve();
  var mine = ordersPulling = Date.now();
  var force = Date.now() - ordersFullAt > ORDERS_FULL_EVERY;
  var sigDue = Date.now() - ordersSigAt >= ORDERS_SIG_EVERY;
  var head = null;
  return sbCall("retail_orders?select=id&order=created_at.desc&limit=1")
    .then(function(rows){ return JSON.stringify(rows || []); }, function(){ return null; })
    .then(function(h){
      head = h;
      if (!force && !sigDue && h !== null && h === ordersHead) return;   /* 새 주문 없음 */
      return sbCall("retail_orders?select=id,status,updated_at&order=created_at.desc&limit=" + ORDERS_PULL_LIMIT)
        .then(function(rows){ return JSON.stringify(rows || []); }, function(){ return null; })
        .then(function(sig){
          if (!force && sig !== null && sig === ordersSig){                /* 바뀐 주문 없음 */
            ordersSigAt = Date.now(); if (head !== null) ordersHead = head;
            return;
          }
          var ids=force?null:changedOrderIds(ordersSig,sig);
          return pullOrdersFull(ids).then(function(ok){
            if (ok){ ordersSig = sig; ordersHead = head; ordersSigAt = Date.now(); if(!ids) ordersFullAt=ordersSigAt; }
          });
        });
    })
    .then(function(){ if (ordersPulling === mine) ordersPulling = 0; }, function(){ if (ordersPulling === mine) ordersPulling = 0; });
}
function pullOrdersFull(ids){
  var filter=ids?"&id=in.("+ids.join(",")+")":"";
  return sbCallBounded("retail_orders?select=id,status,data&order=created_at.desc&limit=" + ORDERS_PULL_LIMIT+filter,{},12000).then(function(rows){
    if(!Array.isArray(rows))return false;
    if(ids && (rows.length!==ids.length || ids.some(function(id){return !rows.some(function(r){return r.id===id;});})))return false;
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
    var complete = !ids && rows.length < ORDERS_PULL_LIMIT;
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
/* 바꾼 것만 서버에 보낸다 (2026-12-25). 서버가 최신 주문에 그 부분만 합치므로 다른 기기가 바꾼 내용을 지우지 않는다.
   같은 주문은 누른 순서대로 하나씩 보낸다. 결과 {ok, code: ok|changed|missing|network, status, data} */
var orderQueue = {};
function sendOrderChange(no, act, from, next, info){
  function once(){
    return sbRpc("retail_order_change", { p_no: no, p_act: act, p_from: from, p_next: next, p_info: info || {} }, 10000).then(function(r){
      if (!r || typeof r.ok !== "boolean") throw new Error("unconfirmed order change");
      return r;
    });
  }
  function send(left){
    return once().catch(function(){
      if (left <= 0) return { ok: false, code: "network" };
      return new Promise(function(r){ setTimeout(r, 1200); }).then(function(){ return send(left - 1); });
    });
  }
  function run(){
    return send(2).then(function(r){
      if (r.code !== "missing") return r;
      /* 공용 DB에 올라간 적 없는 주문(되돌리기 한 주문)만 새로 넣는다. 지운 주문은 되살리지 않는다 */
      var o = readOrders().filter(function(x){ return x && x.no === no; })[0];
      if (!o || (!o.keepLocal && dbSeenRead()[no])) return r;
      if (act === "print") o.printReq = Date.now();
      return sbCall("retail_orders", {
        method: "POST", headers: { "Prefer": "return=minimal" },
        body: JSON.stringify([{ id: no, data: o, status: oStatus(o), created_at: isoAt(o.at), updated_at: isoAt() }])
      }).then(function(){ return { ok: true, code: "ok", status: oStatus(o), data: {} }; }, function(){ return { ok: false, code: "network" }; });
    });
  }
  var p = (orderQueue[no] || Promise.resolve()).then(run);
  orderQueue[no] = p;
  p.then(function(){ if (orderQueue[no] === p) delete orderQueue[no]; });
  return p;
}
/* 서버가 알려 준 지금 값을 이 기기에도 적는다 */
function applyOrderFields(no, keys, res){
  if (!res || !res.data || !res.status) return;
  var list = readOrders(), o = list.filter(function(x){ return x && x.no === no; })[0];
  if (!o) return;
  keys.forEach(function(k){
    if (k === "status") o.status = res.status;
    else if (Object.prototype.hasOwnProperty.call(res.data, k)) o[k] = res.data[k];
    else if (res.code === "changed") delete o[k];
  });
  writeOrders(list);
  renderOrders();
}
/* 저장 실패 · 다른 기기가 먼저 바꾼 경우를 알린다 */
function warnOrderChange(no, res, what){
  if (!sbOn()) return;
  if (res.code === "changed"){
    var now = readOrders().filter(function(x){ return x && x.no === no; })[0];
    window.alert("다른 기기에서 이 주문을 먼저 바꿨어요.\n" + no + " · 지금 상태: " + (now ? statusLabel(now) : "확인 필요")
      + "\n방금 누른 것은 저장하지 않았어요. 확인하고 필요하면 다시 눌러 주세요.");
  } else if (res.code === "missing"){
    window.alert("공용 DB에서 지워진 주문이라 저장하지 않았어요.\n" + no);
  } else warnSaveFail(no + " " + what);
}
function pushOrderStatus(no, from, next, info){
  if (!sbOn()) return Promise.resolve({ ok: false, code: "network" });
  statusInFlight[no] = (statusInFlight[no] || 0) + 1;
  return sendOrderChange(no, "status", from, next, info).then(function(res){
    statusInFlight[no]--;
    if (statusInFlight[no] <= 0){
      delete statusInFlight[no];
      applyOrderFields(no, ["status", "statusAt", "cancelReason", "cancelAt", "prevStatus"], res);
    }
    if (!res.ok){ ordersSig = null; ordersSigAt = 0; }   /* 다음 조회(5초)에서 화면을 실제 상태로 맞춘다 */
    return res;
  });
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
  var p = sendOrderChange(no, "paid", null, paid ? "true" : "false", { paidBy: (by === "auto") ? "auto" : "manual" }).then(function(res){
    paidInFlight[no]--;
    if (paidInFlight[no] <= 0) delete paidInFlight[no];
    if (res.ok){ if (!paidInFlight[no]) applyOrderFields(no, ["paid", "paidAt", "paidBy"], res); }
    else {
      /* 못 올렸으면 화면도 되돌린다 — 새로고침하면 사라질 표시를 남기지 않게 */
      var l = readOrders();
      for (var j=0;j<l.length;j++) if (l[j].no === no){
        l[j].paid = before.paid; l[j].paidAt = before.paidAt; l[j].paidBy = before.paidBy;
        break;
      }
      writeOrders(l);
      ordersSig = null; ordersSigAt = 0;          /* 다음 조회(5초)에서 실제 상태를 다시 받아 온다 */
      renderOrders();
    }
    return res;
  });
  p.then(function(res){
    if (res.ok) toast(paid ? ("💰 입금 확인했어요" + (by === "auto" ? " · 자동 대조" : "")) : "↩️ 미입금으로 되돌렸어요");
    else warnOrderChange(no, res, "입금 확인을 공용 DB에 저장하지 못했어요. 다시 눌러 주세요.");
  });
  return p.then(function(res){ return res.ok; });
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
var claimAdminLoading=false, claimAdminBusy=false, claimAdminError=false, claimAdminReady=false;
var claimAdminPollAt=0, claimAdminSensitiveTimer=null;
// Only fetch photos by explicit per-claim request. No automatic v2 bulk fallback.
var claimPhotoCache=Object.create(null), claimPhotoLoading=Object.create(null);
function claimPollDue(){
  if(document.hidden) return false;
  var open=state.tab==="claims";
  var gap=open ? 30000 : 300000;
  return Date.now()-claimAdminPollAt >= gap;
}
function claimListFetch(fn){
  return fetch(SB_URL+"/rest/v1/rpc/"+fn,
    {method:"POST",headers:sbHead(),body:"{}",cache:"no-store",signal:AbortSignal.timeout(9000)});
}
async function pullClaims(force){
  if(!sbOn() || ROLE!=="admin" || claimAdminLoading || (!force && (claimAdminBusy || !claimPollDue()))) return;
  claimAdminLoading=true; claimAdminPollAt=Date.now();
  try {
    var res=await claimListFetch("retail_claim_admin_list_v3");
    if(res.status===404){claimAdminError="missingLite";renderClaimNums();if(state.tab==="claims")renderClaims();return;}
    if(res.status===403){claimAdminReady=false; claimAdminError="owner"; state.claims=[]; renderClaimNums(); if(state.tab==="claims") renderClaims(); return;}
    if(res.status===401 && sbAuthFail) sbAuthFail(401);
    if(!res.ok) throw new Error("claim list refused");
    var rows=await res.json();
    if(!Array.isArray(rows)) throw new Error("claim list not verified");
    var next=rows.map(function(r){
      var d=r.data || {};
      var photos=Array.isArray(d.photos) ? d.photos.filter(ClaimFlow.photoSrc) : (claimPhotoCache[r.id] || []);
      return {no:r.id,at:Date.parse(r.created_at),status:r.status,itemLabel:d.itemLabel,reason:d.reason,
        name:d.name,phone:d.phone,orderNo:d.orderNo,pid:d.pid,qty:d.affectedQty,memo:d.memo,
        photos:photos, photoCount:Array.isArray(d.photos) ? photos.length : (Number(d.photoCount)||0),
        bankLimit:Number(r.bank_limit)||0,accountReady:r.account_ready===true,last4:r.last4,
        codePending:r.code_pending===true,outcome:r.outcome,amount:Number(r.amount)||0};
    });
    var changed=claimAdminError || !claimAdminReady || JSON.stringify(state.claims)!==JSON.stringify(next);
    claimAdminReady=true; claimAdminError=false; state.claims=next;
    if(changed){renderClaimNums(); if(state.tab==="claims") renderClaims();}
  } catch(ignore){
    claimAdminError=true;
    if(state.tab==="claims") renderClaims();
  } finally {claimAdminLoading=false;}
}
/* 사진 보기 버튼: 그 접수 1건의 사진만 받는다 (한 번 받으면 이 화면을 닫을 때까지 다시 받지 않는다) */
async function loadClaimPhotos(no){
  if(ROLE!=="admin" || !no || claimPhotoLoading[no] || claimPhotoCache[no]) return;
  claimPhotoLoading[no]=true;
  if(state.tab==="claims") renderClaims();
  try {
    var res=await fetch(SB_URL+"/rest/v1/rpc/retail_claim_admin_photos_v1",
      {method:"POST",headers:sbHead(),body:JSON.stringify({p_id:no}),cache:"no-store",signal:AbortSignal.timeout(15000)});
    if(res.status===401 && sbAuthFail) sbAuthFail(401);
    if(!res.ok) throw new Error("claim photos refused");
    var list=await res.json();
    var valid=Array.isArray(list)?list.filter(ClaimFlow.photoSrc):[];
    if(!valid.length)throw Error("empty photos");
    claimPhotoCache[no]=valid;
    state.claims.forEach(function(c){ if(c.no===no) c.photos=claimPhotoCache[no]; });
  } catch(e){
    toast("사진을 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요");
  } finally {
    delete claimPhotoLoading[no];
    if(state.tab==="claims") renderClaims();
  }
}
function hideSensitiveClaim(){
  if(claimAdminSensitiveTimer) clearTimeout(claimAdminSensitiveTimer);
  claimAdminSensitiveTimer=null;
  var dialog=$("#claimSensitive");
  if(!dialog) return;
  $("#claimSensitiveText").textContent="";
  if(dialog.open) dialog.close();
}
function showSensitiveClaim(title,text){
  hideSensitiveClaim();
  var dialog=$("#claimSensitive");
  if(!dialog || ROLE!=="admin" || document.hidden) return;
  $("#claimSensitiveTitle").textContent=title;
  $("#claimSensitiveText").textContent=text;
  dialog.showModal();
  claimAdminSensitiveTimer=setTimeout(hideSensitiveClaim,60000);
}
/* ── 새 주문 알림음 · 화면 알림 (배민 사장님앱 스타일) ─────────
   브라우저는 사장님이 한 번 눌러야 소리를 허락한다(자동재생 차단).
   5초마다 주문을 받아 오면서 처음 보는 '접수' 주문이 있으면 확인할 때까지 울린다.
   ※ 소리는 mp3 파일 없이 Web Audio로 만든다(딩동~ 딩동~). */
var ALARM_KEY    = "hoonie_retail_alarm_v1";
var RING_MS      = 12000;               /* 접수 확인 전 반복 간격 */
var ALARM_WINDOW = 30 * 60 * 1000;      /* 이보다 오래된 미확인 주문은 조용히 지나간다 */
var alarm = {
  on: false, seeded: false, ack: {}, pending: {}, ctx: null, sig: "",
  timer: null, voiceTimer: null, lastRing: 0, titleTimer: null, baseTitle: document.title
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
/* Acknowledgements are monotonic across tabs sharing this browser storage. */
function mergeAlarmAck(){
  var shared;
  try { shared = (JSON.parse(localStorage.getItem(ALARM_KEY) || "{}") || {}).ack; } catch(e){}
  if (!shared || typeof shared !== "object") return false;
  var changed = false;
  Object.keys(shared).forEach(function(no){
    if (!Object.prototype.hasOwnProperty.call(shared, no)) return;
    var at = Number(shared[no]);
    if (!Number.isFinite(at) || at <= 0 || no === "__proto__") return;
    if (at > (Number(alarm.ack[no]) || 0)) alarm.ack[no] = at;
    if (alarm.pending[no]){
      delete alarm.pending[no];
      changed = true;
    }
  });
  if (changed && !pendingNos().length) stopVoice();
  return changed;
}
function alarmSave(){
  try {
    mergeAlarmAck();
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
    ctx.resume().then(function(){ if (alarm.on && (pairs === 1 || pendingNos().length)) bellPattern(pairs); }).catch(function(){});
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
  if (alarm.voiceTimer !== null) clearTimeout(alarm.voiceTimer);
  alarm.voiceTimer = null;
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
    if (mergeAlarmAck()) alarmSync();
    if (!alarm.on || !pendingNos().length){ stopRinging(); return; }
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
  if (alarm.on && pendingNos().length){
    playChime();
    if (alarm.voiceTimer !== null) clearTimeout(alarm.voiceTimer);
    alarm.voiceTimer = setTimeout(function(){
      alarm.voiceTimer = null;
      if (mergeAlarmAck()) alarmSync();
      if (alarm.on && pendingNos().length) sayOrder();
    }, 1900);
  }
  renderBanner();
  refreshAlarmUI();
  ensureRinging();
  if (state.tab === "orders") renderOrders();
}
function checkNewOrders(list){
  if (mergeAlarmAck()) alarmSync();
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
  if (!pendingNos().length) stopVoice();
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
    if (mergeAlarmAck()) alarmSync();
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
  if (!document.hidden) loadCustomerBlocks();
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

/* ── 저장소 ─────────────────────────────── */
function readCatalog(){
  return coreCachedCatalog();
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
  dropFinishedGates(list);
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
function timedDecember13Hold(p){return !!(p && p.retailHiddenUntil === "2026-12-14 00:00" && koreanStamp() >= p.retailHiddenFrom && koreanStamp() < p.retailHiddenUntil); }
function isSold(p){ return timedDecember13Hold(p) || coreIsSold(p, effStock); }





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
  clearEndedSales();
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
  if (o.zone === "business" && o.deliveryDate) return base;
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
/* 없앤 도매몰 권하기 기능이 이 기기에 남긴 기록(손님 전화번호)을 지운다 (2026-12-25) */
try { localStorage.removeItem("hoonie_b2b_invite_sent_v1"); } catch(e){}
/* 내용이 이상한 주문 하나 때문에 주문 목록 전체가 멈추지 않게 한다 */
function safeOrderCardHtml(o){
  try { return orderCardHtml(o); }
  catch(e){
    return '<article class="ocard" data-no="' + esc(o && o.no) + '"><div class="ohead"><b class="ono">' + esc(o && o.no) + '</b></div>'
      + '<div class="orows"><div class="orow"><span>⚠️ 확인 필요</span><b>이 주문은 내용을 읽지 못했어요. 처리하지 말고 확인해 주세요. 다른 주문은 그대로 처리하시면 돼요.</b></div></div></article>';
  }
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
    var optTxt = it.opt ? (it.unit && String(it.opt).indexOf(it.unit) > -1 ? ' · ' + esc(it.opt) : ' ' + unit + ' · ' + esc(it.opt)) : (unit ? ' ' + unit : '');
    h += '<div class="oit"><span class="n"><b>' + esc(it.name) + '</b>'
      + optTxt + ' × ' + esc(it.qty)
      + (it.pickupDeal ? ' <em class="pkt">🏪 포장가' + (it.deliveryPrice ? ' (배달 ' + money(it.deliveryPrice) + '원)' : '') + '</em>' : '') + '</span>'
      + '<span class="p">' + money(it.sum) + '원</span></div>';
  });
  h += '</div>';
  if (o.memo) h += '<div class="omemo">📝 ' + esc(o.memo) + '</div>';
  /* 카드(토스페이먼츠) 결제 주문 — 승인 시각·영수증. 무통장 '입금 확인'과 달리 돈은 이미 들어왔다 */
  if (o.pg && o.pg.paymentKey){
    h += '<div class="opaid ok"><span class="pbadge">💳 카드 결제완료'
      + (o.pg.approvedAt ? ' · ' + esc(String(o.pg.approvedAt).slice(0, 16).replace('T', ' ')) : '')
      + (Number(o.pg.installment) > 0 ? ' · 할부 ' + money(o.pg.installment) + '개월' : '')
      + '</span>'
      + (/^https:\/\//i.test(o.pg.receiptUrl || '') ? '<a class="pgrcpt" href="' + esc(o.pg.receiptUrl) + '" target="_blank" rel="noopener">영수증</a>' : '')
      + '</div>';
  }
  if (ROLE === "admin" && window.SnsReport) h += '<div class="sns-entry">유입 · ' + esc(window.SnsReport.label(o.snsSource)) + '</div>';
  h += '<div class="osum"><span>상품 ' + money(o.sub) + '원</span>'
    + (o.disc > 0 ? '<span class="disc">포장 할인 -' + money(o.disc) + '원</span>' : '')
    + '<span>' + esc(o.pay || "결제") + (o.pay ? '' : '') + '</span>'
    + '<b class="tot">결제 ' + money(o.total) + '원</b></div>';
  /* 입금 확인 — 무통장입금 주문만. 누르면 paid:true, 자동 대조도 같은 함수(window.markOrderPaid)를 쓴다 */
  if (isBankOrder(o) && st !== "canceled"){
    var pd = isPaid(o), when = paidAtText(o);
    var due = !pd && st !== "done" ? pickupDepositDueAt(o) : null;
    h += '<div class="opaid' + (pd ? ' ok' : '') + '" data-order-id="' + esc(o.no) + '">'
      + '<span class="pbadge"' + (due ? ' data-pickup-deposit-due="' + due + '"' : '') + '>' + (pd
          ? '💰 입금 확인됨' + (when ? ' · ' + esc(when) : '') + (o.paidBy === 'auto' ? ' (자동)' : '')
          : '⏳ ' + esc(pickupDepositAdminNote(o, Date.now()) || '입금 대기')) + '</span>'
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
    /* 카드 주문은 결제 취소(환불)까지 끝났으므로 되살리지 않는다 — 다시 받으려면 새 주문 */
    if (!isStaff() && !(o.pg && o.pg.paymentKey)) h += '<button class="ghost" data-act="' + back + '">↺ 주문 되돌리기</button>';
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
/* 주문 카드의 차단 명단은 사장님 세션의 메모리에서만 쓴다. */
var customerBlocks = { rows:null, busy:false, error:false, phones:"", checked:0 };
function displayedBlockPhones(){
  return Array.from(new Set(todayOrders().concat(state.claims).map(function(x){
    return phoneDigits(x.phone);
  }).filter(function(d){ return d.length >= 9 && d.length <= 11; }))).sort();
}
async function loadCustomerBlocks(change){
  if (ROLE !== "admin" || !sbOn() || customerBlocks.busy) return;
  var phones = displayedBlockPhones(), key = phones.join(",");
  if (!change && key === customerBlocks.phones && Date.now() - customerBlocks.checked < 60000) return;
  customerBlocks.busy = true;
  customerBlocks.phones = key;
  customerBlocks.checked = Date.now();
  try {
    var rows = await sbRpc("retail_customer_blocks", Object.assign({p_phones:phones}, change || {}), 8000);
    if (ROLE !== "admin") return;
    if (!Array.isArray(rows)) throw new Error("목록 미확인");
    customerBlocks.rows = rows;
    customerBlocks.error = false;
    if (change && change.p_action === "block") toast("손님 주문을 막았어요");
    if (change && change.p_action === "release") toast("주문 탭 차단을 풀었어요. 보안 탭의 번호 차단은 별도로 적용돼요.");
  } catch(e){
    customerBlocks.rows = null;
    customerBlocks.error = true;
    if (change) toast("차단 상태를 확인하지 못했어요. 목록을 다시 불러와 주세요.");
  } finally {
    customerBlocks.busy = false;
    if (ROLE === "admin"){
      renderOrders();
      if (state.tab === "claims") renderClaims();
    }
  }
}
function custBlockHtml(name, phone){
  var digits = phoneDigits(phone);
  if (ROLE !== "admin" || !customerBlocks.rows || digits.length < 9 || digits.length > 11) return "";
  var be = customerBlocks.rows.find(function(x){ return x.phone === digits; });
  var button = '<button type="button" data-blockphone="' + esc(phone) + '" data-blockname="' + esc(name || "") + '">';
  if (be) return '<div class="cblk on"><b>⛔ 주문 막은 손님</b>'
    + (be.fixed ? '기본 차단' : button + '해제</button>') + '</div>';
  return '<div class="cblk">' + button + '🚫 이 손님 주문 막기</button></div>';
}
function toggleCustBlock(name, phone){
  if (ROLE !== "admin" || !customerBlocks.rows) return;
  if (customerBlocks.busy) return toast("차단 상태를 확인하고 있어요. 잠시 뒤 다시 눌러 주세요.");
  var digits = phoneDigits(phone);
  var be = customerBlocks.rows.find(function(x){ return x.phone === digits; });
  if (be) return releaseCustomerBlock(be.id);
  var label = maskName(name) + " · " + maskPhone(phone);
  if (!window.confirm(label + " 손님의 주문을 막을까요?")) return;
  return loadCustomerBlocks({p_action:"block", p_phone:digits, p_label:label});
}
function releaseCustomerBlock(id){
  if (ROLE !== "admin" || !customerBlocks.rows) return;
  if (customerBlocks.busy) return toast("차단 상태를 확인하고 있어요. 잠시 뒤 다시 눌러 주세요.");
  var be = customerBlocks.rows.find(function(x){ return x.id === id; });
  if (!be || be.fixed || !window.confirm((be.label || "이 손님") + " 차단을 풀까요?")) return;
  return loadCustomerBlocks({p_action:"release", p_id:id});
}
function renderBlockedBox(){
  var box = $("#blockedBox");
  if (!box) return;
  var list = ROLE === "admin" && customerBlocks.rows;
  box.innerHTML = "";
  box.hidden = true;
  if (ROLE !== "admin") return;
  if (customerBlocks.error){
    box.hidden = false;
    box.innerHTML = '<button type="button" data-reloadblocks>차단 목록을 불러오지 못했어요 · 다시 확인</button>';
    return;
  }
  if (!list || !list.length) return;
  box.hidden = false;
  box.innerHTML = '<details class="blkbox"><summary>⛔ 주문 막은 손님 <em>' + list.length + '명</em></summary>'
    + '<p>보안 탭에서 막은 번호는 그 탭에서 따로 관리해 주세요.</p>'
    + list.map(function(x){
        return '<div class="blkrow"><b>' + esc(x.label || (x.fixed ? "기본 차단" : "손님")) + '</b>'
          + '<span>' + (x.fixed ? "해제 불가" : (x.at ? esc(dayTag(x.at)) + ' 막음' : '')) + '</span>'
          + (x.fixed ? '' : '<button type="button" data-releaseblock="' + esc(x.id) + '">해제</button>') + '</div>';
      }).join("") + '</details>';
}
function renderOrders(){
  loadCustomerBlocks();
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
  box.innerHTML = list.map(safeOrderCardHtml).join("");
}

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
   (같은 printReq 는 다시 뽑지 않는다) */
var shopPrintBusy = {};
function sendShopPrint(no){
  if (!sbOn()){ toast("인터넷 연결을 확인해 주세요"); return; }
  if (shopPrintBusy[no]) return;
  var list = readOrders(), found = null;
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].no === no){ found = list[i]; break; }
  if (!found){ toast("주문을 찾지 못했어요 · 새로고침해 주세요"); return; }
  shopPrintBusy[no] = true;
  sendOrderChange(no, "print").then(function(res){
    shopPrintBusy[no] = false;
    toast(res.ok ? "🧾 가게 프린터로 보냈어요 · 5~10초 안에 나와요 (포스 PC 프로그램이 켜져 있어야 해요)"
      : res.code === "changed" || res.code === "missing" ? "취소됐거나 지워진 주문이라 보내지 않았어요"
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
  var list = readOrders(), from = null;
  for (var i=0;i<list.length;i++){
    if (list[i].no === no){
      from = oStatus(list[i]);
      list[i].status = next;
      list[i].statusAt = Date.now();
      /* 끝난 주문에는 공동현관 비밀번호를 남기지 않는다 (2026-11-29 보안 강화) */
      if (next === "done" && list[i].gate){ delete list[i].gate; list[i].gateCleared = true; }
      if (next !== "canceled") clearCancelFields(list[i]);   /* 취소를 물리면 취소 기록도 지운다 */
      break;
    }
  }
  if (!from) return;
  writeOrders(list);
  pushOrderStatus(no, from, next).then(function(res){
    if (!res.ok) warnOrderChange(no, res, "주문 상태를 공용 DB에 저장하지 못했어요. 손님 화면에는 아직 이전 상태로 보여요.");
  });
  renderOrders();
  renderBanner(); refreshAlarmUI(); ensureRinging();
  toast(TOAST[next] || "상태를 바꿨어요");
}

/* ── 주문 취소 (사장님) ─────────────────────────────
   진행 중인 주문 카드의 ‘주문 취소’ → 사유를 고르면 canceled 로 바뀌고
   취소 사유·취소 시각·되돌릴 상태(prevStatus)를 주문에 함께 저장한다.
   손님 화면은 5초 폴링으로 status=’canceled’ 를 받아 바로 취소 화면으로 바뀐다. */
async function cancelOrder(no, reason){
  if (isStaff()){ closeCancel(); toast("직원 계정은 주문을 취소할 수 없어요"); return; }
  var list = readOrders(), found = null;
  for (var i=0;i<list.length;i++) if (list[i].no === no){ found = list[i]; break; }
  if (!found) return;
  var prev = oStatus(found);
  if (!isLiveStatus(prev)) return;            /* 완료·이미 취소된 주문은 취소 불가 */
  /* 카드(토스페이먼츠)로 결제된 주문은 상태만 바꾸면 손님 돈이 그대로 남는다 —
     토스 결제 취소(환불)를 먼저 성공시킨 뒤에 주문을 취소로 바꾼다 */
  if (found.pg && found.pg.paymentKey){
    toast("카드 결제를 취소·환불하는 중이에요…");
    /* 환불은 되돌릴 수 없다 — 다른 기기가 먼저 바꾼 주문이면 환불하지 않고 멈춘다 */
    var live = null;
    try { live = await sbCallBounded("retail_orders?select=id,status&id=eq." + encodeURIComponent(no), {}, 8000); } catch(e){ live = null; }
    if (!live || !live[0] || normStatus(live[0].status, found.mode) !== prev){
      closeCancel(); ordersSig = null; ordersSigAt = 0; pullOrders();
      window.alert(live ? "다른 기기에서 이 주문을 먼저 바꿨어요. 환불하지 않고 멈췄어요.\n화면이 바뀌면 확인하고 다시 눌러 주세요."
        : "주문의 지금 상태를 확인하지 못해 환불하지 않고 멈췄어요.\n인터넷 연결을 확인하고 다시 눌러 주세요.");
      return;
    }
    var j = null;
    try {
      var r = await fetch(SB_URL + "/functions/v1/toss-cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json", "apikey": SB_KEY, "Authorization": "Bearer " + (sbToken || SB_KEY) },
        body: JSON.stringify({ orderId: no, reason: reason || "기타" })
      });
      j = await r.json();
    } catch(e){ j = null; }
    if (!j || !j.ok){
      closeCancel();
      alert("카드 환불이 끝나지 않아 취소를 멈췄어요.\n주문 상태는 그대로 두었습니다.\n"
        + ((j && j.code) || "통신 오류") + " " + ((j && j.message) || "")
        + "\n토스페이먼츠 상점관리자에서 직접 취소해 주세요.");
      return;
    }
    /* 기다리는 동안 새로 받은 주문·입금 표시를 지우지 않게 목록을 다시 읽는다 */
    list = readOrders();
    for (var n=0;n<list.length;n++) if (list[n].no === no){ found = list[n]; break; }
    found.refund = j.refund || { at: new Date().toISOString(), status: "CANCELED" };
    toast("결제 취소·환불까지 끝났어요");
  }
  found.prevStatus = prev;
  found.status = "canceled";
  found.cancelReason = reason || "기타";
  found.cancelAt = Date.now();
  found.statusAt = Date.now();
  writeOrders(list);
  markAck(no);                 /* 새 주문 알림이 울리던 중이면 취소와 함께 멈춘다 */
  pushOrderStatus(no, prev, "canceled", { cancelReason: found.cancelReason }).then(function(res){
    if (!res.ok) warnOrderChange(no, res, "주문 취소를 공용 DB에 올리지 못했어요. 손님 화면에는 아직 취소로 안 보여요.");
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
  var st = ["checking","done","rejected"].includes(c.status) ? c.status : "checking";
  var h = '<article class="ccard st-' + st + '" data-cno="' + esc(c.no) + '">';
  h += '<div class="chead"><b class="cno">' + esc(c.no) + '</b><span class="ctime">' + esc(c.time || hhmm(c.at)) + '</span>'
    + '<span class="cst ' + st + '">' + cStatusLabel(c) + '</span></div>';
  h += '<div class="orows">'
    + '<div class="orow"><span>품목</span><b>' + esc(c.itemLabel || "—") + '</b></div>'
    + '<div class="orow"><span>사유</span><b>' + esc(c.reason || "—") + '</b></div>'
    + (c.qty ? '<div class="orow"><span>문제 수량</span><b>' + esc(c.qty) + '</b></div>' : '')
    + (c.orderNo ? '<div class="orow"><span>주문</span><b>' + esc(c.orderNo) + '</b></div>' : '')
    + '<div class="orow"><span>고객</span><b>' + esc(c.name || "—") + ' · ' + esc(c.phone || "—") + '</b></div>'
    + '</div>';
  if (c.photos && c.photos.length){
    h += '<div class="cphotos">';
    for (var i=0;i<c.photos.length;i++){
      h += '<button data-photo="' + i + '" aria-label="사진 ' + (i+1) + ' 크게 보기"><img src="' + esc(c.photos[i]) + '" alt="접수 사진 ' + (i+1) + '"></button>';
    }
    h += '</div>';
  } else if (c.photoCount > 0){
    h += '<div class="oacts"><button type="button" class="ghost" data-claim-photos'
      + (claimPhotoLoading[c.no] ? ' disabled>사진 불러오는 중…' : '>📷 사진 ' + c.photoCount + '장 보기') + '</button></div>';
  } else {
    h += st !== "checking" ? '<p class="cnopic">남아 있는 사진이 없어요 · 처리가 끝난 접수의 사진은 3개월 안에 지워요</p>'
      : '<p class="cnopic">사진이 저장되지 않은 접수예요 · 손님께 다시 받아 주세요</p>';
  }
  if (c.memo) h += '<div class="omemo">📝 ' + esc(c.memo) + '</div>';
  var dis = claimAdminBusy || claimAdminError ? " disabled" : "";
  if(st==="checking"){
    h+='<p class="cnopic">AI 사진 의견이 있더라도 참고만 하세요. 최종 결정과 실제 환불은 사장님이 직접 처리합니다.</p>';
    if(c.bankLimit>0) h+='<p>서버 입금·품목 일치 · 해당 품목 최대 '+money(c.bankLimit)+'원 (기존 승인액은 저장 시 차감)</p>';
    else h+='<p>확인된 계좌이체 주문 없음 · 이 화면에서 계좌를 받지 않습니다.</p>';
    if(c.accountReady) h+='<p>계좌 접수됨 · 끝 '+esc(c.last4)+'</p>';
    else if(c.codePending) h+='<p>계좌 입력 코드 발급됨 · 입력 대기</p>';
    if(c.outcome==="transfer_approved") h+='<p><b>'+money(c.amount)+'원 승인 기록 · 아직 송금 안 됨</b></p>';
    h+='<div class="oacts">';
    if(c.bankLimit>0 && !c.accountReady && c.outcome!=="transfer_approved") h+='<button type="button" class="ghost" data-cact="request_account"'+dis+'>'+(c.codePending?"계좌 코드 재발급":"계좌 코드 발급")+'</button>';
    if(c.accountReady) h+='<button type="button" class="ghost" data-cact="reveal"'+dis+'>계좌 잠깐 보기</button>';
    if(c.bankLimit>0 && c.accountReady && c.outcome!=="transfer_approved") h+='<button type="button" class="primary" data-cact="approve_transfer"'+dis+'>환불 금액 승인 기록</button>';
    if(c.outcome==="transfer_approved"){
      h+='<button type="button" class="primary" data-cact="record_transfer"'+dis+'>실제 송금 완료 기록</button>'
        +'<button type="button" class="ghost" data-cact="cancel_approval"'+dis+'>미송금 승인 취소</button>';
    }else{
      h+='<button type="button" class="ghost" data-cact="record_other"'+dis+'>교환·기타 처리 완료 기록</button>'
        +'<button type="button" class="ghost" data-cact="reject"'+dis+'>반려 기록</button>';
    }
  } else h+='<div class="oacts"><button class="done" disabled>'+cStatusLabel(c)+'</button>';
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
  loadCustomerBlocks();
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
  if(claimAdminError==="missingLite"){box.textContent="사진 접수 목록을 가져올 수 없어요. 관리자에게 목록 기능 점검을 요청해 주세요.";return;}
  if(claimAdminError==="owner"){box.textContent="사진 접수 검토는 지정된 사장님 계정에서만 할 수 있어요.";return;}
  if(claimAdminError){
    box.innerHTML='<p role="alert">서버 접수를 확인하지 못했어요. <button type="button" data-claim-refresh>다시 불러오기</button></p>';
    return;
  }
  if(!claimAdminReady){box.textContent="서버에서 접수 내역을 확인하고 있어요…";return;}
  if (!list.length){
    box.innerHTML = '<div class="oempty"><span class="em">📷</span><b>' + (state.claims.length ? "이 조건에 맞는 접수가 없어요" : "아직 사진 접수가 없어요") + '</b>'
      + '손님 화면에서 ‘사진 접수’를 누르면 여기에 들어옵니다.</div>';
    return;
  }
  box.innerHTML = list.map(claimCardHtml).join("");
}
async function setClaimStatus(no,action){
  if(ROLE!=="admin" || claimAdminBusy || claimAdminError) return;
  var c=state.claims.find(function(r){return r.no===no;});
  if(!c || c.status!=="checking") return;
  var confirmations={
    request_account:"입금·주문·상품을 확인했고, 확인된 손님에게만 코드를 직접 전달하나요? 재발급하면 기존 코드는 폐기돼요.",
    reveal:"환불 검토에 필요한 경우에만 계좌를 열어 주세요. 열람 시각이 기록됩니다.",
    approve_transfer:"입금자와 환불 계좌 예금주, 실제 결제액을 확인했나요? 승인만 기록하며 돈은 보내지 않습니다.",
    record_transfer:"은행에서 승인 금액의 송금이 실제 완료된 것을 확인했나요? 완료 기록 후 계좌 원문은 삭제됩니다.",
    cancel_approval:"아직 송금하지 않은 것을 확인했나요? 승인만 취소하고 다시 검토합니다.",
    record_other:"교환 등 환불 외 처리가 실제로 완료된 건인가요?",
    reject:"사진과 주문 자료를 직접 확인했고 반려로 기록할까요?"
  };
  if(!confirmations[action] || !window.confirm(confirmations[action])) return;
  var won=null;
  if(action==="approve_transfer"){
    var value=window.prompt("승인할 부분 환불 금액(원)을 적어 주세요. 실제 송금은 되지 않아요.","");
    if(value===null) return;
    if(!/^[1-9][0-9]{0,8}$/.test(value.trim()) || Number(value)>c.bankLimit) return toast("유효한 환불 금액을 넣어 주세요");
    won=Number(value);
  }
  claimAdminBusy=true; renderClaims();
  try {
    if(action==="reveal"){
      var account=await sbRpc("retail_claim_admin_reveal_v2",{p_id:no});
      if(!account || !/^[0-9]{8,22}$/.test(account.account)) throw new Error("account result not verified");
      if(!document.hidden) showSensitiveClaim("환불 계좌 · 1분 뒤 닫힘",account.bank+" "+account.account+" · "+account.holder);
      return;
    }
    var r=await sbRpc("retail_claim_admin_review_v2",{p_id:no,p_action:action,p_verified:true,p_won:won});
    if(!r || r.v!==2 || r.id!==no || r.result!=="saved" || r.action!==action) throw new Error("review result not verified");
    if(action==="request_account"){
      if(!/^[0-9a-f]{32}$/.test(r.code)) throw new Error("code not verified");
      if(!document.hidden) showSensitiveClaim("계좌 입력용 1회 코드 · 24시간",new URL("claim-account.html",location.href).href+
        "\n접수번호: "+no+"\n입력 코드: "+r.code+"\n입금자를 확인한 손님에게만 직접 전달하세요.");
    }
    await pullClaims(true);
    toast("서버에 검토 결과를 기록했어요. 이 화면에서 송금은 하지 않아요.");
  }catch(ignore){
    await pullClaims(true);
    warnSaveFail("저장 결과를 확인하지 못했어요. 현재 서버 상태를 확인한 뒤 다시 진행해 주세요.");
  }finally{
    claimAdminBusy=false;
    if(state.tab==="claims") renderClaims();
  }
}

/* ── 상품 관리 ──────────────────────────── */
var businessPricePending = new Set();

function prodMatches(p){
  var q = state.q.trim().toLowerCase();
  if (!q) return true;
  var hay = p.name + " " + p.unit + " " + (p.origin || "") + " " + (p.desc || "") + " " + (p.tags || []).join(" ");
  return hay.toLowerCase().indexOf(q) > -1;
}
/* 시간 한정 할인 안내 — 가격 칸은 원래 가격이라, 지금 손님이 보는 가격을 따로 알려 준다 */
function saleUntilText(until){
  var day = until.slice(0,10), time = until.slice(11), today = koreanDateKey();
  if (time === "24:00" || (time === "00:00" && day === koreanDateKey(new Date(Date.now() + 86400000)))) return "오늘 밤 12시";
  return (day === today ? "오늘" : Number(day.slice(5,7)) + "월 " + Number(day.slice(8)) + "일") + " " + time;
}
function saleNoteHtml(p){
  var sale = timedSaleOf(p);
  if (!sale) return "";
  var base = effPrice(p, 0), separate = base !== sale.price;   /* 밤 행사는 가격 칸에도 할인가가 나와 원래 가격을 따로 적지 않는다 */
  return '<p class="psale" data-sale-until="' + sale.until + '"><b>할인 중 · 손님 가격 ' + money(sale.price) + '원</b>'
    + '<span>' + saleUntilText(sale.until) + '까지' + (sale.pickupOnly ? ' · 포장만' : '') + (separate ? ', 끝나면 ' + money(base) + '원' : '')
    + (isStaff() || !separate ? '' : '<br>아래 가격은 할인이 끝난 뒤 가격이에요') + '</span></p>';
}
function clearEndedSales(){
  var now = koreanStamp();
  document.querySelectorAll("[data-sale-until]").forEach(function(el){
    if (now >= el.getAttribute("data-sale-until").replace(/^(.{10}) 24:00$/, "$1 99:99")) el.remove();
  });
}
function prodRowHtml(p){
  var sold = isSold(p), stock = effStock(p), cmt = ov(p.id).comment || "";
  var low = (!sold && stock !== null && stock <= 5) ? '<span class="low' + (stock <= 2 ? '' : ' soon') + '">오늘 ' + stock + unitWord(p) + ' 남음</span>' : '';
  var expanded = state.expandedProducts.has(p.id);
  var h = '<div class="prow' + (sold ? ' sold' : '') + '" data-pid="' + p.id + '">';
  h += '<div class="th">' + thumb(p) + (sold ? '<span class="so">품절</span>' : '') + '</div>';
  h += '<div class="pbody"><div class="pname"><b>' + esc(p.name) + '</b><small>' + esc(p.unit) + '</small>'
    + (sold ? '<span class="low soldtag">' + (timedDecember13Hold(p) ? "12월 13일까지 품절" : "품절") + '</span>' : '') + low + gradeChipHtml(p) + '</div>';
  if (p.regularPickupOnly) h += '<small>픽업 전용 · 배달 불가</small>';
  h += saleNoteHtml(p);
  h += '<div class="pctl">';
  var staff = isStaff();   /* 직원: 가격·등급·코멘트는 보기만 */
  if (p.opts){
    h += '<button class="pexpand" data-expand="' + p.id + '" aria-controls="product-options-' + p.id + '" aria-expanded="' + expanded + '">옵션 ' + p.opts.length + '개 가격</button>';
  } else if (staff){
    h += '<span class="pro"><label>가격</label>' + money(effPrice(p, 0)) + '원</span>';
  } else {
    h += '<span class="pfield"><label>가격</label><input type="number" inputmode="numeric" data-price="' + p.id + '" value="' + effPrice(p, 0) + '" aria-label="' + esc(p.name) + ' 가격"><em>원</em></span>';
    h += pickupFieldHtml(p, 0);
    if (typeof Business !== "undefined") h += businessPriceFieldHtml(p);
    if (typeof MemberAdmin !== "undefined") h += MemberAdmin.field(p);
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
function businessPriceFieldHtml(p){
  var value = Business.adminPrice(p.id);
  return '<span class="pfield"' + (value === undefined ? ' hidden' : '') + '><label>사업자가</label>'
    + '<input type="number" inputmode="numeric" min="1" max="10000000" data-business-price="' + p.id
    + '" value="' + (value ?? '') + '" placeholder="일반가" aria-label="' + esc(p.name) + ' 사업자가"'
    + (businessPricePending.has(p.id) ? ' disabled' : '') + '><em>원</em></span>';
}
function syncBusinessPriceField(input){
  var pid = input.dataset.businessPrice, value = Business.adminPrice(pid);
  input.parentElement.hidden = value === undefined;
  input.disabled = businessPricePending.has(pid);
  input.value = value ?? "";
}
async function saveBusinessPriceField(input){
  var pid = input.dataset.businessPrice, previous = Business.adminPrice(pid);
  if (ROLE !== "admin" || previous === undefined || businessPricePending.has(pid)) return;
  if (!input.validity.valid){
    toast("사업자가는 1원부터 1,000만원까지 정수로 입력해 주세요.");
    syncBusinessPriceField(input);
    return;
  }
  var value = input.value === "" ? null : Number(input.value);
  if (value === previous) return;
  businessPricePending.add(pid);
  input.disabled = true;
  try {
    await Business.saveAdminPrice(pid, value);
    toast(value === null ? "일반 가격으로 되돌렸어요." : "사업자가를 저장했어요.");
  } catch {
    toast("사업자가를 저장하지 못했어요.");
  } finally {
    businessPricePending.delete(pid);
    var current = $("#prodList [data-business-price='" + CSS.escape(pid) + "']");
    if (current) syncBusinessPriceField(current);
  }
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
  var visible = PRODUCTS.filter(function(p){ return (!p.endsOnSale || productAvailable(p)) && (!p.hideInAdminAfterExpiry || koreanStamp() < p.availTo); });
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
  if (ROLE !== "admin" || !sbOn()) return Promise.resolve();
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
  var oldN = ROLE === "admin" && customerBlocks.rows ? customerBlocks.rows.length : 0;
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
    +   '<option value="log"' + (s.ip_mode === "log" ? ' selected' : '') + '>기록·의심 표시만</option>'
    +   '<option value="block"' + (s.ip_mode === "block" ? ' selected' : '') + '>차단 (추천 · 30회 이상)</option>'
    +   '<option value="off"' + (s.ip_mode === "off" ? ' selected' : '') + '>보지 않음</option></select></label>'
    + num("ssDup", s.dup_window_min, 0, 1440, ["같은 내용 주문 중복 막기", "분 (0=끔)"])
    + '<label class="secset"><span>금액·가격·재고 이상</span><select id="ssPMode">'
    +   '<option value="flag"' + (s.price_mode === "flag" ? ' selected' : '') + '>의심 표시</option>'
    +   '<option value="off"' + (s.price_mode === "off" ? ' selected' : '') + '>보지 않음</option></select></label>'
    + num("ssKeep", s.log_retention_days, 7, 365, ["주문 시도 기록 보관", "일 (조작 기록은 1년)"])
    + '<button type="button" class="secsave" id="ssSave">설정 저장</button>'
    + '<p class="secnote">마지막 변경: ' + esc(secStamp(s.updated_at)) + (s.updated_by ? ' · ' + esc(s.updated_by) : '') + '</p>';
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
    + '<div class="ppreview"><img src="assets/icons/icon-192.png?v=20261228-icon2" alt=""><div><b>' + esc(opts.titleView) + '</b><span>' + esc(opts.body) + '</span><em>wonjuhunine.com</em></div></div>'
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

/* ── 탭 ────────────────────────────────── */
function setTab(t){
  if (t === "sns" && (ROLE !== "admin" || !window.SnsReport)) t = "orders";
  if (state.tab === "sns" && t !== "sns" && window.SnsReport) window.SnsReport.close();
  if (t === "stock" && (ROLE !== "admin" || !window.StockAdmin)) t = "orders";
  if (state.tab === "stock" && t !== "stock" && window.StockAdmin) window.StockAdmin.close();
  if (isStaff() && (t === "claims" || t === "security" || t === "push" || t === "members" || t === "wait")) t = "orders";
  if (t !== "claims" && state.tab === "claims") $("#claimList").textContent = "";
  state.tab = t;
  $$("#tabs button").forEach(function(b){ b.classList.toggle("on", b.getAttribute("data-tab") === t); });
  $("#tabOrders").hidden = t !== "orders";
  $("#tabSns").hidden = t !== "sns";
  $("#tabStock").hidden = t !== "stock";
  $("#tabClaims").hidden = t !== "claims";
  $("#tabProducts").hidden = t !== "products";
  $("#tabSecurity").hidden = t !== "security";
  $("#tabPush").hidden = t !== "push";
  $("#tabMembers").hidden = t !== "members";
  $("#tabWait").hidden = t !== "wait";
  if (t === "orders") renderOrders();
  else if (t === "sns") window.SnsReport.open();
  else if (t === "stock") window.StockAdmin.open();
  else if (t === "claims"){ renderClaims(); pullClaims(true); }
  else if (t === "security") openSecurity();
  else if (t === "push") openPush();
  else if (t === "members") MemberAdmin.open();
  else if (t === "wait") PurchaseWaitAdmin.open();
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
  var path = "retail_orders?select=id,status,created_at,data->name,data->phone,data->addr,data->mode,data->items,data->total,data->snsSource"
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
    + (ROLE === "admin" && window.SnsReport ? '<p>유입 · ' + esc(window.SnsReport.label(row.snsSource)) + '</p>' : '')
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
    if (e.target.closest("[data-reloadblocks]")) return loadCustomerBlocks({p_action:"list"});
    var ub = e.target.closest("[data-releaseblock]");
    if (ub) releaseCustomerBlock(ub.getAttribute("data-releaseblock"));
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
  $("#claimSensitive").addEventListener("close",hideSensitiveClaim);
  $("#claimSensitiveClose").addEventListener("click",hideSensitiveClaim);
  window.addEventListener("pagehide",hideSensitiveClaim);
  document.addEventListener("visibilitychange",function(){if(document.hidden) hideSensitiveClaim();});
  $("#claimList").addEventListener("click", function(e){
    if(e.target.closest("[data-claim-refresh]")){pullClaims(true);return;}
    var bk = e.target.closest("[data-blockphone]");
    if (bk){ toggleCustBlock(bk.getAttribute("data-blockname"), bk.getAttribute("data-blockphone")); return; }
    var ph = e.target.closest("[data-photo]");
    if (ph){ ph.classList.toggle("big"); return; }
    var lp = e.target.closest("[data-claim-photos]");
    if (lp){ var lc = e.target.closest(".ccard"); if (lc) loadClaimPhotos(lc.getAttribute("data-cno")); return; }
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
    saveLocalCatalog({items: {}, updatedAt: Date.now()});
    queueCatalogSave(function(d){ d.items = {}; });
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
    if (t.matches("[data-business-price]")){
      saveBusinessPriceField(t);
      return;
    }
    if (t.matches("[data-member-price]")){ if (!isStaff()) MemberAdmin.savePrice(t); return; }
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
    if (e.key === ALARM_KEY){ if (mergeAlarmAck()) alarmSync(); return; }
    if (e.key === ORDERS_KEY){ state.orders = readOrders(); if (state.tab === "orders") renderOrders(); checkNewOrders(state.orders); }
    else if (e.key === CATALOG_KEY){ state.catalog = readCatalog().items; if (state.tab === "products") renderProducts(); renderOrders(); }
  });
}

function refreshPickupDepositBadges(){
  var now = Date.now();
  document.querySelectorAll("[data-pickup-deposit-due]").forEach(function(el){
    var due = Number(el.getAttribute("data-pickup-deposit-due"));
    if (due && now >= due) el.textContent = "⏳ 입금기한 지남 · 통장 확인 필요";
  });
}

function init(){
  state.catalog = readCatalog().items;
  state.orders = readOrders();
  try { localStorage.removeItem(CLAIM_KEY); } catch(ignore){}
  state.claims = [];
  alarmRead();
  tick();
  setInterval(tick, 30000);
  setInterval(refreshPickupDepositBadges, 15000);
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
var ROLE = "none";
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
/* 조회 전용. 관리자 주문 목록이나 입금 확인에서 발급 API를 호출하지 않는다. */
function receiptReportAccess(){
  var box = $("#bankReceiptBox"), rows = $("#bankReceiptRows");
  if (!box || !rows) return;
  box.hidden = ROLE !== "admin";
  box.open = false;
  rows.textContent = "";
  var stamp = 0;
  function reload(){
    if (ROLE !== "admin" || !box.open || box.hidden) return;
    var call = ++stamp;
    rows.textContent = "내역을 확인하고 있어요.";
    sbRpc("bank_receipt_report", {}, 8000).then(function(report){
      if (call !== stamp || ROLE !== "admin" || box.hidden) return;
      var cut = report.starts && new Date(report.starts);
      var lines = [!report.enabled ? "자동 발급 꺼짐 · 기존 발급 방식 유지" :
        (cut.toLocaleString("ko-KR", {timeZone:"Asia/Seoul", hour12:false}) + " (한국시간) 이후 접수한 주문부터 적용")];
      if (report.enabled && !report.ready) lines.push("토스 연결 확인 필요 · 대기 건을 중복 발급하지 마세요.");
      if (report.enabled && cut && Date.now() >= cut.getTime()) lines.push("총액이 실제로 입금된 경우에만 입금 확인을 눌러 주세요. 자동 처리 건은 포스에서 또 발급하지 마세요.");
      lines.push("신청 건만 자동 처리합니다. 입금 해제만으로 취소되지 않아요. 환불은 실제 송금 완료 기록을 확인하세요.");
      if (report.enabled) lines.push("전환 전 주문은 입금 확인이 늦어도 기존 방식으로 처리하세요. 1월 9일 전 구버전 주문서 신청 건은 별도 확인이 필요합니다.");
      var label = {READY:"대기", SENDING:"처리 중", IN_PROGRESS:"토스 접수", DONE:"완료", UNKNOWN:"결과 조회 중", REVIEW:"확인 필요"};
      var why = {MANUAL:"구버전 신청 · 매장 발급 확인", IDENTITY:"신청 번호 확인", NO_REQUEST:"미신청 · 별도 검토", MISSING:"접수 누락 확인", SOURCE:"입금 확인 경로", CHANGED:"주문 변경", ORDER_CHECK:"주문 상태", REFUND_CHECK:"환불 확인", TIMEOUT_REVIEW:"토스 결과 대조"};
      lines.push("최근 내역 (최대 100건)");
      (report.rows || []).forEach(function(r){
        lines.push([r.oid, r.refund ? "취소" : "발급", r.amount ? money(r.amount) : "",
          label[r.state] || "확인 필요", why[r.reason] || r.reason || ""].filter(Boolean).join(" · "));
        if (r.ref && r.state !== "DONE") lines.push("토스 주문번호 " + r.ref);
      });
      if (!report.rows || !report.rows.length) lines.push("내역 없음");
      rows.textContent = lines.join("\n");
    }).catch(function(){
      if (call === stamp && ROLE === "admin" && !box.hidden) rows.textContent = "조회 실패 · 재발급 전에 토스 내역을 확인해 주세요.";
    });
  }
  box.ontoggle = reload;
  $("#bankReceiptRefresh").onclick = reload;
}
function applyRole(){
  ROLE = detectRole();
  receiptReportAccess();
  document.body.classList.toggle("staff", isStaff());
  var b = $("#staffBadge"); if (b) b.hidden = !isStaff();
  var sn = $(".staffnote"), an = $(".adminnote");
  if (sn) sn.hidden = !isStaff();
  if (an) an.hidden = isStaff();
  var st = $("#secTabBtn"); if (st) st.hidden = isStaff();     /* 보안 로그는 사장님 계정만 */
  var src = $("#snsTabBtn"); if (src) src.hidden = ROLE !== "admin" || !window.SnsReport;
  var stk = $("#stockTabBtn"); if (stk) stk.hidden = ROLE !== "admin" || !window.StockAdmin;
  if (ROLE === "admin") sbRpc("purchase_wait_status",{}).then(function(r){
    $("#waitTabBtn").hidden = ROLE !== "admin" || !r.enabled;
  }).catch(function(){});
  else $("#waitTabBtn").hidden = true;
  var pt = $("#pushTabBtn"); if (pt) pt.hidden = isStaff();    /* 푸시 알림도 사장님 계정만 */
  var mt = $("#memberTabBtn"); if (mt) mt.hidden = true;    /* 서버에 회원 기능이 있을 때만 MemberAdmin.mount 가 보여 준다 */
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
  var receipts = $("#bankReceiptBox");
  if (receipts) { receipts.hidden = true; receipts.open = false; $("#bankReceiptRows").textContent = ""; }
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
  ROLE = "none";
  if (window.SnsReport) window.SnsReport.close();
  customerBlocks.rows = null;
  customerBlocks.phones = "";
  renderBlockedBox();
  hideSensitiveClaim();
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
  if (ROLE === "admin" && typeof Business !== "undefined") {
    Business.mountAdmin(function(){
      document.querySelectorAll("#prodList [data-business-price]").forEach(syncBusinessPriceField);
    });
  }
  if (ROLE === "admin") MemberAdmin.mount(MemberAdmin.sync);
  unlockApp();
  if (ROLE === "admin" && typeof ClaimPhotos !== "undefined") ClaimPhotos.mount();   /* 처리 끝난 접수 사진 지우기 */
  PurchaseWaitAdmin.bind();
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

