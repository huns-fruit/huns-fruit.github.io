/* 사장님 화면: 회원, 회원가, 문자 보내기 (2026-12-26). 권한, 야간, 한도, 동의는 서버가 다시 확인한다. */
const MemberAdmin = (() => {
  const SMS_URL = SB_URL + "/functions/v1/member-sms";
  let home = null, sms = {ready:false}, quote = null, bound = false, quoteTimer = 0, busy = false, offset = 0, onPrices = () => {};
  const $id = (id) => document.getElementById(id);
  const rpc = (fn, args) => sbRpc(fn, args || {}, 10000);
  const phone = (v) => String(v || "").replace(/^(\d{3})(\d{3,4})(\d{4})$/, "$1-$2-$3");
  const when = (v) => new Date(v).toLocaleString("ko-KR", {timeZone:"Asia/Seoul", month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit", hourCycle:"h23"});
  const edge = async (body) => (await fetch(SMS_URL, {method:"POST", body:JSON.stringify(body),
    headers:{"Content-Type":"application/json", apikey:SB_KEY, Authorization:"Bearer " + (sbToken || "")}})).json();
  const bar = (t) => { $id("maMsg").textContent = t || ""; $id("maMsg").hidden = !t; };

  async function mount(ready){          /* 로그인 직후: 상품 화면의 회원가 칸을 채운다 */
    onPrices = ready || onPrices;
    try { home = await rpc("member_admin_home"); $id("memberTabBtn").hidden = !home; onPrices(); } catch { home = null; }
  }
  async function load(){
    try { home = await rpc("member_admin_home"); bar(""); }
    catch { bar("회원 기능이 서버에 아직 없거나 연결이 끊겼어요."); return; }
    try { sms = await edge({action:"status"}); } catch { sms = {ready:false}; }
    draw(); onPrices(); requote(); list();
  }
  function draw(){
    const cell = (n, t) => '<div class="sum"><b>' + n + '</b><span>' + t + '</span></div>';
    $id("maSums").innerHTML = cell(money(home.members) + "명", "회원") + cell(money(home.week) + "명", "최근 7일 가입") + cell(money(home.ad) + "명", "문자 동의") + cell(money(home.month) + "원", "이번 달 문자값");
    $id("maOn").textContent = home.enabled ? "회원 기능 끄기" : "회원 기능 켜기";
    $id("maState").textContent = (home.enabled ? "손님 화면에 회원가입과 회원가가 보여요." : "꺼져 있어요. 손님 화면은 그대로예요.")
      + (sms.ready ? " 문자 보내는 번호 " + phone(sms.sender) : " 문자 업체가 아직 연결되지 않아 인증번호와 문자를 보낼 수 없어요.");
    if (document.activeElement?.closest("#maSettings") == null) {
      $id("maOptout").value = home.optout || ""; $id("maTestPhone").value = home.testPhone || ""; $id("maLimit").value = home.limit;
    }
    const pick = $id("maPick"), keep = pick.value;
    pick.innerHTML = '<option value="">상품을 고르면 이름과 가격이 들어가요</option>' + PRODUCTS.filter((p) => !isSold(p) && productAvailable(p)).map((p) => '<option value="' + esc(p.id) + '">' + esc(line(p)) + '</option>').join("");
    pick.value = keep;
    const st = {queued:"대기", scheduled:"예약", sending:"보내는 중", done:"보냄", failed:"실패", canceled:"취소"};
    $id("maSends").innerHTML = home.sends.length ? home.sends.map((s) => '<article class="phrow"><b>' + st[s.status] + (s.target === "test" ? " (나에게 시험)" : "") + '</b> ' + when(s.scheduled_at || s.created_at)
      + '<p class="ma-body">' + esc(s.body) + '</p><p class="secnote">' + (["done", "failed"].includes(s.status)
        ? "문자 업체 접수 " + s.accepted + "명, 실패 " + s.failed + "명" + (s.unknown ? ", 확인 필요 " + s.unknown + "명" : "") + ", 약 " + money((s.accepted + s.unknown) * s.unit_price) + "원" : "예상 " + s.planned + "명, 약 " + money(s.planned * s.unit_price) + "원")
      + (s.error ? "<br>" + esc(s.error) : "") + '</p>' + (["queued", "scheduled"].includes(s.status) ? '<button type="button" class="ghost" data-ma-cancel="' + s.id + '">취소</button>' : "") + '</article>').join("") : '<p class="secnote">보낸 문자가 없어요.</p>';
  }
  /* 지금 손님이 보는 가격. 회원가가 있으면 회원가를 쓴다 */
  function line(p){
    const sale = timedSaleOf(p), regular = p.opts ? Math.min(...p.opts.map((o, i) => productAvailable(o) ? effPrice(p, i) : Infinity)) : sale ? sale.price : effPrice(p, 0);
    const v = home?.prices[p.id], special = !p.opts && v < regular && v * 2 >= regular;
    const pickup = !p.opts && !special ? pickupPriceOf(p, ov(p.id), 0, regular) : null;
    return p.name + " " + p.unit + " " + (special ? "회원가 " + money(v) : pickup !== null ? "포장 " + money(pickup) : money(regular)) + "원" + (p.opts ? "부터" : "");
  }
  const audience = () => $id("maAudience").value, skip = () => $id("maSkip").checked;
  function requote(){
    clearTimeout(quoteTimer);
    quote = null; $id("maCost").textContent = "계산 중…";
    quoteTimer = setTimeout(async () => {
      try {
        const q = quote = await rpc("sms_admin_quote", {p_body:$id("maBody").value, p_audience:audience(), p_skip_push:skip()});
        $id("maPreview").textContent = q.text;
        $id("maCost").textContent = "받는 회원 " + money(q.people) + "명 × " + q.unit + "원 = 약 " + money(q.cost) + "원 (" + (q.kind === "SMS" ? "짧은 문자" : "긴 문자") + ", 이번 달 " + money(q.month) + "원 / 한도 " + money(q.limit) + "원)";
      } catch { $id("maCost").textContent = "인원과 금액을 계산하지 못했어요."; }
    }, 350);
  }
  async function send(target, reserve, force){
    if (busy) return;
    const body = $id("maBody").value.trim();
    if (!body) { toast("보낼 내용을 써 주세요"); return; }
    if (!sms.ready) { toast("문자 업체를 먼저 연결해 주세요"); return; }
    let at = null;
    if (reserve) { const d = new Date($id("maWhen").value + ":00+09:00"); if (isNaN(d)) { toast("예약 시간을 골라 주세요"); $id("maWhen").focus(); return; } at = d.toISOString(); }
    busy = true;
    try {
      const args = {p_body:body, p_audience:audience(), p_skip_push:skip()};
      const q = await rpc("sms_admin_quote", args);
      const head = target === "test" ? "내 번호 " + phone(home.testPhone) + "로 시험 문자 1통을 보낼까요?"
        : "회원 " + q.people + "명에게 " + (reserve ? when(at) + "에 보내도록 예약할까요?" : "지금 보낼까요? 보낸 문자는 되돌릴 수 없어요.");
      if (!force && !window.confirm(head + "\n예상 금액 약 " + money(target === "test" ? q.unit : q.cost) + "원\n\n" + q.text)) return;
      const r = await rpc("sms_admin_create", {...args, p_target:target, p_when:at, p_force:!!force});
      if (!r.ok) {
        if (r.code === "duplicate" && window.confirm(r.msg + "\n그래도 한 번 더 보낼까요?")) { busy = false; return await send(target, reserve, true); }
        if (r.code !== "duplicate") window.alert(r.msg);
        return;
      }
      if (reserve) { toast("예약했어요"); return; }
      toast("보내는 중이에요");
      const done = await edge({action:"send", id:r.id});
      if (!done.ok) window.alert(done.msg || "문자를 보내지 못했어요. 아래 보낸 문자를 확인해 주세요.");
      else if (!done.result.accepted) window.alert("문자가 나가지 않았어요. " + (done.result.error || ""));
      else toast(done.result.accepted + "명에게 보냈어요");
    } catch { window.alert("보냈는지 확인하지 못했어요. 다시 누르기 전에 아래 '보낸 문자'를 확인해 주세요."); }
    finally { busy = false; load(); }
  }
  async function list(){
    const box = $id("maList");
    try {
      const rows = await rpc("member_admin_list", {p_offset:offset, p_q:$id("maQ").value});
      box.innerHTML = rows.length ? rows.slice(0, 30).map((m) => '<article class="phrow"><b>' + esc(m.name) + '</b> ' + esc(m.phone)
        + '<p class="secnote">주문 ' + m.orders + '번, ' + money(m.spent) + '원' + (m.lastOrder ? ', 마지막 ' + when(m.lastOrder) : '') + '<br>문자 ' + (m.ad ? "동의" : "동의 안 함") + ', 가입 ' + when(m.since) + '</p>'
        + (m.ad ? '<button type="button" class="ghost" data-ma-off="' + m.id + '">문자 수신거부 처리</button>' : '') + '</article>').join("") : '<p class="secnote">회원이 없어요.</p>';
      $id("maPrev").disabled = !offset; $id("maNext").disabled = rows.length <= 30;
    } catch { box.textContent = "회원 목록을 불러오지 못했어요."; }
  }
  async function save(p, ok){
    try { const r = await rpc("member_admin_settings", {p}); toast(r.ok ? ok : r.msg); if (r.ok) await load(); } catch { toast("저장하지 못했어요"); }
  }
  function bind(){
    if (bound) return; bound = true;
    $id("maOn").onclick = () => {
      if (!home) return;
      if (!home.enabled && !sms.ready) { window.alert("문자 업체를 먼저 연결해야 인증번호를 보낼 수 있어요."); return; }
      if (window.confirm(home.enabled ? "회원 기능을 끌까요? 회원도 일반 가격으로 주문하게 돼요." : "손님 화면에 회원가입과 회원가를 보이게 할까요?")) save({enabled:!home.enabled}, home.enabled ? "껐어요" : "켰어요");
    };
    $id("maPick").onchange = (e) => {
      const p = byId(e.target.value); if (!p) return;
      const t = $id("maBody"); t.value = (t.value.trim() ? t.value.trimEnd() + "\n" : "") + line(p); e.target.value = ""; requote();
    };
    $id("maBody").oninput = $id("maAudience").onchange = $id("maSkip").onchange = requote;
    $id("maTest").onclick = () => send("test"); $id("maReserve").onclick = () => send("all", true); $id("maSend").onclick = () => send("all");
    $id("maSettings").onsubmit = (e) => { e.preventDefault(); save({optout:$id("maOptout").value, testPhone:$id("maTestPhone").value, limit:$id("maLimit").value}, "저장했어요"); };
    $id("maSearch").onsubmit = (e) => { e.preventDefault(); offset = 0; list(); };
    $id("maPrev").onclick = () => { offset = Math.max(0, offset - 30); list(); }; $id("maNext").onclick = () => { offset += 30; list(); };
    $id("tabMembers").addEventListener("click", async (e) => {
      const c = e.target.closest("[data-ma-cancel]"), o = e.target.closest("[data-ma-off]");
      try {
        if (c && window.confirm("이 문자를 취소할까요?")) { const r = await rpc("sms_admin_cancel", {p_id:Number(c.dataset.maCancel)}); toast(r.ok ? "취소했어요" : "이미 보냈거나 취소된 문자예요"); load(); }
        if (o && window.confirm("이 회원에게 광고 문자를 더 보내지 않을까요?")) { await rpc("member_admin_ad_off", {p_id:o.dataset.maOff}); toast("수신거부로 바꿨어요"); load(); }
      } catch { toast("처리하지 못했어요"); }
    });
  }
  function open(){ bind(); load(); }

  /* ── 상품 화면의 회원가 칸 ── */
  function field(p){
    return '<span class="pfield"' + (home ? '' : ' hidden') + '><label>회원가</label><input type="number" inputmode="numeric" min="100" max="10000000" data-member-price="' + p.id
      + '" value="' + (home?.prices[p.id] ?? "") + '" placeholder="없음" aria-label="' + esc(p.name) + ' 회원가"><em>원</em></span>';
  }
  function sync(){
    document.querySelectorAll("#prodList [data-member-price]").forEach((i) => { i.parentElement.hidden = !home; if (home && i !== document.activeElement) i.value = home.prices[i.dataset.memberPrice] ?? ""; });
  }
  async function savePrice(input){
    const p = byId(input.dataset.memberPrice), old = home?.prices[p.id] ?? null, v = input.value === "" ? null : Number(input.value);
    if (!home || v === old) return;
    const sale = timedSaleOf(p), regular = sale ? sale.price : effPrice(p, 0);
    if (v !== null && (!Number.isSafeInteger(v) || v < 100 || v >= regular || v * 2 < regular)) {
      toast("회원가는 지금 가격 " + money(regular) + "원보다 싸고, 절반보다는 비싸야 해요"); input.value = old ?? ""; return;
    }
    input.disabled = true;
    try {
      await rpc("member_admin_price", {p_product:p.id, p_price:v});
      if (v === null) delete home.prices[p.id]; else home.prices[p.id] = v;
      toast(v === null ? p.name + " 회원가를 없앴어요" : p.name + " 회원가 " + money(v) + "원");
    } catch { toast("회원가를 저장하지 못했어요"); input.value = old ?? ""; }
    input.disabled = false;
  }
  return {mount, open, field, sync, savePrice};
})();
