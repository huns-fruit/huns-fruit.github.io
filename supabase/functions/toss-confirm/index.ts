// 토스페이먼츠 카드 결제 승인 + 주문 접수 (Supabase Edge Function) — 2026-12-16
// ────────────────────────────────────────────────────────────────
// 손님 화면(js/shop.js 의 tossReturn)이 결제창에서 돌아오면 이 함수를 부른다.
//   1) 결제 금액·주문번호·상품 합계를 검사한다
//   2) 카탈로그(app_state.retail_catalog) 가격과 비교해 터무니없이 싼 줄을 걸러낸다
//   3) 토스 /v1/payments/confirm 으로 승인한다 (시크릿 키는 서버에만 있음)
//   4) 승인된 결제만 place_order RPC 로 접수한다
//      → 재고 차감·품절·차단 번호·연속 주문·같은 주문 중복 검사가 무통장입금 주문과 똑같이 적용된다
//        (카드 주문만 재고가 안 줄어드는 일이 없도록 service_role 로 직접 insert 하지 않는다)
//   5) 접수가 거절되면(재고 부족·차단 등) 결제를 자동 취소(환불)하고 손님에게 이유를 알려 준다
//   6) 주문 data 에 pg(승인 정보)·paid 를 남긴다
//
// 필요한 시크릿 (Supabase > Edge Functions > Secrets):
//   TOSS_SECRET_KEY   test_sk_… (실결제는 live_sk_…)
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 는 Edge Function 에 기본 주입된다.
// 배포: verify_jwt = false (손님은 로그인하지 않는다)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

type Item = { pid?: string; oi?: number | string; qty?: number; price?: number; sum?: number; name?: string };
type Order = {
  no: string; at?: number; total: number; sub?: number; disc?: number; pay?: string;
  mode?: string; zone?: string; name?: string; phone?: string; items?: Item[];
  [k: string]: unknown;
};

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function db() {
  return createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });
}

function tossAuth() {
  const key = Deno.env.get("TOSS_SECRET_KEY");
  if (!key) throw new Error("TOSS_SECRET_KEY missing");
  return "Basic " + btoa(key + ":");
}

async function toss(path: string, body: unknown, idem: string) {
  let res: Response;
  try {
  res = await fetch("https://api.tosspayments.com/v1" + path, {
    method: "POST",
    headers: {
      Authorization: tossAuth(),
      "Content-Type": "application/json",
      "Idempotency-Key": idem,
    },
    body: JSON.stringify(body),
  });
  } catch {
    return { ok: false, status: 0, data: {} as Record<string, unknown> };   /* 통신이 끊김 — 토스가 처리했는지 모른다 */
  }
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data: data as Record<string, unknown> };
}

/* ── 카탈로그 가격으로 본 하한선 ───────────────────────────────
   사장님이 정한 가격(카탈로그)의 절반보다 싼 줄은 받지 않는다.
   (화면을 조작해 값을 낮춰 결제하는 것을 막는 최소 장치. 무통장입금 주문에 이미 적용 중인 기준과 같다)
   카탈로그에 가격이 없는 상품·옵션은 검사하지 않는다 — 멀쩡한 주문을 막지 않는 쪽을 택한다. */
function expectedUnit(it: Item, cat: Record<string, unknown>, mode: string): number | null {
  const c = cat[it.pid as string] as Record<string, unknown> | undefined;
  if (!c) return null;
  const oi = Number(it.oi || 0);
  let price: number | null = null;
  let pickup: number | null = null;
  if (Array.isArray(c.opts)) {
    const v = Number((c.opts as unknown[])[oi]);
    if (Number.isFinite(v) && v > 0) price = v;
    if (Array.isArray(c.pickupOpts)) {
      const p = Number((c.pickupOpts as unknown[])[oi]);
      if (Number.isFinite(p) && p > 0) pickup = p;
    }
  } else if (typeof c.price === "number" && c.price > 0) {
    price = c.price as number;
  }
  if (!price) return null;
  const pk = Number(c.pickup);
  if (Number.isFinite(pk) && pk > 0) pickup = pk;
  if (mode === "pickup" && pickup && pickup < price) return pickup;
  return price;
}

