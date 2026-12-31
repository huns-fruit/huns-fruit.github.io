#!/usr/bin/env node
/* tools/check-production.mjs — 운영 사이트와 이 저장소가 똑같은지 확인한다.
 *
 * 쓰는 법 (저장소 폴더에서):  node tools/check-production.mjs
 *   ✅ 이면 GitHub(이 폴더)와 운영 사이트가 같다.
 *   ❌ 이면 누군가 GitHub를 거치지 않고 운영에 올렸거나, 아직 배포하지 않은 수정이 있다.
 *
 * 운영 원본 주소: https://wonjuhunine-maintenance.pages.dev (wonjuhunine.com 과 같은 배포)
 * 줄바꿈(CRLF/LF) 차이는 같은 것으로 본다.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ORIGIN = process.env.PROD_ORIGIN || "https://wonjuhunine-maintenance.pages.dev";
const TEXT = /\.(html|js|mjs|css|webmanifest|json|txt|xml)$/;

/* 배포되는 파일 = 저장소 파일 중 개발용(db·supabase·tools·문서)을 뺀 것 */
export function deployFiles(root = ROOT){
  const out = [];
  (function walk(dir){
    for (const e of fs.readdirSync(dir, { withFileTypes: true })){
      const rel = path.relative(root, path.join(dir, e.name)).split(path.sep).join("/");
      if (/^(\.git|\.github|db|supabase|tools|node_modules|dist)(\/|$)/.test(rel)) continue;
      if (/(^|\/)\./.test(rel) || /\.md$/i.test(rel)) continue;
      if (e.isDirectory()) walk(path.join(dir, e.name)); else out.push(rel);
    }
  })(root);
  return out.sort();
}

function hash(buf, file){
  if (TEXT.test(file)) buf = Buffer.from(buf.toString("utf8").replace(/\r/g, ""), "utf8");
  return crypto.createHash("sha256").update(buf).digest("hex");
}

/* _headers 는 내용 대신, 적어 둔 보안 헤더가 실제로 나오는지 본다 */
async function checkHeaders(bad){
  const [home, admin] = await Promise.all(["/", "/admin"].map(u => fetch(ORIGIN + u, { cache: "no-store" })));
  if (!/frame-ancestors/.test(home.headers.get("content-security-policy") || "")) bad.push("_headers: 첫 화면에 보안 헤더가 없음");
  if (admin.headers.get("x-frame-options") !== "DENY") bad.push("_headers: 사장님 화면에 보안 헤더가 없음");
}

async function main(){
  const files = deployFiles();
  const home = Buffer.from(await (await fetch(ORIGIN + "/", { cache: "no-store" })).arrayBuffer()).toString("utf8").replace(/\r/g, "");
  const bad = [];
  await Promise.all(files.map(async f => {
    if (f === "_headers") return checkHeaders(bad);          /* 설정 파일이라 주소로 열리지 않는다 */
    const url = ORIGIN + (f === "index.html" ? "/" : "/" + f.replace(/\.html$/, ""));
    const r = await fetch(url, { cache: "no-store" });
    const buf = Buffer.from(await r.arrayBuffer());
    if (!r.ok) return bad.push(`${f}: 운영에 없음 (${r.status})`);
    if (f !== "index.html" && /\.html$/.test(f) === false && buf.toString("utf8").replace(/\r/g, "") === home)
      return bad.push(`${f}: 운영에 없음 (첫 화면으로 대신 응답)`);
    if (hash(buf, f) !== hash(fs.readFileSync(path.join(ROOT, f)), f)) bad.push(`${f}: 내용이 다름`);
  }));
  if (bad.length){
    console.error(`❌ 운영 사이트와 저장소가 달라요 (${bad.length}개):\n  ` + bad.sort().join("\n  "));
    console.error("\n운영에만 있는 새 파일은 이 도구가 찾지 못해요. 운영에 직접 올린 적이 있으면 그 파일을 먼저 저장소에 넣어 주세요.");
    process.exit(1);
  }
  console.log(`✅ 운영 사이트와 저장소가 같아요 (${files.length}개 파일)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e); process.exit(2); });
