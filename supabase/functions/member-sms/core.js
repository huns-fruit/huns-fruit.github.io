// member-sms 핵심 로직. Deno(운영)와 Node(시험) 양쪽에서 쓴다.
// 솔라피 규격: 공식 SDK(solapi/solapi-nodejs)의 인증 방식과 messages/v4/send-many/detail
export const SOLAPI_URL = "https://api.solapi.com/messages/v4/send-many/detail";

export function smsReady(env) {
  return !!(env.key && env.secret && /^0[0-9]{8,10}$/.test(env.sender || ""));
}

export async function authHeader(key, secret, now = new Date(), salt = crypto.randomUUID().replaceAll("-", "")) {
  const date = now.toISOString(), enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(date + salt)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `HMAC-SHA256 apiKey=${key}, date=${date}, salt=${salt}, signature=${sig}`;
}

/** 문자 접수. 결과는 "accepted | failed | unknown". 응답을 못 받으면 나갔는지 모르므로 다시 보내지 않는다. */
export async function sendBatch(rows, { kind, text }, env, fetchFn = fetch) {
  const all = (status, error) => rows.map((r) => ({ id: r.id, status, error }));
  let res, data;
  try {
    res = await fetchFn(SOLAPI_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: await authHeader(env.key, env.secret) },
      body: JSON.stringify({ messages: rows.map((r) => ({ to: r.to, from: env.sender, text, type: kind })), allowDuplicates: false }),
      signal: AbortSignal.timeout(20000),
    });
    data = await res.json().catch(() => null);
  } catch {
    return all("unknown", "문자 업체 응답 없음");
  }
  if (!res.ok) {
    const why = String(data?.errorMessage || data?.errorCode || "HTTP " + res.status);
    // 모두 접수에 실패하면 오류로 돌려준다. 서버 오류(5xx)만 결과를 알 수 없다.
    return all(res.status >= 500 ? "unknown" : "failed", why);
  }
  if (!data?.groupInfo) return all("unknown", "문자 업체 응답을 읽지 못함");
  const bad = new Map((data.failedMessageList || []).map((f) => [String(f.to).replace(/\D/g, ""), String(f.statusMessage || f.statusCode || "접수 실패")]));
  return rows.map((r) => (bad.has(r.to) ? { id: r.id, status: "failed", error: bad.get(r.to) } : { id: r.id, status: "accepted" }));
}

export async function runCampaign(send, { rpc, env, fetchFn = fetch }) {
  let error = null;
  try {
    for (let i = 0; i < 100; i++) {
      const rows = (await rpc("sms_next_batch", { p_send: send.id, p_limit: 200 })) || [];
      if (!rows.length) break;
      const results = await sendBatch(rows, send, env, fetchFn);
      await rpc("sms_record", { p_send: send.id, p_results: results });
      // 잔액 부족처럼 전부 실패하거나 응답이 없으면 나머지는 보내지 않는다
      if (!results.some((r) => r.status === "accepted")) { error = results[0].error || "발송 실패"; break; }
    }
  } catch (e) {
    error = "발송 중 오류: " + String(e?.message || e).slice(0, 120);
  }
  return await rpc("sms_finish", { p_send: send.id, p_error: error });
}

export async function handle(req, { env, rpc, rpcAs, fetchFn = fetch }) {
  const reply = (status, body) => ({ status, body });
  let body = {};
  try { body = await req.json(); } catch { return reply(400, { ok: false, code: "bad_request" }); }
  const ready = smsReady(env);

  if (body.action === "code") {
    if (!ready) return reply(200, { ok: false, code: "off", msg: "회원가입을 준비하고 있어요." });
    const ip = req.headers.get("cf-connecting-ip") || (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || null;
    const made = await rpc("member_code_request", { p_phone: String(body.phone || "").slice(0, 20), p_ip: ip });
    if (!made?.ok) return reply(200, { ok: false, code: made?.code || "error", msg: made?.msg });
    const [r] = await sendBatch([{ id: made.id, to: made.phone }], { kind: "SMS", text: made.text }, env, fetchFn);
    // 인증번호는 어떤 경우에도 화면으로 돌려주지 않는다
    return reply(200, r.status === "failed" ? { ok: false, code: "send", msg: "인증번호를 보내지 못했어요. 번호를 확인하고 1분 뒤 다시 시도해 주세요." } : { ok: true });
  }
  if (body.action === "cron") {
    if (!env.cron || req.headers.get("x-cron-secret") !== env.cron) return reply(401, { ok: false });
    if (!ready) return reply(200, { ok: false, code: "off" });
    const done = [];
    for (const s of (await rpc("sms_claim_due", {})) || []) done.push(await runCampaign(s, { rpc, env, fetchFn }));
    return reply(200, { ok: true, done });
  }
  // 여기부터 사장님만. 권한은 DB 가 로그인 토큰으로 다시 확인한다
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return reply(401, { ok: false, code: "forbidden" });
  try {
    if (body.action === "status") { await rpcAs(token, "member_admin_home", {}); return reply(200, { ok: true, ready, sender: ready ? env.sender : "" }); }
    if (body.action === "send") {
      if (!ready) return reply(200, { ok: false, code: "off", msg: "문자 업체 연결이 아직 안 됐어요." });
      const begun = await rpcAs(token, "sms_admin_begin", { p_id: Number(body.id) });
      if (!begun?.ok) return reply(200, { ok: false, code: begun?.code || "not_queued", msg: "이미 보냈거나 시간이 지난 문자예요." });
      return reply(200, { ok: true, result: await runCampaign(begun, { rpc, env, fetchFn }) });
    }
  } catch (e) {
    return reply(e?.status === 401 || e?.status === 403 ? 403 : 500, { ok: false, code: "error" });
  }
  return reply(400, { ok: false, code: "bad_request" });
}
