const Business = (() => {
  const id = (name) => document.getElementById(name);
  const storageKey = "hoonie_business_session_v1";
  let session = null, profile = null, syncGeneration = 0;
  let adminPrices = null;
  let onPriceChange = () => {};
  const store = (next) => {
    session = next;
    try {
      if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
      else sessionStorage.removeItem(storageKey);
    } catch {}
  };
  const rpc = (fn, data, token) => sbCallBounded("rpc/" + fn, {
    method:"POST", body:JSON.stringify(data || {}),
    headers:token ? {Authorization:"Bearer " + token} : {},
  }, 7000);
  function updateCustomer(redraw = true) {
    if (!id("businessStatus")) return;
    id("businessAuth").hidden = !!session;
    id("businessLogout").hidden = !session;
    id("businessApplication").hidden = !session || profile?.enabled !== true || profile.status !== "new";
    if (session && profile?.enabled === false) {
      id("businessStatus").textContent = "사업자 주문을 잠시 쉬고 있어요. 일반 가격으로 주문할 수 있어요.";
      if (redraw) onPriceChange();
      return;
    }
    id("businessStatus").textContent = ({
      approved:"승인된 사업자입니다. 지정 상품에 사업자 가격을 적용합니다.",
      new:"사업자 정보를 제출해 주세요.",
      pending:"사업자 승인 대기 중입니다. 일반 가격으로 주문할 수 있어요.",
      denied:"사업자 승인이 보류됐습니다. 매장에 문의해 주세요.",
    })[profile?.status] || (session ? "사업자 상태를 확인하지 못했어요." : "");
    if (redraw) onPriceChange();
  }
  async function refresh() {
    const generation = ++syncGeneration;
    const current = session;
    if (!current) return;
    try {
      let next = current;
      if (authExpired(next)) next = authPack(await authRefresh(next.refresh_token));
      const fresh = await rpc("business_profile", null, next.access_token);
      if (generation !== syncGeneration) return;
      const displayChanged = profile?.status !== fresh.status || profile?.enabled !== fresh.enabled ||
        JSON.stringify(profile?.prices || {}) !== JSON.stringify(fresh.prices || {});
      store(next);
      profile = fresh;
      updateCustomer(displayChanged);
    } catch (error) {
      if (generation !== syncGeneration) return;
      if (error.status === 401 || authExpired(current)) store(null);
      profile = null;
      updateCustomer();
      throw error;
    }
  }
  async function mountCustomer(render) {
    const dialog = id("businessCustomer"), entry = id("businessEntry");
    const invited = new URLSearchParams(location.search).get("business") === "1";
    let savedSession = null;
    try { savedSession = JSON.parse(sessionStorage.getItem(storageKey) || "null"); } catch {}
    if (!invited && !savedSession) return;
    try {
      if (!await rpc("business_is_enabled")) return;
    } catch { return; }
    onPriceChange = render;
    entry.onclick = () => {
      dialog.showModal();
      if (session) refresh().catch(() => {});
    };
    id("businessClose").onclick = () => dialog.close();
    dialog.addEventListener("close", () => {
      if (!entry.hidden) entry.focus();
    });
    const auth = id("businessAuth"), status = id("businessStatus"), application = id("businessApplication");
    async function working(form, action) {
      const controls = [...form.querySelectorAll("button")];
      controls.forEach((button) => { button.disabled = true; });
      try { await action(); }
      catch { status.textContent = "요청을 처리하지 못했어요. 입력 내용을 확인하거나 잠시 후 다시 시도해 주세요."; }
      finally {
        controls.forEach((button) => { button.disabled = false; });
        if (form === auth) auth.elements.password.value = "";
      }
    }
    auth.onsubmit = (event) => {
      event.preventDefault();
      const email = auth.elements.email.value.trim(), password = auth.elements.password.value;
      const signup = event.submitter?.value === "signup";
      working(auth, async () => {
        if (signup) {
          if (password.length < 10) {
            status.textContent = "가입 비밀번호를 10자 이상으로 입력해 주세요.";
            return;
          }
          const res = await fetch(SB_URL + "/auth/v1/signup", {
            method:"POST", headers:{apikey:SB_KEY,"Content-Type":"application/json"},
            body:JSON.stringify({email,password}), signal:AbortSignal.timeout(7000),
          });
          if (!res.ok) throw new Error("signup");
          status.textContent = "가입 확인 메일을 확인한 뒤 로그인해 주세요.";
          return;
        }
        store(authPack(await authLogin(email, password)));
        await refresh();
      });
    };
    application.onsubmit = (event) => {
      event.preventDefault();
      const fields = new FormData(application);
      working(application, async () => {
        await refresh();
        if (!session) throw new Error("session");
        await rpc("business_apply", {p_company:fields.get("company"),p_registration:fields.get("registration")}, session.access_token);
        application.reset();
        await refresh();
      });
    };
    id("businessLogout").onclick = () => {
      const current = session;
      syncGeneration++;
      profile = null;
      store(null);
      updateCustomer();
      if (current) authLogoutCall(current.access_token).catch(() => {});
    };
    session = savedSession;
    if (invited) {
      entry.hidden = false;
      dialog.showModal();
    }
    if (session) await refresh().catch(() => {});
  }
  function price(product, option, regular) {
    if (product.opts || Number(option || 0) !== 0 || profile?.status !== "approved" || !profile.enabled) return regular;
    const value = profile.prices?.[product.id];
    return Number.isSafeInteger(value) && value > 0 ? Math.min(regular,value) : regular;
  }
  function adminPrice(productId) {
    return adminPrices === null ? undefined : (adminPrices[productId] ?? null);
  }
  async function saveAdminPrice(productId, value) {
    await sbRpc("business_admin_price",{p_product:productId,p_price:value},7000);
    if (value === null) delete adminPrices[productId];
    else adminPrices[productId] = value;
  }
  async function mountAdmin(onPricesReady) {
    try {
      if (!await rpc("business_is_enabled")) return;
    } catch { return; }
    const box = id("businessAdmin");
    const status = id("businessAdminStatus"), members = id("businessMembers");
    let offset = 0;
    box.hidden = false;
    const say = (msg) => { status.textContent = msg; };
    async function render() {
      const rows = await sbRpc("business_admin_list", {p_offset:offset}, 7000);
      if (adminPrices === null) {
        adminPrices = rows.prices;
        onPricesReady();
      }
      members.replaceChildren();
      if (!rows.members.length) members.textContent = "사업자 가입 신청이 없어요.";
      for (const row of rows.members.slice(0,20)) {
        const line = document.createElement("article");
        const title = document.createElement("p");
        title.textContent = row.company + " · " + row.registration + " · " + ({pending:"대기",approved:"승인",denied:"보류"})[row.status];
        line.append(title);
        for (const [state, label] of [["approved","승인"],["denied","승인 해제·보류"]]) {
          if (row.status === state) continue;
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = label;
          button.onclick = async () => {
            button.disabled = true;
            try { await sbRpc("business_admin_decide",{p_user:row.user_id,p_status:state},7000); await render(); }
            catch { say("상태를 변경하지 못했어요."); button.disabled = false; }
          };
          line.append(button);
        }
        members.append(line);
      }
      id("businessPrev").disabled = offset === 0;
      id("businessNext").disabled = rows.members.length <= 20;
    }
    const reload = () => render().catch(() => say("사업자 관리 데이터를 불러오지 못했어요."));
    box.addEventListener("toggle", () => { if (box.open) reload(); });
    id("businessPrev").onclick = () => { offset -= 20; reload(); };
    id("businessNext").onclick = () => { offset += 20; reload(); };
    mountInvoices(say);
    reload();
  }
  function mountInvoices(say) {
    const box = id("businessInvoices"), list = id("businessInvoiceList");
    let offset = 0;
    async function render() {
      const rows = await sbRpc("business_admin_invoices",{p_offset:offset},7000);
      list.replaceChildren();
      if (!rows.length) list.textContent = "계산서 발행 요청이 없어요.";
      for (const row of rows.slice(0,20)) {
        const card = document.createElement("article");
        for (const text of [
          row.order_id + " · " + money(row.total) + "원",
          row.company + " · " + row.registration,
          row.email,
          row.issued_at ? "발행 완료" : row.order_status === "canceled" ? "주문 취소"
            : row.order_status === "missing" ? "원본 주문 확인 필요" : row.paid ? "발행 대기" : "입금 확인 대기",
        ]) {
          const line = document.createElement("p");
          line.textContent = text;
          card.append(line);
        }
        if (row.paid && !row.issued_at && !["canceled","missing"].includes(row.order_status)) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = "발행 완료 표시";
          button.onclick = async () => {
            if (!window.confirm("홈택스 등에서 계산서 발행을 마쳤나요? 이 버튼은 발행 상태만 기록해요.")) return;
            button.disabled = true;
            try {
              if (!await sbRpc("business_admin_invoice_mark",{p_order_id:row.order_id},7000)) {
                say("입금 또는 주문 상태를 다시 확인해 주세요.");
              }
              await render();
            } catch { say("발행 상태를 저장하지 못했어요."); button.disabled = false; }
          };
          card.append(button);
        }
        list.append(card);
      }
      id("businessInvoicePrev").disabled = offset === 0;
      id("businessInvoiceNext").disabled = rows.length <= 20;
    }
    const reload = () => render().catch(() => say("계산서 요청을 불러오지 못했어요."));
    box.addEventListener("toggle", () => { if (box.open) reload(); });
    id("businessInvoiceRefresh").onclick = reload;
    id("businessInvoicePrev").onclick = () => { offset -= 20; reload(); };
    id("businessInvoiceNext").onclick = () => { offset += 20; reload(); };
  }
  return { mountCustomer, mountAdmin, adminPrice, saveAdminPrice, price, refresh,
    active:() => !!session && profile?.status === "approved" && profile.enabled === true,
    token:() => session?.access_token };
})();
