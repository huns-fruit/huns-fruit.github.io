/* 사장님 화면에서만 실행. 기존 주문 조회 권한으로 필요한 값만 읽는다. */
(function () {
  "use strict";
  const source = window.HunineSource;
  if (!source) return;
  const by = id => document.getElementById(id);
  const won = n => n.toLocaleString("ko-KR") + "원";
  const fields = [
    "id","status","data->snsSource","data->total","data->paid","data->paidBy",
    "approval:data->pg->approvedAt","cardAmount:data->pg->amount",
    "cardStatus:data->pg->status","balance:data->pg->balanceAmount",
    "refundStatus:data->refund->status","remaining:data->refund->balanceAmount",
    "refundAt:data->refund->at","refundAmount:data->refund->amount"
  ].join(",");
  let revision = 0, bound = false;
  function label(value) {
    const s = source.parse(value);
    return s.label + (s.via === "link" ? " · 홍보 링크" : s.via === "ref" ? " · 이전 사이트" : "");
  }
  function amount(n) {
    return (typeof n === "number" || typeof n === "string") && /^\d+$/.test(String(n))
      && Number.isSafeInteger(Number(n)) ? Number(n) : null;
  }
  function classify(r) {
    const flags = [r.status, r.cardStatus, r.refundStatus].map(v => String(v || "").toLowerCase());
    if (flags.some(s => ["canceled","cancelled","refunded","void"].includes(s))) return {kind:"canceled"};
    const total = amount(r.total);
    const partial = flags.some(s => ["partial_canceled","partially_refunded","partial"].includes(s));
    const refund = partial || r.refundStatus != null || r.refundAt != null || r.refundAmount != null || r.remaining != null;
    // 주문 접수·배달 완료는 결제 증빙이 아니다. 승인 표시가 불완전하면 확인 대상으로 남긴다.
    if (r.paid !== true) {
      return {kind:refund || r.approval || r.cardAmount != null || r.paidBy === "card" ? "review" : "waiting"};
    }
    if (!total || (r.cardAmount != null && amount(r.cardAmount) !== total)) return {kind:"review"};
    if (r.cardStatus && !["done","partial_canceled","partially_refunded","partial"].includes(flags[1])) return {kind:"review"};
    if (r.refundStatus && !["done","partial_canceled","partially_refunded","partial"].includes(flags[2])) return {kind:"review"};
    if (refund || r.balance != null) {
      // 한 번의 취소액으로 누적 환불액을 추정하지 않는다.
      const left = amount(r.remaining ?? r.balance);
      if (left == null || left > total || (refund && left === total)
          || (r.balance != null && r.remaining != null && left !== amount(r.balance))) return {kind:"review"};
      if (left === 0) return {kind:"canceled"};
      if (left < total) return {kind:"partial", net:left};
    }
    return {kind:"paid", net:total};
  }
  function bucket(label) {
    return {label, orders:0, paid:0, net:0, waiting:0, canceled:0, review:0, partial:0, links:0};
  }
  function aggregate(rows) {
    const seen = new Set(), groups = new Map(), all = bucket("전체");
    let known = 0;
    for (const row of rows) {
      if (!row.id) throw Error("missing order");
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const s = source.parse(row.snsSource), payment = classify(row);
      if (!groups.has(s.code)) groups.set(s.code, bucket(s.label));
      if (s.via && payment.net > 0) known++;
      for (const b of [groups.get(s.code), all]) {
        b.orders++;
        if (payment.net > 0) {
          b.paid++;
          b.net += payment.net;
          if (payment.kind === "partial") b.partial++;
          if (s.via === "link") b.links++;
        } else b[payment.kind]++;
      }
    }
    const list = Array.from(groups.values()).sort((a,b) => b.net - a.net || b.paid - a.paid);
    return {all, known, list};
  }
  function range(from, to) {
    const start = new Date(from + "T00:00:00+09:00").getTime();
    const end = new Date(to + "T00:00:00+09:00").getTime() + 86400000;
    if (!Number.isFinite(end-start) || start >= end || end-start > 31*86400000 || to > historyDate(0)) return null;
    return "&created_at=gte." + encodeURIComponent(new Date(start).toISOString())
      + "&created_at=lt." + encodeURIComponent(new Date(end).toISOString());
  }
  async function load(filter, active) {
    // 오늘 주문 화면의 건수 제한과 로컬 주문을 사용하지 않는다.
    const path = "retail_orders?select=" + fields + filter
      + "&data->>mode=in.(delivery,pickup)&order=created_at.asc,id.asc&limit=100&offset=";
    const rows = [];
    while (active()) {
      const page = await sbCallBounded(path + rows.length, {}, 12000);
      if (!Array.isArray(page)) throw Error("invalid response");
      rows.push(...page);
      if (page.length < 100) return aggregate(rows);
    }
  }
  function add(parent, tag, text, cls) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    parent.appendChild(el);
    return el;
  }
  function render({all, known, list}) {
    const out = by("snsResults");
    out.textContent = "";
    if (!all.orders) { add(out,"p","이 기간에 접수된 배달·포장 주문이 없어요."); return; }
    const summary = add(out,"div","","sns-total");
    add(summary,"span","결제 확인 금액 · " + all.paid + "건");
    add(summary,"strong",won(all.net));
    add(summary,"p","토스나 계좌로 직접 환불한 금액은 이 합계에서 빠지지 않았어요.","sns-notice");
    add(summary,"p","결제 " + all.paid + "건 중 출처 확인 " + known + "건");
    add(summary,"p","접수 " + all.orders + "건 · 미입금 " + all.waiting + "건 · 취소·전액 환불 " + all.canceled + "건");
    if (all.review) add(summary,"p","결제·환불 확인 필요 " + all.review + "건은 합계에서 제외했어요.","sns-notice");
    if (all.partial) add(summary,"p","부분 환불 " + all.partial + "건의 남은 결제액을 포함했어요.");
    for (const b of list) {
      const row = add(out,"details","","sns-row");
      const title = add(row,"summary","");
      add(title,"b",b.label);
      add(title,"span","결제 " + b.paid + "건");
      add(title,"strong",won(b.net));
      add(row,"p","주문 " + b.orders + "건 · 미입금 " + b.waiting + "건 · 취소·전액 환불 " + b.canceled + "건");
      if (b.paid) add(row,"p","평균 결제액 " + won(Math.round(b.net/b.paid)) + " · 부분 환불 " + b.partial + "건");
      if (b.review) add(row,"p","결제·환불 확인 필요 " + b.review + "건","sns-notice");
      if (b.label === "기록 없음") add(row,"p","기능 적용 전 주문이나 기록이 없는 이전 화면 주문이에요.");
      else if (b.label === "출처 미확인") add(row,"p","주소를 직접 입력했거나, 앱에서 출처를 숨겼거나, 분류 목록에 없는 사이트에서 들어온 주문이에요.");
      else if (b.paid) add(row,"p","홍보 링크 " + b.links + "건 · 이전 사이트 " + (b.paid-b.links) + "건");
    }
  }
  async function search() {
    if (ROLE !== "admin") return;
    const token = ++revision;
    const active = () => token === revision && ROLE === "admin";
    const status = by("snsStatus"), from = by("snsFrom").value, to = by("snsTo").value;
    const filter = range(from,to);
    by("snsResults").textContent = "";
    if (!filter) { status.textContent = "오늘까지 최대 31일로 날짜를 선택해 주세요."; return; }
    status.textContent = "주문과 결제 상태를 확인하고 있어요.";
    try {
      const result = await load(filter,active);
      if (!active()) return;
      render(result);
      status.textContent = from + (from === to ? "" : " ~ " + to) + " 접수분 · " +
        new Date().toLocaleTimeString("ko-KR",{timeZone:"Asia/Seoul",hour:"2-digit",minute:"2-digit"}) + " 확인";
    } catch {
      if (!active()) return;
      by("snsResults").textContent = "";
      status.textContent = "통계를 불러오지 못했어요. 다시 조회해 주세요.";
    }
  }
  function period(n) {
    const today = historyDate(0);
    by("snsFrom").max = by("snsTo").max = today;
    by("snsFrom").value = historyDate(n > 1 ? n-1 : n);
    by("snsTo").value = n === 1 ? historyDate(1) : today;
    for (const b of by("snsPeriods").querySelectorAll("button")) b.setAttribute("aria-pressed",String(Number(b.dataset.period) === n));
    return search();
  }
  function mountLinks() {
    for (const code of ["naverblog","navercafe","soso","naverplace","band","instagram","youtube","kakao","facebook","qr"]) {
      const row = add(by("snsLinks"),"div","");
      const name = source.parse("link:" + code).label;
      const input = add(row,"input","");
      input.readOnly = true;
      input.value = "https://wonjuhunine.com/?utm_source=" + code;
      input.setAttribute("aria-label", name + " 홍보 링크");
      const btn = add(row,"button",name + " 복사");
      btn.type = "button";
      btn.onclick = async () => {
        try { await navigator.clipboard.writeText(input.value); btn.textContent = "복사했어요"; }
        catch { input.select(); btn.textContent = "직접 복사"; }
        setTimeout(() => { btn.textContent = name + " 복사"; }, 2000);
      };
    }
  }
  function open() {
    if (ROLE !== "admin") return;
    by("snsNotice").textContent = source.notice
      ? "유입 기록 시작일 " + source.notice.effective + " 00시 · 한국 시간"
      : "유입 기록은 아직 시작하지 않았어요. 공지 전 주문은 기록 없음으로 표시돼요.";
    if (!bound) {
      by("snsForm").onsubmit = e => { e.preventDefault(); search(); };
      by("snsForm").oninput = () => {
        for (const b of by("snsPeriods").querySelectorAll("button")) b.setAttribute("aria-pressed","false");
        close();
        by("snsStatus").textContent = "날짜를 선택한 뒤 조회를 눌러주세요.";
      };
      for (const b of by("snsPeriods").querySelectorAll("button")) b.onclick = () => period(Number(b.dataset.period));
      mountLinks();
      bound = true;
    }
    return period(0);
  }
  function close() {
    revision++;
    by("snsResults").textContent = "";
    by("snsStatus").textContent = "";
  }
  window.SnsReport = Object.freeze({open, close, label});
})();
