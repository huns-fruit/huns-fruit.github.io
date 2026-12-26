/* 회원 (2026-12-26): 전화번호 가입, 회원가, 내 정보. 서버: supabase/migrations/20261226160000_retail_members.sql
   서버에서 회원 기능을 켜기 전에는 화면에 아무것도 나오지 않고 가격도 그대로다. 회원가의 최종 확인은 항상 서버가 한다. */
const Member = (() => {
  const KEY = "hoonie_member_v1", SMS_URL = SB_URL + "/functions/v1/member-sms";
  let shop = {enabled:false, prices:{}}, token = null, me = null, redraw = () => {}, box = null, phone = "", ticket = "", resendAt = 0, timer = 0;
  try { token = localStorage.getItem(KEY); } catch {}
  const $id = (id) => document.getElementById(id);
  const rpc = (fn, args) => sbRpc(fn, args || {}, 7000);
  const setToken = (t) => {
    token = t || null; if (!token) me = null;
    try { token ? localStorage.setItem(KEY, token) : localStorage.removeItem(KEY); } catch {}
  };
  const on = () => shop.enabled && !!me;
  /* 회원이면 살 수 있는 가격. 서버 line_price 와 같은 규칙: 지금 가격보다 싸고, 절반보다 싸지 않을 때만 */
  function special(p, oi, regular){
    if (!shop.enabled || !p || p.opts || Number(oi || 0) !== 0) return null;
    const v = shop.prices[p.id];
    return Number.isSafeInteger(v) && v < regular && v * 2 >= regular ? v : null;
  }
  const price = (p, oi, regular) => on() ? (special(p, oi, regular) ?? regular) : regular;

  async function refresh(){
    const next = await rpc("member_shop");
    if (!next || typeof next.enabled !== "boolean") throw new Error("member_shop");
    shop = {enabled:next.enabled, prices:next.prices || {}};
    if (!shop.enabled) me = null;
    else if (token) {
      const r = await rpc("member_me", {p_token:token});
      if (r && r.ok) me = r; else if (r && r.code === "member_login") setToken(null);
    }
  }
  function drop(){ setToken(null); drawStrip(); redraw(); }
  function drawStrip(){
    const row = $id("memStrip"), b = $id("memBtn"), foot = $id("memPolicy");
    if (!row || !b) return;
    b.hidden = !shop.enabled;
    if (foot) foot.hidden = !shop.enabled;
    if (on()) b.innerHTML = "<b>" + esc(me.name) + "님</b><span>회원가로 보고 있어요</span>";
    else b.innerHTML = "<b>회원가입</b><span>전화번호로 가입하고 회원가로 사기</span>";
  }

  /* ── 손님 화면 조각 ── */
  function tag(p, regular){
    const v = special(p, 0, regular);
    if (v === null) return "";
    return on() ? '<p class="mem-on">회원가 적용</p>'
      : '<button type="button" class="mem-price" data-member-open>회원 <b>' + money(v) + '원</b></button>';
  }
  function cartCard(lines){
    if (!shop.enabled || on()) return "";
    const save = lines.reduce((s, l) => { const v = special(l.p, l.oi, l.regular); return s + (v === null ? 0 : (l.regular - v) * l.qty); }, 0);
    return save > 0 ? '<button type="button" class="mem-save" data-member-open><b>회원이면 ' + money(save) + '원 더 싸요</b><span>전화번호로 가입하고 바로 할인받기</span></button>' : "";
  }
  function fill(form){
    if (!on()) return;
    if (!form.name) form.name = me.name;
    if (!form.phone) form.phone = me.phone.replace(/^(\d{3})(\d{4})(\d{4})$/, "$1-$2-$3");
    if (!form.addr && me.last && me.last.addr) form.addr = me.last.addr;
  }

  /* ── 가입, 로그인, 내 정보 창 ── */
  function show(title, html){
    if (!box) {
      box = document.createElement("dialog");
      box.className = "member-dialog"; box.setAttribute("aria-labelledby", "memTitle");
      document.body.append(box);
      box.addEventListener("click", (e) => { if (e.target === box || e.target.closest("[data-mclose]")) box.close(); });
      box.addEventListener("close", () => clearInterval(timer));
    }
    clearInterval(timer);
    box.innerHTML = '<div class="shead"><b id="memTitle">' + title + '</b><button type="button" class="x" data-mclose aria-label="닫기">✕</button></div>'
      + '<div class="sbody">' + html + '<p class="mem-msg" id="memMsg" role="status"></p></div>';
    if (!box.open) box.showModal();
  }
  const say = (t) => { const m = $id("memMsg"); if (m) m.textContent = t || ""; };
  async function busy(button, action){
    const old = button.textContent;
    button.disabled = true; say("");
    try { await action(); }
    catch { say("연결이 잠깐 끊겼어요. 다시 눌러 주세요."); }
    finally { if (button.isConnected) { button.disabled = false; button.textContent = old; } }
  }
  function open(){ if (shop.enabled) on() ? viewMe() : viewPhone(); }
  function viewPhone(){
    show("회원가입 · 로그인", '<form id="memPhoneForm"><label for="memPhone">휴대폰번호</label>'
      + '<input id="memPhone" type="tel" inputmode="numeric" autocomplete="tel" maxlength="13" placeholder="010-0000-0000" value="' + esc(phone) + '" required>'
      + '<p class="mem-hint">비밀번호 없이 문자로 받은 번호만 넣으면 돼요.</p><button class="cta">인증번호 받기</button></form>');
    $id("memPhoneForm").onsubmit = (e) => { e.preventDefault(); phone = $id("memPhone").value.trim(); busy(e.submitter || e.target.querySelector(".cta"), sendCode); };
    $id("memPhone").focus();
  }
  async function sendCode(){
    if (!/^010\d{8}$/.test(phone.replace(/\D/g, ""))) { say("010으로 시작하는 번호를 확인해 주세요."); return; }
    const res = await fetch(SMS_URL, {method:"POST", headers:{"Content-Type":"application/json", apikey:SB_KEY},
      body:JSON.stringify({action:"code", phone}), signal:AbortSignal.timeout(25000)});
    const r = await res.json();
    if (!r.ok && r.code !== "wait") { say(r.msg || "인증번호를 보내지 못했어요. 잠시 뒤 다시 시도해 주세요."); return; }
    resendAt = Date.now() + 60000;
    viewCode(r.ok ? "" : r.msg);
  }
  function viewCode(note){
    show("인증번호 입력", '<form id="memCodeForm"><label for="memCode">' + esc(phone) + '로 보낸 번호 6자리</label>'
      + '<input id="memCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required>'
      + '<button class="cta">확인</button></form><div class="mem-row"><button type="button" id="memResend"></button><button type="button" id="memBack">번호 바꾸기</button></div>');
    say(note);
    const again = $id("memResend");
    const tick = () => { const s = Math.ceil((resendAt - Date.now()) / 1000); again.disabled = s > 0; again.textContent = s > 0 ? "다시 받기 (" + s + "초)" : "다시 받기"; };
    tick(); timer = setInterval(tick, 1000);
    again.onclick = () => busy(again, sendCode);
    $id("memBack").onclick = viewPhone;
    $id("memCodeForm").onsubmit = (e) => { e.preventDefault(); busy(e.submitter || e.target.querySelector(".cta"), async () => {
      const r = await rpc("member_verify", {p_phone:phone, p_code:$id("memCode").value.trim()});
      if (!r || !r.ok) { say((r && r.msg) || "다시 시도해 주세요."); return; }
      if (r.join) { ticket = r.join; viewJoin(); } else await enter(r.token, false);
    }); };
    $id("memCode").focus();
  }
  function viewJoin(){
    const name = typeof state !== "undefined" ? (state.form && state.form.name) || "" : "";
    show("회원가입", '<form id="memJoinForm"><label for="memName">이름</label><input id="memName" autocomplete="name" maxlength="40" value="' + esc(name) + '" required>'
      + '<label class="mem-ck"><input type="checkbox" id="memTerms"><span><b>[필수]</b> 회원 이용 안내와 개인정보 수집에 동의해요</span></label>'
      + '<details class="mem-doc"><summary>내용 보기</summary><div class="polbody">' + POLICIES.member.body + '</div></details>'
      + '<label class="mem-ck"><input type="checkbox" id="memAge"><span><b>[필수]</b> 만 14세 이상이에요</span></label>'
      + '<label class="mem-ck"><input type="checkbox" id="memAd"><span><b>[선택]</b> 광고성 정보 문자 수신에 동의해요<small>행사 상품과 가격을 문자로 보내드려요. 동의하지 않아도 가입하고 회원가로 살 수 있어요. 언제든 끌 수 있어요.</small></span></label>'
      + '<button class="cta">가입하기</button></form>');
    $id("memJoinForm").onchange = () => say("");
    $id("memJoinForm").onsubmit = (e) => { e.preventDefault();
      if (!$id("memTerms").checked || !$id("memAge").checked) { say("[필수] 두 항목에 체크해 주세요."); return; }
      const ad = $id("memAd").checked;
      busy(e.submitter || e.target.querySelector(".cta"), async () => {
        const r = await rpc("member_join", {p_ticket:ticket, p_name:$id("memName").value, p_terms:true, p_age:true, p_ad:ad});
        if (!r || !r.ok) { say((r && r.msg) || "다시 시도해 주세요."); return; }
        await enter(r.token, true, ad);
      }); };
  }
  const today = () => new Date().toLocaleDateString("ko-KR", {timeZone:"Asia/Seoul", year:"numeric", month:"long", day:"numeric"});
  async function enter(t, joined, ad){
    setToken(t); ticket = "";
    await refresh();
    if (!me) throw new Error("member_me");
    fill(state.form); drawStrip(); redraw(); linkPush();
    if (joined) show("가입을 마쳤어요", '<p class="mem-lead">' + esc(me.name) + '님, 이제 회원가로 살 수 있어요.</p>'
      + '<p class="mem-hint">훈이네과일야채 단구점 · 광고성 정보 문자 수신 ' + (ad ? "동의" : "동의 안 함") + ' · ' + today() + '</p><button type="button" class="cta" data-mclose>쇼핑하기</button>');
    else { box.close(); toast(me.name + "님, 로그인했어요"); }
  }
  function viewMe(){
    const orders = (me.orders || []).map((o, i) => '<li><div><b>' + esc(new Date(o.at).toLocaleDateString("ko-KR", {timeZone:"Asia/Seoul", month:"long", day:"numeric"})) + ' · ' + money(o.total || 0) + '원</b>'
      + '<span>' + esc((o.items || []).map((x) => x.name + " " + x.qty + "개").join(", ")) + '</span></div><button type="button" data-again="' + i + '">다시 담기</button></li>').join("");
    show("내 정보", '<p class="mem-lead">' + esc(me.name) + '님<small>' + esc(me.phone.replace(/^(\d{3})(\d{4})(\d{4})$/, "$1-$2-$3")) + '</small></p>'
      + '<label class="mem-ck mem-ad"><input type="checkbox" id="memAdNow"' + (me.ad ? " checked" : "") + '><span>광고성 정보 문자 받기<small>행사 상품과 가격을 문자로 보내드려요.</small></span></label>'
      + '<h3>지난 주문</h3>' + (orders ? '<ul class="mem-orders">' + orders + '</ul>' : '<p class="mem-hint">최근 6개월 주문이 없어요.</p>')
      + '<div class="mem-row"><button type="button" id="memOut">로그아웃</button><button type="button" id="memLeave">회원 탈퇴</button></div>');
    $id("memAdNow").onchange = async (e) => {
      const want = e.target.checked; e.target.disabled = true;
      try {
        const r = await rpc("member_update", {p_token:token, p_name:null, p_ad:want});
        if (!r.ok) throw new Error(r.code);
        me.ad = want; say("훈이네과일야채 단구점 · 광고성 정보 문자 수신 " + (want ? "동의" : "거부") + " 처리 · " + today());
      } catch { e.target.checked = !want; say("바꾸지 못했어요. 다시 눌러 주세요."); }
      e.target.disabled = false;
    };
    box.querySelectorAll("[data-again]").forEach((b) => { b.onclick = () => { const o = me.orders[b.dataset.again]; box.close(); reorderFrom(o); }; });
    $id("memOut").onclick = () => { rpc("member_logout", {p_token:token}).catch(() => {}); box.close(); drop(); toast("로그아웃했어요"); };
    $id("memLeave").onclick = (e) => {
      if (!window.confirm("탈퇴하면 회원가와 문자 소식을 받을 수 없어요. 주문 기록은 법에서 정한 기간 동안 보관돼요.\n탈퇴할까요?")) return;
      busy(e.target, async () => { const r = await rpc("member_leave", {p_token:token}); if (!r.ok) throw new Error(r.code); box.close(); drop(); toast("탈퇴했어요"); });
    };
  }
  /* 이 기기가 특가 알림을 받고 있으면 회원과 이어 둔다. 사장님이 문자를 보낼 때 알림 받는 분을 뺄 수 있다 */
  async function linkPush(){
    try {
      if (!token || !("serviceWorker" in navigator)) return;
      const reg = await navigator.serviceWorker.getRegistration("/"), sub = reg && await reg.pushManager.getSubscription();
      if (sub) await rpc("member_link_push", {p_token:token, p_endpoint:sub.endpoint});
    } catch {}
  }
  async function mount(render){
    redraw = render;
    document.addEventListener("click", (e) => { if (e.target.closest("[data-member-open]")) open(); });
    try { await refresh(); } catch { return; }
    if (!shop.enabled) return;
    if (on()) { fill(state.form); linkPush(); }
    drawStrip(); redraw();
  }
  return {mount, refresh, price, special, tag, cartCard, fill, drop, linkPush, on, token:() => on() ? token : null};
})();
