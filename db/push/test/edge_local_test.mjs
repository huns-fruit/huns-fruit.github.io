// Edge Function(push-send) 를 진짜 Deno 로 띄워 보는 통합 시험.
// 가짜 Supabase REST + 가짜 푸시 서비스(HTTPS, 자체 인증서)를 Node 로 띄우고, 함수가 보낸 알림을 복호화해 확인한다.
// 실행: WP_DIR=<web-push·http_ece 설치 폴더> DENO=<deno 실행파일> node db/push/test/edge_local_test.mjs
import { createRequire } from "node:module";
import { execSync, spawn } from "node:child_process";
import https from "node:https";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const fnDir = path.resolve(here, "../../../supabase/functions/push-send");
const require = createRequire((process.env.WP_DIR || process.cwd()) + "/");
const webpush = require("web-push"), ece = require("http_ece");
const b64u = (b) => Buffer.from(b).toString("base64url");
let fails = 0;
const ok = (c, n, x) => { console.log((c ? "  ✅ " : "  ❌ ") + n + (c || x === undefined ? "" : " — " + JSON.stringify(x))); if (!c) fails++; };

// 자체 인증서
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "edge-"));
// 시험용 인증기관(ca.pem) + 그 기관이 서명한 서버 인증서(k.pem·s.pem). Deno 는 ca.pem 만 믿게 한다.
execSync([
  `openssl req -x509 -newkey rsa:2048 -nodes -keyout ${tmp}/ca.key -out ${tmp}/c.pem -days 1 -subj /CN=test-ca -addext basicConstraints=critical,CA:TRUE 2>/dev/null`,
  `openssl req -newkey rsa:2048 -nodes -keyout ${tmp}/k.pem -out ${tmp}/s.csr -subj /CN=127.0.0.1 2>/dev/null`,
  `printf "subjectAltName=IP:127.0.0.1\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n" > ${tmp}/ext.cnf`,
  `openssl x509 -req -in ${tmp}/s.csr -CA ${tmp}/c.pem -CAkey ${tmp}/ca.key -CAcreateserial -out ${tmp}/s.pem -days 1 -extfile ${tmp}/ext.cnf 2>/dev/null`
].join(" && "));
const vapid = webpush.generateVAPIDKeys();
const devs = ["a", "b", "gone"].map(n => { const e = crypto.createECDH("prime256v1"); e.generateKeys(); return { n, e, auth: crypto.randomBytes(16) }; });
const got = [], rpcs = [];
let PORT;
const send = { id: 42, kind: "ad", target: "all", title: "(광고) 딸기 특가", body: "9,900원", url: "/#deals" };

