// 훈이네과일야채 소매몰 · 웹 푸시 발송 함수 (Supabase Edge Function, 이름: push-send)
// 대시보드 Edge Functions 에서 이 파일 하나로 배포하고, 함수 설정의 "Verify JWT" 는 끈다.
// (관리자 확인은 아래 adminUser() 가 직접 한다. 예약 실행은 x-cron-key 로만 들어온다.)
//
// · VAPID 키는 처음 실행될 때 이 함수가 스스로 만들어 push_secrets 테이블(손님·로그인 사용자 접근 불가)에 넣는다.
//   키는 저장소·화면 코드·채팅 어디에도 나오지 않는다.
// · 발송은 관리자(사장님) 로그인 토큰이 있어야만 된다. 직원 계정은 안 된다.
// · 광고 알림은 한국 시간 08:00~20:59 에만 보낸다. 제목 맨 앞 "(광고)" 를 서버가 강제로 붙인다.
// · 같은 날 같은 문구는 두 번 못 보낸다(dedupe_key). 광고는 30분 안에 연달아 못 보낸다.
// · 상품을 고른 알림은 보내기 직전에 현재 가격·품절을 다시 확인하고, 달라졌으면 보내지 않는다.

import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SB_URL, SB_SERVICE, { auth: { persistSession: false } });

const SITE = "https://huns-fruit.github.io";
const ALLOWED_ORIGINS = [SITE];
const ADMIN_EMAILS = ["admin@huns-fruit.kr", "hhh3350@naver.com"];
const VAPID_SUBJECT = "mailto:hhh3350@naver.com";
const SHOP_NAME = "훈이네과일야채";
const AD_OPT_OUT = "수신거부: 사이트 하단 '알림 설정'";
const AD_GAP_MIN = 30;
const BATCH = 40;

function cors(req: Request) {
  const o = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : SITE,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
}

/* 한국 시간 */
function kstNow(d = new Date()) { return new Date(d.getTime() + 9 * 3600_000); }
function kstHour(d = new Date()) { return kstNow(d).getUTCHours(); }
function kstDate(d = new Date()) { return kstNow(d).toISOString().slice(0, 10); }
function inAdHours(d = new Date()) { const h = kstHour(d); return h >= 8 && h < 21; }

/* ── 비밀값: 없으면 만든다 ── */
async function secrets() {
  const { data } = await db.from("push_secrets").select("*").eq("id", 1).maybeSingle();
  if (data) return data;
  const k = webpush.generateVAPIDKeys();
  const cron = crypto.randomUUID() + crypto.randomUUID();
  const { data: ins, error } = await db.from("push_secrets")
    .insert({ id: 1, vapid_public: k.publicKey, vapid_private: k.privateKey, cron_key: cron })
    .select("*").single();
  if (error) { // 동시에 두 번 만들려다 겹친 경우
    const again = await db.from("push_secrets").select("*").eq("id", 1).single();
    return again.data;
  }
  return ins;
}

/* ── 관리자 확인 (Supabase 로그인 토큰) ── */
async function adminUser(req: Request) {
  const tok = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!tok || tok.split(".").length !== 3) return null;          // 로그인 토큰(JWT)이 아니면 거절
  const { data, error } = await db.auth.getUser(tok);
  if (error || !data || !data.user) return null;
  const u: any = data.user;
  const email = String(u.email || "").toLowerCase();
  const role = (u.app_metadata && u.app_metadata.role) || "";
  if (ADMIN_EMAILS.includes(email) || role === "admin") return { email };
  return null;
}

