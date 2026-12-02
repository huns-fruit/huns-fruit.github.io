// push-send 핵심 로직 — Deno(Edge Function)와 Node(시험) 양쪽에서 쓰려고 순수 JS 로 둔다.
// rpc(fn, args)        : service_role 로 DB 함수 호출
// sendNotification(sub, payload, options) : web-push 의 sendNotification (성공 시 {statusCode}, 실패 시 err.statusCode 를 던짐)

/** 광고는 밤 9시(한국) 전에만 보이게: TTL 을 '지금~21시' 와 12시간 중 짧은 쪽으로 (늦게 도착한 광고가 밤에 뜨지 않게) */
export function adTtlSeconds(now = new Date(), nightFrom = 21) {
  const kstMs = now.getTime() + 9 * 3600e3;
  const k = new Date(kstMs);
  const night = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate(), nightFrom, 0, 0) - 9 * 3600e3;
  const left = Math.floor((night - now.getTime()) / 1000);
  return Math.max(60, Math.min(12 * 3600, left > 0 ? left : 60));
}

export function classify(statusCode) {
  if (statusCode >= 200 && statusCode < 300) return "ok";
  if (statusCode === 404 || statusCode === 410) return "gone";
  return "fail";
}

/** 발송 1건 처리. 결과 50건마다 기록해서 중간에 멈춰도 다시 돌릴 때 이미 보낸 기기는 건너뛴다(push_targets). */
export async function runSend(send, { rpc, sendNotification, concurrency = 10, now = new Date(), log = () => {} }) {
  const payload = JSON.stringify({
    title: send.title, body: send.body, url: send.url || "/", sendId: send.id,
    icon: "/assets/icons/icon-192.png?v=20261202-icon1", badge: "/assets/icons/badge-72.png", tag: "huns-" + send.id
  });
  const options = { TTL: send.kind === "ad" ? adTtlSeconds(now) : 24 * 3600, urgency: "normal" };
  let sent = 0;
  try {
    const targets = (await rpc("push_targets", { p_send: send.id })) || [];
    let buf = [];
    const flush = async () => { if (buf.length) { const b = buf; buf = []; await rpc("push_record", { p_send: send.id, p_results: b }); } };
    for (let i = 0; i < targets.length; i += concurrency) {
      const chunk = targets.slice(i, i + concurrency);
      const res = await Promise.all(chunk.map(async (t) => {
        try {
          const r = await sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, payload, options);
          return { id: t.id, status: classify(r && r.statusCode || 201), http_status: r && r.statusCode || 201 };
        } catch (e) {
          const code = e && e.statusCode || 0;
          return { id: t.id, status: code ? classify(code) : "fail", http_status: code || null, error: String(e && (e.body || e.message) || e).slice(0, 300) };
        }
      }));
      buf.push(...res); sent += res.length;
      if (buf.length >= 50) await flush();
    }
    await flush();
    await rpc("push_finish", { p_send: send.id, p_error: null });
    log(`send ${send.id}: ${sent} targets`);
    return { id: send.id, targets: sent };
  } catch (e) {
    await rpc("push_finish", { p_send: send.id, p_error: String(e && e.message || e).slice(0, 300) }).catch(() => {});
    throw e;
  }
}
