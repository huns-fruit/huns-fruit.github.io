// push-send 핵심 로직 시험 (Node). 진짜 web-push 라이브러리로 암호화한 알림을 '가짜 기기'가 직접 복호화해 확인한다.
// 실행: WP_DIR=<web-push·http_ece 를 설치한 폴더> node db/push/test/sender_test.mjs
import { createRequire } from "node:module";
import crypto from "node:crypto";
import { runSend, adTtlSeconds, classify } from "../../../supabase/functions/push-send/core.js";

const require = createRequire((process.env.WP_DIR || process.cwd()) + "/");
const webpush = require("web-push");
const ece = require("http_ece");
const b64u = (b) => Buffer.from(b).toString("base64url");
let fails = 0;
function ok(cond, name, extra) { console.log((cond ? "  ✅ " : "  ❌ ") + name + (cond || !extra ? "" : " — " + JSON.stringify(extra))); if (!cond) fails++; }

const vapid = webpush.generateVAPIDKeys();
webpush.setVapidDetails("mailto:hhh3350@naver.com", vapid.publicKey, vapid.privateKey);

function device(endpoint) {
  const ecdh = crypto.createECDH("prime256v1"); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { endpoint, ecdh, auth, sub: { id: crypto.randomUUID(), endpoint, p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } };
}
function verifyVapid(header, endpoint) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(header || "");
  if (!m) return "형식";
  const [h, p, s] = m[1].split(".");
  const pub = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u(Buffer.from(m[2], "base64url").subarray(1, 33)), y: b64u(Buffer.from(m[2], "base64url").subarray(33)) }, format: "jwk" });
  const good = crypto.verify("sha256", Buffer.from(h + "." + p), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
  const claims = JSON.parse(Buffer.from(p, "base64url"));
  if (!good) return "서명";
  if (m[2] !== vapid.publicKey) return "공개키";
  if (claims.aud !== new URL(endpoint).origin) return "aud";
  if (claims.sub !== "mailto:hhh3350@naver.com") return "sub";
  if (claims.exp * 1000 < Date.now()) return "exp";
  return "ok";
}

// ── 1. 정상 발송 · 결과 분류 · 복호화 ──
const devs = [device("https://fcm.googleapis.com/fcm/send/ok1"), device("https://web.push.apple.com/gone1"),
              device("https://fcm.googleapis.com/fcm/send/err500"), device("https://fcm.googleapis.com/fcm/send/neterr")];
const seen = [], calls = [];
const rpc = async (fn, args) => {
  calls.push([fn, args]);
  if (fn === "push_targets") return devs.map(d => d.sub);
  return null;
};
const sendNotification = async (sub, payload, options) => {
  const d = devs.find(x => x.endpoint === sub.endpoint);
  const req = webpush.generateRequestDetails(sub, payload, options);
  const plain = ece.decrypt(req.body, { version: "aes128gcm", privateKey: d.ecdh, authSecret: d.auth }).toString();
  seen.push({ ep: sub.endpoint, plain: JSON.parse(plain), ttl: req.headers.TTL, vapid: verifyVapid(req.headers.Authorization, sub.endpoint), enc: req.headers["Content-Encoding"] });
  if (sub.endpoint.endsWith("gone1")) { const e = new Error("gone"); e.statusCode = 410; throw e; }
  if (sub.endpoint.endsWith("err500")) { const e = new Error("server"); e.statusCode = 500; e.body = "boom"; throw e; }
  if (sub.endpoint.endsWith("neterr")) throw new Error("ECONNRESET");
  return { statusCode: 201 };
};
const send = { id: 7, kind: "ad", title: "(광고) 훈이네 딸기 특가", body: "오늘 딸기 9,900원", url: "/#deals" };
const at20 = new Date("2026-12-02T11:00:00Z");   // 한국 20:00
await runSend(send, { rpc, sendNotification, now: at20 });
ok(seen.length === 4 && seen.every(s => s.plain.title === send.title && s.plain.body === send.body && s.plain.url === "/#deals" && s.plain.sendId === 7),
   "4대 모두 암호화된 알림을 복호화하면 제목·내용·주소·발송번호가 그대로", seen.map(s => s.plain));
ok(seen.every(s => s.vapid === "ok"), "VAPID 서명·공개키·aud(푸시 서비스 주소)·만료 모두 유효", seen.map(s => s.vapid));
ok(seen.every(s => s.enc === "aes128gcm"), "표준 암호화(aes128gcm) — 아이폰·안드로이드 공통");
ok(seen.every(s => Number(s.ttl) === 3600), "광고 TTL: 한국 20시에 보내면 1시간 (21시 넘어 늦게 뜨지 않게)", seen.map(s => s.ttl));
const rec = calls.filter(c => c[0] === "push_record").flatMap(c => c[1].p_results);
const st = Object.fromEntries(rec.map(r => [devs.find(d => d.sub.id === r.id).endpoint.split("/").pop(), r.status + ":" + r.http_status]));
ok(st.ok1 === "ok:201" && st.gone1 === "gone:410" && st.err500 === "fail:500" && st.neterr === "fail:null", "결과 분류: 성공·만료(410)·서버오류·통신오류", st);
const fin = calls.find(c => c[0] === "push_finish");
ok(fin && fin[1].p_error === null && calls[calls.length - 1][0] === "push_finish", "끝나면 push_finish(오류 없음)");

// ── 2. 많은 기기: 50건씩 나눠 기록 ──
const many = Array.from({ length: 120 }, (_, i) => device("https://fcm.googleapis.com/fcm/send/m" + i));
const c2 = [];
await runSend({ id: 8, kind: "info", title: "안내", body: "휴무", url: "/" }, {
  rpc: async (fn, a) => { c2.push([fn, a]); return fn === "push_targets" ? many.map(d => d.sub) : null; },
  sendNotification: async () => ({ statusCode: 201 })
});
const sizes = c2.filter(c => c[0] === "push_record").map(c => c[1].p_results.length);
ok(JSON.stringify(sizes) === "[50,50,20]", "120대: 결과를 50·50·20건으로 나눠 기록 (중간에 멈춰도 보낸 기록은 남음)", sizes);

// ── 3. DB 오류 → 실패로 마무리하고 오류 전달 ──
const c3 = []; let threw = false;
try { await runSend({ id: 9, kind: "ad", title: "t", body: "b" }, { rpc: async (fn, a) => { c3.push([fn, a]); if (fn === "push_targets") throw new Error("db down"); return null; }, sendNotification: async () => ({}) }); }
catch (e) { threw = true; }
ok(threw && c3.some(c => c[0] === "push_finish" && /db down/.test(c[1].p_error)), "DB 오류면 발송을 '실패'로 기록하고 끝냄");

// ── 4. TTL 계산 ──
const kst = (h, m = 0) => new Date(Date.UTC(2026, 11, 2, h - 9, m));
ok(adTtlSeconds(kst(9)) === 43200 && adTtlSeconds(kst(20, 30)) === 1800 && adTtlSeconds(kst(22)) === 60 && adTtlSeconds(kst(20, 59, 30)) === 60,
   "광고 TTL: 오전 12시간 · 20:30→30분 · 야간 최소 60초", [adTtlSeconds(kst(9)), adTtlSeconds(kst(20, 30)), adTtlSeconds(kst(22))]);
ok(classify(201) === "ok" && classify(404) === "gone" && classify(410) === "gone" && classify(429) === "fail", "상태 코드 분류");

console.log(fails ? `\n${fails}개 실패` : "\n발송 로직 시험 모두 통과");
process.exit(fails ? 1 : 0);
