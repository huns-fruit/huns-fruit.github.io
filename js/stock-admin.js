/* 휴대폰 재고 적기 (사장님 계정만). 적은 것은 서버 쪽지함에 넣고, 집 컴퓨터 판매관리 프로그램이 1분마다 가져가 계산한다. */
(function () {
  "use strict";
  const by = id => document.getElementById(id), html = v => String(v ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
  const WORD = {count: "다시 센 개수", in: "입고", waste: "버림", new: "새 상품"}, STATE = {ok: "있음", low: "얼마 안 남음", none: "없음", check: "다시 세기"};
  const time = v => new Date(v).toLocaleString("ko-KR", {timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
  const price = n => Number(n).toLocaleString("ko-KR") + "원";
  let view = null, form = null, timer = null, shown = false, loading = null;

  function load() {
    if (loading) return loading;
    by("stockStatus").textContent = view ? "" : "불러오는 중이에요.";
    return loading = sbRpc("stock_phone", {p_action: "view", p: {}}, 15000).then(v => { view = v; render(); }).catch(e => {
      by("stockStatus").textContent = e.status === 404 ? "아직 준비 중이에요." : "재고를 불러오지 못했어요. 인터넷을 확인하고 새로고침해 주세요.";
    }).finally(() => { loading = null; plan(); });
  }
  /* 반영을 기다리는 기록이 있을 때만 다시 확인한다. 평소에는 저절로 조회하지 않아 서버 사용량을 아낀다 */
  function plan() {
    clearTimeout(timer);
    if (shown && !document.hidden && view && view.inbox.some(m => !m.done)) timer = setTimeout(load, 20000);
  }
  function render() {
    if (form || !view) return;                                     // 적는 중에는 화면을 바꾸지 않는다
    const doc = view.doc, wait = view.inbox.filter(m => !m.done), late = !view.seen || Date.parse(view.now) - Date.parse(view.seen) > 300000;
    by("stockStatus").textContent = !doc ? "집 컴퓨터의 판매관리 프로그램이 아직 연결되지 않았어요." : late ? "집 컴퓨터가 꺼져 있는 것 같아요. 마지막 연결 " + time(view.seen) + ". 지금 적어 두면 켜졌을 때 반영돼요." : time(view.seen) + " 기준";
    by("stockStatus").classList.toggle("warn", late);
    by("stockAdd").hidden = !doc;
    by("stockList").innerHTML = !doc ? "" : (doc.items.length ? "" : '<p class="stk-empty">아직 적은 재고가 없어요. 아래에서 한 가지만 먼저 적어 보세요.</p>') + doc.items.map(i => {
      const mine = wait.filter(m => m.body.id === i.id);
      return `<article class="stk-item" data-id="${Number(i.id)}"><div class="stk-top"><b>${html(i.name)}</b><strong>${Math.max(0, Number(i.left))}개</strong></div>
        <p><span class="stk-${html(i.state)}">${STATE[i.state] || ""}</span> · 오늘 매장 ${Number(i.pos)}개, 소매몰 ${Number(i.shop)}개</p>
        ${mine.map(m => `<p class="stk-wait">${WORD[m.body.kind]} ${Number(m.body.qty)}개, 반영 기다리는 중</p>`).join("")}
        <div class="stk-btns"><button type="button" data-stk="in">입고</button><button type="button" data-stk="count">다시 세기</button><button type="button" data-stk="waste">버림</button></div></article>`;
    }).join("") + (doc.loose ? `<p class="stk-empty">어떤 상품인지 골라야 하는 매장 판매가 ${Number(doc.loose)}개 있어요. 집 컴퓨터의 재고 화면에서 골라 주세요.</p>` : "");
    by("stockLog").innerHTML = view.inbox.map(m => `<li>${time(m.at)} · ${html(m.body.name || (doc && doc.items.find(i => i.id === m.body.id) || {}).name || "상품")} ${WORD[m.body.kind]} ${Number(m.body.qty)}개 · <b class="${m.error ? "bad" : ""}">${m.error ? "반영 못 함: " + html(m.error) : m.done ? "반영됨" : "기다리는 중"}</b></li>`).join("");
    by("stockLogBox").hidden = !view.inbox.length;
  }
  function shut() { if (form) form.el.remove(); form = null; by("stockAdd").hidden = !view || !view.doc; render(); }
  function show(el, at) {
    if (form) form.el.remove();
    form = {el, id: crypto.randomUUID()};                          // 같은 양식을 다시 보내도 서버에 한 번만 남는다
    at.append(el); by("stockAdd").hidden = true;
    el.querySelector("[data-stk=close]").onclick = shut; el.onsubmit = send;
    el.addEventListener("input", () => { el.querySelector(".stk-err").textContent = ""; });
  }
  const foot = '<p class="stk-err" role="alert"></p><div class="stk-btns"><button type="submit" class="stk-save">저장</button><button type="button" data-stk="close">닫기</button></div>';
  function openMove(card, kind) {
    const el = document.createElement("form"); el.className = "stk-form"; el.noValidate = true; el.dataset.kind = kind; el.dataset.id = card.dataset.id;
    el.innerHTML = `<label>${{in: "새로 들어온 개수", count: "지금 있는 개수", waste: "버린 개수"}[kind]}<input name="qty" inputmode="numeric" autocomplete="off" maxlength="6"></label>${kind === "count" ? "<p>주문이 들어와 따로 빼 둔 것은 빼고 세어 주세요.</p>" : ""}${foot}`;
    show(el, card); el.qty.focus();
  }
  function openNew() {
    const d = view.doc, el = document.createElement("form"); el.className = "stk-form stk-item"; el.noValidate = true; el.dataset.kind = "new";
    el.innerHTML = `<label>계산대에 찍는 상품<select name="pos"><option value="">소매몰에서만 팔아요</option>${d.pos.map(p => `<option value="${html(p.ext)}">${html(p.name)}</option>`).join("")}</select></label>
      <label>재고 이름<input name="name" placeholder="예: 샤인머스켓 2kg" maxlength="60" autocomplete="off"></label>
      <div class="stk-price" hidden><label>매장 판매 가격<input name="prices" placeholder="예: 7900" autocomplete="off" maxlength="80"></label><p>가격이 여러 개면 빈칸으로 띄워 적습니다.</p><div class="stk-seen"></div></div>
      <label>지금 있는 개수<input name="qty" inputmode="numeric" autocomplete="off" maxlength="6"></label>
      <fieldset><legend>소매몰에서 파는 같은 상품</legend><input type="search" name="find" placeholder="소매몰 상품 찾기" aria-label="소매몰 상품 찾기"><div class="stk-shop">${d.shop.map(s => `<label data-g="${html(s.g ?? "")}"><input type="checkbox" name="links" value="${html(s.ext)}"><span>${html(s.name)} <small>${html(s.spec)}</small></span></label>`).join("")}</div></fieldset>${foot}`;
    const find = () => { const q = el.find.value.trim(), g = String((d.pos.find(p => p.ext === el.pos.value) || {}).g ?? ""); el.querySelectorAll(".stk-shop label").forEach(l => { l.hidden = !l.querySelector("input").checked && (q ? !l.textContent.includes(q) : !!g && l.dataset.g !== g); }); };
    el.pos.onchange = () => {
      el.querySelector(".stk-price").hidden = !el.pos.value; const l = d.seen[el.pos.value] || [];
      el.querySelector(".stk-seen").innerHTML = l.length ? "<small>최근 3일 계산대에 찍힌 가격</small>" + l.map(([p, q]) => `<button type="button" data-price="${Number(p)}">${price(p)} · ${Number(q)}개</button>`).join("") : ""; find();
    };
    el.find.oninput = find;
    el.addEventListener("click", e => { const b = e.target.closest("[data-price]"); if (!b) return; const l = el.prices.value.split(/\s+/).filter(Boolean); if (!l.includes(b.dataset.price)) el.prices.value = [...l, b.dataset.price].join(" "); });
    show(el, by("stockNew"));
  }
  async function send(e) {
    e.preventDefault();
    const el = e.target, kind = el.dataset.kind, qty = el.qty.value.trim(), err = el.querySelector(".stk-err"), btn = el.querySelector(".stk-save"), stop = m => { err.textContent = m; };
    if (!/^\d{1,6}$/.test(qty) || (kind !== "count" && kind !== "new" && !Number(qty))) return stop("개수를 숫자로 넣어 주세요.");
    const body = {kind, qty: Number(qty)};
    if (kind !== "new") body.id = Number(el.dataset.id);
    else {
      Object.assign(body, {name: el.name.value.trim(), pos: el.pos.value, prices: el.pos.value ? el.prices.value.trim() : "", links: [...el.querySelectorAll("[name=links]:checked")].map(x => x.value)});
      if (!body.name) return stop("재고 이름을 넣어 주세요.");
      if (view.doc.items.some(i => i.name === body.name)) return stop("같은 이름의 재고가 이미 있어요.");
      if (body.pos && !/\d/.test(body.prices)) return stop("매장 판매 가격을 넣어 주세요. 가격으로 규격을 구분해요.");
      if (!body.pos && !body.links.length) return stop("계산대 상품이나 소매몰 상품을 하나는 골라 주세요.");
    }
    btn.disabled = true; err.textContent = "";
    try { await sbRpc("stock_phone", {p_action: "add", p: {id: form.id, body}}, 15000); }
    catch { btn.disabled = false; return stop("저장하지 못했어요. 인터넷을 확인하고 저장을 다시 눌러 주세요. 두 번 적히지 않아요."); }
    shut(); toast("적었어요. 1~2분 안에 반영돼요"); await loading; load();
  }
  function open() {
    if (ROLE !== "admin") return;
    if (!shown) {
      by("stockRefresh").onclick = load; by("stockAdd").onclick = openNew;
      by("stockList").onclick = e => { const b = e.target.closest("[data-stk]"); if (b && b.dataset.stk !== "close") openMove(b.closest("article"), b.dataset.stk); };
      document.addEventListener("visibilitychange", () => { if (!document.hidden && shown) load(); });
    }
    shown = true; load();
  }
  function close() { shown = false; clearTimeout(timer); if (form) shut(); }
  window.StockAdmin = Object.freeze({open, close});
})();