const server = https.createServer({ key: fs.readFileSync(`${tmp}/k.pem`), cert: fs.readFileSync(`${tmp}/s.pem`) }, (req, res) => {
  let chunks = []; req.on("data", c => chunks.push(c)); req.on("end", () => {
    const body = Buffer.concat(chunks);
    if (req.url.startsWith("/push/")) {                         // 가짜 푸시 서비스
      const d = devs.find(x => req.url === "/push/" + x.n);
      if (d.n === "gone") { res.writeHead(410); return res.end(); }
      const plain = ece.decrypt(body, { version: "aes128gcm", privateKey: d.e, authSecret: d.auth }).toString();
      got.push({ n: d.n, plain: JSON.parse(plain), auth: req.headers.authorization, ttl: req.headers.ttl });
      res.writeHead(201); return res.end();
    }
    const fn = req.url.split("/rpc/")[1]; const args = body.length ? JSON.parse(body) : {};
    rpcs.push({ fn, args, auth: req.headers.authorization, apikey: req.headers.apikey });
    const j = (o, s = 200) => { res.writeHead(s, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
    if (fn === "push_begin_send") return req.headers.authorization === "Bearer admin-token" ? j({ ok: true, send }) : j({ message: "사장님 계정만" }, 403);
    if (fn === "push_claim_due") return j([]);
    if (fn === "push_targets") return j(devs.map(d => ({ id: crypto.randomUUID(), endpoint: `https://127.0.0.1:${PORT}/push/${d.n}`, p256dh: b64u(d.e.getPublicKey()), auth: b64u(d.auth) })));
    return j(null);
  });
});
await new Promise(r => server.listen(0, "127.0.0.1", r)); PORT = server.address().port;

const FPORT = 18000 + Math.floor(Math.random() * 1000);
const deno = spawn(process.env.DENO || "deno", ["run", "-A", "--cert", `${tmp}/c.pem`, "--no-prompt", "index.ts"], {
  cwd: fnDir, env: { ...process.env, DENO_NO_UPDATE_CHECK: "1", PORT: String(FPORT), DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${FPORT}`,
    SUPABASE_URL: `https://127.0.0.1:${PORT}`, SUPABASE_ANON_KEY: "anon-key", SUPABASE_SERVICE_ROLE_KEY: "service-key",
    VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: "mailto:hhh3350@naver.com", PUSH_CRON_SECRET: "cron-s3cret",
    NO_PROXY: "127.0.0.1,localhost", DENO_CERT: `${tmp}/c.pem`, NODE_EXTRA_CA_CERTS: `${tmp}/c.pem`, no_proxy: "127.0.0.1,localhost" }
});
let dlog = ""; deno.stdout.on("data", d => dlog += d); deno.stderr.on("data", d => dlog += d);
const F = `http://127.0.0.1:${FPORT}`;
for (let i = 0; i < 60; i++) { try { await fetch(F, { method: "OPTIONS" }); break; } catch { await new Promise(r => setTimeout(r, 500)); } }
const call = (h, b) => fetch(F, { method: "POST", headers: { "Content-Type": "application/json", ...h }, body: JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json().catch(() => ({})), cors: r.headers.get("access-control-allow-origin") }));

try {
  const pre = await fetch(F, { method: "OPTIONS" });
  ok(pre.headers.get("access-control-allow-origin") === "https://huns-fruit.github.io", "CORS: 소매몰 주소에서만 부를 수 있게");
  let r = await call({ Authorization: "Bearer someone-else" }, { send_id: 42 });
  ok(r.s === 403 && got.length === 0, "사장님이 아니면 거절하고 아무것도 안 보냄", r);
  r = await call({}, { mode: "cron" });
  ok(r.s === 401, "예약 모드: 비밀 헤더 없으면 거절", r);
  r = await call({ "x-cron-secret": "cron-s3cret" }, { mode: "cron" });
  ok(r.s === 200 && r.j.ok, "예약 모드: 비밀 헤더 맞으면 실행", r);
  r = await call({ Authorization: "Bearer admin-token" }, { send_id: 42 });
  ok(r.s === 200 && r.j.ok && r.j.targets === 3, "사장님 발송: 3대 처리", r);
  const begin = rpcs.find(x => x.fn === "push_begin_send" && x.auth === "Bearer admin-token");
  ok(begin && begin.apikey === "anon-key", "사장님 확인은 사장님 토큰(+공개키)으로 DB 에 물어봄");
  ok(rpcs.filter(x => ["push_targets", "push_record", "push_finish"].includes(x.fn)).every(x => x.auth === "Bearer service-key"), "구독 목록·결과 기록은 서버 전용 키로");
  ok(got.length === 2 && got.every(g => g.plain.title === send.title && g.plain.url === "/#deals" && g.plain.sendId === 42), "Deno 에서 web-push 로 암호화한 알림을 기기가 복호화 성공", got.map(g => g.plain));
  ok(got.every(g => /^vapid t=.+, k=/.test(g.auth || "") && Number(g.ttl) >= 60), "VAPID 서명 헤더 · TTL 포함");
  const rec = rpcs.filter(x => x.fn === "push_record").flatMap(x => x.args.p_results);
  ok(rec.length === 3 && rec.filter(x => x.status === "ok").length === 2 && rec.some(x => x.status === "gone" && x.http_status === 410), "결과: 성공 2 · 만료 1(410)", rec.map(x => x.status));
  ok(rpcs.some(x => x.fn === "push_finish" && x.args.p_send === 42 && x.args.p_error === null), "발송 마무리 기록");
} finally {
  deno.kill(); server.close();
  if (fails) { console.log(dlog.slice(-1500)); console.log(JSON.stringify(rpcs.filter(x => x.fn === "push_record").flatMap(x => x.args.p_results).map(x => x.error), null, 1)); }
}
console.log(fails ? `\n${fails}개 실패` : "\nDeno(Edge Function) 통합 시험 모두 통과");
process.exit(fails ? 1 : 0);