async function priceCheck(o: Order): Promise<{ code: string; message: string } | null> {
  const d = db();
  const { data } = await d.from("app_state").select("value").eq("key", "retail_catalog").maybeSingle();
  const cat = (data as { value?: { items?: Record<string, unknown> } } | null)?.value?.items;
  if (!cat) return null;                     /* 카탈로그를 못 읽으면 통과시키고 place_order 검사에 맡긴다 */
  for (const it of o.items ?? []) {
    const expect = expectedUnit(it, cat, String(o.mode ?? "delivery"));
    if (expect === null) continue;
    const paid = Number(it.price ?? 0);
    if (paid < expect * 0.5) {
      return {
        code: "PRICE_MISMATCH",
        message: "상품 가격이 바뀌었어요. 장바구니를 다시 확인한 뒤 주문해 주세요.",
      };
    }
  }
  return null;
}

async function refund(paymentKey: string, orderId: string, reason: string) {
  let r = { ok: false, status: 0, data: {} as Record<string, unknown> };
  for (let i = 0; i < 3; i++) {                /* 통신 오류·토스 서버 오류만 다시 시도한다 (같은 멱등키라 두 번 환불되지 않는다) */
    if (i) await new Promise((ok) => setTimeout(ok, 700));
    r = await toss(`/payments/${encodeURIComponent(paymentKey)}/cancel`, { cancelReason: reason }, "refund-" + orderId);
    if (r.ok || (r.status > 0 && r.status < 500)) break;
  }
  return r;
}