/* ── 현재 상품 가격·품절 (손님 화면과 같은 계산: catalog.js + 사장님 페이지 수정값) ── */
type ProdState = { ok: boolean; name?: string; unit?: string; price?: number; sold?: boolean; why?: string };
async function productState(pid: string): Promise<ProdState> {
  try {
    const src = await (await fetch(SITE + "/js/catalog.js?t=" + Date.now())).text();
    const lib = new Function(src + ";return {PRODUCTS:PRODUCTS,singlePrice:singlePrice,optionPrice:optionPrice," +
      "catalogStock:catalogStock,productAvailable:productAvailable};")();
    const p = lib.PRODUCTS.find((x: any) => x.id === pid);
    if (!p) return { ok: true, sold: true, why: "상품이 목록에 없어요" };
    const { data } = await db.from("app_state").select("value").eq("key", "retail_catalog").maybeSingle();
    const o = (data && data.value && data.value.items && data.value.items[pid]) || {};
    const price = p.opts ? Math.min(...p.opts.map((_: any, i: number) => lib.optionPrice(p, o, i))) : lib.singlePrice(p, o);
    const stock = lib.catalogStock(p, o);
    const sold = !!o.soldout || (stock !== null && stock <= 0) || !lib.productAvailable(p);
    return { ok: true, name: p.name, unit: p.unit, price, sold };
  } catch (e) {
    return await productStateByText(pid, String(e));
  }
}
/* 예비: catalog.js 를 실행하지 않고 글자로 가격만 찾는다 (옵션 상품·코드 쪽 판매중지 표시는 판단 못 하면 실패 처리) */
async function productStateByText(pid: string, why: string): Promise<ProdState> {
  try {
    const src = await (await fetch(SITE + "/js/catalog.js?t=" + Date.now())).text();
    const i = src.indexOf('P({id:"' + pid + '"');
    if (i < 0) return { ok: true, sold: true, why: "상품이 목록에 없어요" };
    const chunk = src.slice(i, src.indexOf("}),", i) + 3);
    if (/opts:\s*\[/.test(chunk) || /endsOnSale|startsOnSale|endsOnDate|startsOnDate|availTo/.test(chunk))
      return { ok: false, why: "가격 확인 실패(" + why.slice(0, 60) + ")" };
    const m = chunk.match(/price:(\d+)/);
    const base = m ? Number(m[1]) : 0;
    const { data } = await db.from("app_state").select("value").eq("key", "retail_catalog").maybeSingle();
    const o = (data && data.value && data.value.items && data.value.items[pid]) || {};
    const rev = (src.match(/PRICE_REVISION\s*=\s*"([^"]+)"/) || [])[1];
    const price = (o.priceRevision === rev && typeof o.price === "number" && o.price > 0) ? o.price : base;
    const sold = !!o.soldout || (typeof o.stock === "number" && o.stock <= 0);
    return { ok: !!price, price, sold, why: price ? undefined : "가격 확인 실패" };
  } catch (e2) {
    return { ok: false, why: "가격 확인 실패: " + String(e2).slice(0, 100) };
  }
}

/* ── 받는 기기 목록 ── */
async function recipients(c: any) {
  if (c.target === "watchers") {
    const { data } = await db.from("push_product_watch")
      .select("id, push_subscriptions!inner(id, endpoint, p256dh, auth, revoked_at)")
      .eq("product_id", c.product_id).eq("kind", c.kind === "interest" ? "interest" : "restock")
      .is("notified_at", null).is("push_subscriptions.revoked_at", null);
    let rows = (data || []).map((w: any) => ({ watchId: w.id, ...w.push_subscriptions }));
    if (c.kind === "interest") {   // 관심 상품 알림은 홍보라서 광고 동의(2년 이내)한 기기만
      const ids = rows.map((r: any) => r.id);
      if (!ids.length) return [];
      const cut = new Date(Date.now() - 730 * 86400_000).toISOString();
      const { data: ok } = await db.from("push_subscriptions").select("id").in("id", ids).eq("consent_ad", true).gte("consent_at", cut);
      const okSet = new Set((ok || []).map((r: any) => r.id));
      rows = rows.filter((r: any) => okSet.has(r.id));
    }
    return rows;
  }
  let q = db.from("push_subscriptions").select("id, endpoint, p256dh, auth").is("revoked_at", null).lt("fail_count", 5);
  /* 광고 동의는 2년(730일) 지나면 다시 동의할 때까지 보내지 않는다 */
  const cut = new Date(Date.now() - 730 * 86400_000).toISOString();
  q = c.target === "test" ? q.eq("is_test", true) : q.eq("consent_ad", true).gte("consent_at", cut);
  const { data } = await q.limit(20000);
  return data || [];
}

function adTitle(t: string) {
  t = String(t || "").trim().replace(/^\(광고\)\s*/, "");
  if (t.indexOf(SHOP_NAME) < 0 && t.indexOf("훈이네") < 0) t = SHOP_NAME + " " + t;
  return "(광고) " + t;
}

/* ── 실제 발송 ── */
async function deliver(c: any) {
  const s = await secrets();
  webpush.setVapidDetails(VAPID_SUBJECT, s.vapid_public, s.vapid_private);
  const list = await recipients(c);
  await db.from("push_campaigns").update({ status: "sending", target_count: list.length, updated_at: new Date().toISOString() }).eq("id", c.id);
  const payload = JSON.stringify({ t: c.title, b: c.body, u: c.url || "/", i: c.image || "", c: c.id, k: c.kind });
  let ok = 0, fail = 0;
  const okIds: string[] = [], deadIds: string[] = [], failIds: string[] = [], watchIds: number[] = [];
  for (let i = 0; i < list.length; i += BATCH) {
    await Promise.all(list.slice(i, i + BATCH).map(async (r: any) => {
      try {
        await webpush.sendNotification({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, payload,
          { TTL: 12 * 3600, urgency: "normal", topic: String(c.id).replace(/-/g, "").slice(0, 32) });
        ok++; okIds.push(r.id); if (r.watchId) watchIds.push(r.watchId);
      } catch (e: any) {
        fail++;
        if (e && (e.statusCode === 404 || e.statusCode === 410)) deadIds.push(r.id); else failIds.push(r.id);
      }
    }));
  }
  const now = new Date().toISOString();
  if (okIds.length) await db.from("push_subscriptions").update({ last_ok_at: now, fail_count: 0 }).in("id", okIds);
  if (deadIds.length) await db.from("push_subscriptions").update({ revoked_at: now, fail_count: 99, last_fail_at: now }).in("id", deadIds);
  for (const id of failIds) {           // 일시 실패 — 5번 넘게 실패하면 받는 목록에서 빠진다
    const { data } = await db.from("push_subscriptions").select("fail_count").eq("id", id).single();
    await db.from("push_subscriptions").update({ fail_count: ((data && data.fail_count) || 0) + 1, last_fail_at: now }).eq("id", id);
  }
  if (watchIds.length) await db.from("push_product_watch").update({ notified_at: now }).in("id", watchIds);
  await db.from("push_campaigns").update({
    status: "sent", sent_at: now, sent_count: ok, fail_count: fail, updated_at: now,
  }).eq("id", c.id);
  return { target: list.length, ok, fail, expired: deadIds.length };
}

/* ── 보내기 전 확인 (즉시·예약 공통) ── */
async function preflight(c: any, scheduled: boolean): Promise<string | null> {
  if (c.kind !== "test" && c.target !== "test" && !inAdHours()) return "알림은 오전 8시부터 오후 9시 전까지만 보낼 수 있어요";
  if (c.product_id) {
    const st = await productState(c.product_id);
    if (!st.ok) return scheduled ? st.why! : null;              // 즉시 발송은 방금 미리보기로 확인했으니 막지 않음
    if (c.kind !== "test" && st.sold) return "지금 품절(또는 판매 중지)인 상품이에요" + (st.why ? " · " + st.why : "");
    if (c.price_snapshot && st.price && st.price !== c.price_snapshot && c.kind !== "restock")
      return `가격이 바뀌었어요 (작성 ${c.price_snapshot.toLocaleString()}원 → 지금 ${st.price.toLocaleString()}원)`;
  }
  return null;
}

async function createCampaign(req: Request, b: any, who: string) {
  const mode = b.mode; // now | schedule | test
  const kind = mode === "test" ? "test" : (["ad", "restock", "interest"].includes(b.kind) ? b.kind : "ad");
  const target = mode === "test" ? "test" : (kind === "ad" ? "all" : "watchers");
  let title = String(b.title || "").trim().slice(0, 80);
  let body = String(b.body || "").trim().slice(0, 240);
  if (!title || !body) return json(req, { error: "제목과 내용을 넣어 주세요" }, 400);
  if (b.confirm !== true) return json(req, { error: "최종 확인이 필요해요" }, 400);
  if (kind === "ad" || kind === "interest" || mode === "test") { title = adTitle(title); if (body.indexOf("수신거부") < 0) body += "\n" + AD_OPT_OUT; }
  if ((kind === "restock" || kind === "interest") && !b.product_id) return json(req, { error: "상품을 골라 주세요" }, 400);
  const url = (String(b.url || "/").startsWith("/") ? b.url : "/") || "/";
  const image = String(b.image || "").startsWith(SITE + "/") || String(b.image || "").startsWith("/") ? b.image : null;

  let scheduled_at: string | null = null;
  if (mode === "schedule") {
    const t = new Date(b.scheduled_at);
    if (isNaN(t.getTime()) || t.getTime() < Date.now() + 60_000) return json(req, { error: "예약 시간은 지금보다 뒤로 잡아 주세요" }, 400);
    if (t.getTime() > Date.now() + 14 * 86400_000) return json(req, { error: "예약은 14일 안쪽으로만 돼요" }, 400);
    if (!inAdHours(t)) return json(req, { error: "예약 시간도 오전 8시~오후 9시 전이어야 해요" }, 400);
    scheduled_at = t.toISOString();
  }
  if (mode !== "test" && (kind === "ad" || kind === "interest")) {
    const since = new Date(Date.now() - AD_GAP_MIN * 60_000).toISOString();
    const { count } = await db.from("push_campaigns").select("id", { count: "exact", head: true })
      .in("kind", ["ad", "interest"]).in("status", ["sent", "sending"]).gte("sent_at", since);
    if ((count || 0) > 0 && mode === "now") return json(req, { error: `광고 알림은 ${AD_GAP_MIN}분에 한 번만 보낼 수 있어요` }, 429);
  }
  const dayKey = kstDate(scheduled_at ? new Date(scheduled_at) : new Date());
  const dedupe = mode === "test" ? null : await sha(`${kind}|${b.product_id || ""}|${title}|${body}|${dayKey}`);
  const row = {
    kind, target, title, body, url, image, product_id: b.product_id || null,
    price_snapshot: Number(b.price_snapshot) || null,
    status: mode === "schedule" ? "scheduled" : "draft", scheduled_at, dedupe_key: dedupe, created_by: who,
  };
  const { data: c, error } = await db.from("push_campaigns").insert(row).select("*").single();
  if (error) {
    if (String(error.code) === "23505") return json(req, { error: "오늘 같은 내용으로 이미 보냈거나 예약돼 있어요" }, 409);
    return json(req, { error: "저장 실패: " + error.message }, 500);
  }
  if (mode === "schedule") return json(req, { ok: true, scheduled: true, id: c.id });
  const why = await preflight(c, false);
  if (why) {
    await db.from("push_campaigns").update({ status: "blocked", status_note: why, dedupe_key: null }).eq("id", c.id);
    return json(req, { error: why }, 409);
  }
  const res = await deliver(c);
  return json(req, { ok: true, id: c.id, ...res });
}

async function runScheduled() {
  const { data } = await db.from("push_campaigns").select("*").eq("status", "scheduled")
    .lte("scheduled_at", new Date().toISOString()).order("scheduled_at").limit(5);
  const out = [];
  for (const c of data || []) {
    // 다른 실행이 먼저 잡았으면 건너뜀
    const { data: lock } = await db.from("push_campaigns").update({ status: "sending" })
      .eq("id", c.id).eq("status", "scheduled").select("id");
    if (!lock || !lock.length) continue;
    // 예약 시간이 너무 지났으면(함수가 멈춰 있었음) 보내지 않는다
    if (Date.now() - new Date(c.scheduled_at).getTime() > 30 * 60_000) {
      await db.from("push_campaigns").update({ status: "blocked", status_note: "예약 시간이 30분 넘게 지나 보내지 않았어요", dedupe_key: null }).eq("id", c.id);
      continue;
    }
    const why = await preflight(c, true);
    if (why) { await db.from("push_campaigns").update({ status: "blocked", status_note: why, dedupe_key: null }).eq("id", c.id); out.push({ id: c.id, blocked: why }); continue; }
    out.push({ id: c.id, ...(await deliver(c)) });
  }
  return out;
}

async function stats() {
  const head = { count: "exact" as const, head: true };
  const today = new Date(Date.parse(kstDate() + "T00:00:00+09:00")).toISOString();
  const [all, valid, adOk, newToday, withdrawn, camps, watch] = await Promise.all([
    db.from("push_subscriptions").select("id", head),
    db.from("push_subscriptions").select("id", head).is("revoked_at", null).lt("fail_count", 5),
    db.from("push_subscriptions").select("id", head).is("revoked_at", null).lt("fail_count", 5).eq("consent_ad", true),
    db.from("push_subscriptions").select("id", head).gte("created_at", today),
    db.from("push_consent_log").select("id", head).eq("action", "withdraw"),
    db.from("push_campaigns").select("sent_count, fail_count, click_count").eq("status", "sent").neq("kind", "test"),
    db.from("push_product_watch").select("product_id, kind").is("notified_at", null),
  ]);
  const sum = (k: string) => (camps.data || []).reduce((a: number, r: any) => a + (r[k] || 0), 0);
  const w: Record<string, { restock: number; interest: number }> = {};
  for (const r of watch.data || []) { (w[r.product_id] ||= { restock: 0, interest: 0 })[r.kind as "restock" | "interest"]++; }
  return {
    total: all.count || 0, valid: valid.count || 0, adConsent: adOk.count || 0, newToday: newToday.count || 0,
    withdrawn: withdrawn.count || 0, campaigns: (camps.data || []).length,
    sent: sum("sent_count"), failed: sum("fail_count"), clicks: sum("click_count"), watch: w,
  };
}

async function sha(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "POST only" }, 405);
  let b: any = {};
  try { b = await req.json(); } catch { /* 빈 요청 */ }

  // 예약 실행 (pg_cron) — 관리자 토큰 대신 실행 키
  if (b.action === "run-scheduled") {
    const s = await secrets();
    if (req.headers.get("x-cron-key") !== s.cron_key) return json(req, { error: "forbidden" }, 403);
    return json(req, { ok: true, ran: await runScheduled() });
  }

  const admin = await adminUser(req);
  if (!admin) return json(req, { error: "사장님 계정으로 로그인해 주세요" }, 401);

  try {
    switch (b.action) {
      case "setup": { const s = await secrets(); return json(req, { ok: true, publicKey: s.vapid_public }); }
      case "stats": return json(req, await stats());
      case "list": {
        const { data } = await db.from("push_campaigns").select("*").order("created_at", { ascending: false }).limit(50);
        return json(req, { items: data || [] });
      }
      case "count": {
        const list = await recipients({ target: b.target || "all", kind: b.kind, product_id: b.product_id });
        return json(req, { count: list.length });
      }
      case "product": return json(req, await productState(String(b.product_id || "")));
      case "mark-test": { // 사장님 기기를 시험 기기로 (손님은 스스로 시험 기기가 될 수 없음)
        const { data } = await db.from("push_subscriptions").update({ is_test: b.on !== false, updated_at: new Date().toISOString() })
          .eq("endpoint", String(b.endpoint || "")).is("revoked_at", null).select("id");
        return json(req, { ok: !!(data && data.length) });
      }
      case "create": return await createCampaign(req, b, admin.email);
      case "cancel": {
        const { data } = await db.from("push_campaigns").update({ status: "canceled", dedupe_key: null, updated_at: new Date().toISOString() })
          .eq("id", b.id).eq("status", "scheduled").select("id");
        return json(req, { ok: !!(data && data.length) });
      }
      case "cleanup": { // 해제·만료 후 90일 지난 구독 정리
        const cut = new Date(Date.now() - 90 * 86400_000).toISOString();
        const { data } = await db.from("push_subscriptions").delete().lt("revoked_at", cut).select("id");
        return json(req, { removed: (data || []).length });
      }
      default: return json(req, { error: "unknown action" }, 400);
    }
  } catch (e) {
    return json(req, { error: "서버 오류: " + String(e).slice(0, 200) }, 500);
  }
});
