// Supabase Edge Function: push-send — 웹푸시 발송 (무료 범위: 월 50만 회 호출)
// 부르는 곳
//   1) 사장님 화면: POST {send_id}  + Authorization: Bearer <사장님 로그인 토큰>  → push_begin_send 로 사장님인지·중복인지 DB 가 확인
//   2) pg_cron(push_cron_tick): POST {mode:"cron"} + x-cron-secret 헤더          → 예약 시간이 된 발송 처리
// 비밀값(Edge Function Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT(mailto:가게메일), PUSH_CRON_SECRET, (시험용) ALLOW_ORIGIN
// 자동 제공: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
// 배포: supabase functions deploy push-send --no-verify-jwt   (인증은 아래에서 직접 확인)
import webpush from "npm:web-push@3.6.7";
import { runSend } from "./core.js";
import { runPurchaseWait } from "./purchase-wait.js";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ALLOW_ORIGIN = Deno.env.get("ALLOW_ORIGIN") || "https://huns-fruit.github.io";   // 시험 사이트에서는 비밀값으로 바꿈

webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") || "mailto:hhh3350@naver.com",
  Deno.env.get("VAPID_PUBLIC_KEY")!, Deno.env.get("VAPID_PRIVATE_KEY")!);

function cors(extra: Record<string, string> = {}) {
  return { "Access-Control-Allow-Origin": ALLOW_ORIGIN, "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
           "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json", ...extra };
}
function json(status: number, body: unknown) { return new Response(JSON.stringify(body), { status, headers: cors() }); }

async function rpcAs(token: string, apikey: string, fn: string, args: unknown) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
    method: "POST", headers: { apikey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(args ?? {})
  });
  const text = await r.text();
  if (!r.ok) { const e = new Error(`${fn} ${r.status}: ${text.slice(0, 200)}`) as Error & { status?: number }; e.status = r.status; throw e; }
  return text ? JSON.parse(text) : null;
}
const rpc = (fn: string, args: unknown) => rpcAs(SERVICE, SERVICE, fn, args);
const deps = { rpc, sendNotification: (s: unknown, p: string, o: unknown) => webpush.sendNotification(s as any, p, o as any), log: console.log };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors() });
  if (req.method !== "POST") return json(405, { ok: false });
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* 빈 본문 */ }

  if (body.mode === "purchase-wait") {
    const secret = Deno.env.get("PUSH_CRON_SECRET");
    if (!secret || req.headers.get("x-cron-secret") !== secret) return json(401, {ok:false});
    const mode = Deno.env.get("PURCHASE_WAIT_PUSH_MODE");
    if (mode !== "dry-run" && mode !== "live") return json(200,{ok:true,disabled:true});
    const jobs = await runPurchaseWait(deps,mode);
    return json(200,{ok:true,jobs});
  }

  // 2) 예약 발송 (pg_cron)
  if (body.mode === "cron") {
    const secret = Deno.env.get("PUSH_CRON_SECRET");
    if (!secret || req.headers.get("x-cron-secret") !== secret) return json(401, { ok: false });
    const due = (await rpc("push_claim_due", {})) || [];
    const done = [];
    for (const s of due) { try { done.push(await runSend(s, deps)); } catch (e) { console.error(e); } }
    return json(200, { ok: true, sends: done });
  }

  // 1) 사장님 화면의 '지금 보내기'
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const id = Number(body.send_id);
  if (!token || !Number.isInteger(id) || id <= 0) return json(400, { ok: false, code: "bad_request" });
  let begun;
  try { begun = await rpcAs(token, ANON, "push_begin_send", { p_id: id }); }
  catch (e) { return json((e as { status?: number }).status === 401 ? 401 : 403, { ok: false, code: "forbidden" }); }
  if (!begun || !begun.ok) return json(409, { ok: false, code: begun?.code || "not_queued" });
  try {
    const r = await runSend(begun.send, deps);
    return json(200, { ok: true, ...r });
  } catch (e) {
    return json(500, { ok: false, code: "send_failed", error: String((e as Error).message || e).slice(0, 200) });
  }
});