/* 사장님이 토스에서 확인해야 하는 결제 — 보안 기록과 폰 알림. 실패해도 손님 안내는 그대로 나간다 */
async function alertOwner(orderId: string, amount: number, reason: "refund_failed" | "uncertain") {
  try { await db().rpc("retail_payment_alert", { p_no: orderId, p_amount: Math.round(amount), p_reason: reason }); } catch { /* 안내 우선 */ }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);

  let body: { paymentKey?: string; orderId?: string; amount?: number; order?: Order };
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, code: "BAD_JSON" }, 400);
  }

  const paymentKey = String(body?.paymentKey ?? "");
  const orderId = String(body?.orderId ?? "");
  const amount = Number(body?.amount ?? 0);
  const order = body?.order;

  if (!paymentKey || !orderId || !order || !Number.isFinite(amount) || amount <= 0) {
    return json({ ok: false, code: "BAD_REQUEST" }, 400);
  }
  if (String(order.no) !== orderId) return json({ ok: false, code: "ORDER_MISMATCH" }, 400);
  if (Number(order.total) !== amount) return json({ ok: false, code: "AMOUNT_MISMATCH" }, 400);

  const itemSum = (order.items ?? []).reduce((s, it) => s + Number(it.sum ?? 0), 0);
  const disc = Number(order.disc ?? 0);
  if (itemSum - disc !== amount) return json({ ok: false, code: "ORDER_SUM_MISMATCH" }, 400);

  const d = db();

  // 이미 접수된 주문이면 승인을 다시 부르지 않는다 (손님 새로고침·뒤로가기)
  const { data: found } = await d
    .from("retail_orders")
    .select("id, data")
    .eq("id", orderId)
    .maybeSingle();
  if (found) {
    const pg = (found.data as { pg?: { paymentKey?: string } })?.pg;
    if (pg?.paymentKey === paymentKey) return json({ ok: true, duplicate: true, pay: pg });
    return json({ ok: false, code: "ORDER_EXISTS" }, 409);
  }

  // 승인 전 검사 — 여기서 걸리면 카드 청구가 없다
  const bad = await priceCheck(order);
  if (bad) return json({ ok: false, code: bad.code, message: bad.message }, 400);

  const res = await toss(
    "/payments/confirm",
    { paymentKey, orderId, amount },
    "confirm-" + orderId,
  );
  if (!res.ok) {
    const failCode = String((res.data as { code?: string })?.code ?? "");
    /* 승인됐는지 알 수 없는 경우: 응답이 없거나 토스 오류, 이미 처리된 결제 → '청구 없음'이라고 안내하면 안 된다 */
    if (res.status === 0 || res.status >= 500 || /^(ALREADY_PROCESSED_PAYMENT|IDEMPOTENT_REQUEST_PROCESSING)$/.test(failCode)) {
      await alertOwner(orderId, amount, "uncertain");
      return json({ ok: false, code: failCode || "CONFIRM_UNKNOWN", uncertain: true }, 502);
    }
    return json({
      ok: false,
      code: (res.data as { code?: string })?.code ?? "CONFIRM_FAILED",
      message: (res.data as { message?: string })?.message ?? "",
    }, 402);
  }

  const p = res.data as {
    method?: string;
    approvedAt?: string;
    receipt?: { url?: string };
    card?: { issuerCode?: string; number?: string; installmentPlanMonths?: number };
    easyPay?: { provider?: string };
    taxFreeAmount?: number;
  };
  const pg = {
    paymentKey,
    method: p.method ?? "",
    payLabel: p.easyPay?.provider ? `${p.easyPay.provider} 결제` : "카드(토스페이먼츠)",
    approvedAt: p.approvedAt ?? "",
    receiptUrl: p.receipt?.url ?? "",
    cardNumber: p.card?.number ?? "",
    installment: p.card?.installmentPlanMonths ?? 0,
    taxFreeAmount: p.taxFreeAmount ?? 0,
    amount,
  };

  // 주문 접수는 place_order 한 곳으로만 — 재고 차감·품절·차단·연속주문 검사가 무통장과 같아진다
  const payload: Order = { ...order, pay: pg.payLabel, pg };
  delete (payload as Record<string, unknown>).paid;
  let placed: Record<string, unknown> | null = null;
  let placeErr = "";
  for (let i = 0; i < 2; i++) {
    const { data, error } = await d.rpc(order.member === true ? "place_member_card_order" : "place_order", { p_order: payload });
    if (data && typeof data === "object") { placed = data as Record<string, unknown>; break; }
    placeErr = error?.message ?? "";
    if (error) await new Promise((r) => setTimeout(r, 600));   /* 통신 오류는 한 번만 더 */
  }

  if (!placed) {
    /* 응답만 끊기고 주문은 저장됐을 수 있다 — 저장된 주문을 환불하지 않는다 */
    const { data: saved } = await d.from("retail_orders").select("id, data").eq("id", orderId).maybeSingle();
    const savedKey = (saved?.data as { pg?: { paymentKey?: string } } | undefined)?.pg?.paymentKey;
    if (saved && savedKey === paymentKey) placed = { ok: true };
  }

  if (!placed || placed.ok !== true) {
    // 접수가 안 됐으면 돈을 들고 있을 수 없다 — 결제를 취소(환불)한다
    const code = String((placed?.code as string) ?? (placeErr ? "SAVE_FAILED" : "ORDER_REJECTED"));
    const rf = await refund(paymentKey, orderId, "주문 접수 실패로 인한 자동 취소");
    if (!rf.ok) await alertOwner(orderId, amount, "refund_failed");
    return json({
      ok: false,
      code,
      message: String((placed?.msg as string) ?? "주문을 접수하지 못했어요."),
      refunded: rf.ok,
      approved: true,
    }, 502);
  }

  // 접수된 주문에 카드 승인 정보·입금 완료 표시를 남긴다 (이미 data.pg 는 들어가 있다)
  try {
    const now = Date.now();
    const row = await d.from("retail_orders").select("data").eq("id", orderId).maybeSingle();
    const cur = (row.data as { data?: Record<string, unknown> } | null)?.data ?? {};
    await d.from("retail_orders").update({
      data: { ...cur, pg, pay: pg.payLabel, paid: true, paidAt: new Date(now).toISOString(), paidBy: "card", status: "received", statusAt: now },
      updated_at: new Date(now).toISOString(),
    }).eq("id", orderId);
  } catch { /* 표시만 못 남긴 것 — 주문·결제는 정상 */ }

  return json({ ok: true, pay: pg, no: orderId, notified: !!placed.notified });
});
