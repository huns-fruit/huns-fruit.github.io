// Supabase Edge Function: member-sms. 회원 인증번호와 광고 문자 발송 (문자 업체: 솔라피)
// 비밀값: SOLAPI_API_KEY, SOLAPI_API_SECRET, SMS_SENDER(등록한 발신번호, 숫자만), SMS_CRON_SECRET(vault 의 sms_cron_secret 과 같은 값)
// 비밀값이 없으면 문자를 보내지 않고 "준비 중"으로만 답한다.
// 배포: supabase functions deploy member-sms --no-verify-jwt   (인증은 core.js 와 DB 함수가 직접 확인)
import { handle } from "./core.js";

const URL_ = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!, SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ORIGINS = ["https://wonjuhunine.com", "https://www.wonjuhunine.com", "https://wonjuhunine-maintenance.pages.dev"];
const env = { key: Deno.env.get("SOLAPI_API_KEY"), secret: Deno.env.get("SOLAPI_API_SECRET"), sender: Deno.env.get("SMS_SENDER"), cron: Deno.env.get("SMS_CRON_SECRET") };

async function call(token: string, apikey: string, fn: string, args: unknown) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
    method: "POST", headers: { apikey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(args ?? {}),
  });
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${fn} ${r.status}`), { status: r.status });
  return text ? JSON.parse(text) : null;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") || "";
  const headers = {
    "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0], "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, content-type, apikey", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json",
  };
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return new Response("{}", { status: 405, headers });
  try {
    const { status, body } = await handle(req, {
      env, rpc: (f: string, a: unknown) => call(SERVICE, SERVICE, f, a), rpcAs: (t: string, f: string, a: unknown) => call(t, ANON, f, a),
    });
    return new Response(JSON.stringify(body), { status, headers });
  } catch (e) {
    console.error(String((e as Error).message));
    return new Response('{"ok":false,"code":"error"}', { status: 500, headers });
  }
});
