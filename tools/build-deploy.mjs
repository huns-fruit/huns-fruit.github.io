#!/usr/bin/env node
/* tools/build-deploy.mjs — 운영(Cloudflare Pages)에 올릴 폴더를 GitHub에 올라간 커밋에서만 만든다.
 *
 * 쓰는 법 (저장소 폴더에서):  node tools/build-deploy.mjs
 *   1) 고친 파일이 커밋되지 않았거나, GitHub에 푸시되지 않았으면 멈춘다.
 *   2) dist/ 폴더에 배포 파일만 모으고, dist/DEPLOYED_FROM.txt 에 커밋 번호를 적는다.
 *   3) 그 dist 폴더를 Cloudflare Pages 프로젝트 wonjuhunine-maintenance 에 올린다
 *      (대시보드 → Create deployment → 폴더 업로드). 올리기 전에 반드시 사장님 승인.
 *   올린 뒤 https://wonjuhunine.com/DEPLOYED_FROM.txt 를 열면 지금 운영이 어느 커밋인지 보인다.
 *
 * 운영 사이트에서 파일을 내려받아 고쳐 올리는 방식은 더 이상 쓰지 않는다 (2026-12-13).
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { deployFiles } from "./check-production.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();
const stop = msg => { console.error("❌ " + msg); process.exit(1); };

if (git("status", "--porcelain")) stop("커밋하지 않은 수정이 있어요. 먼저 커밋하고 GitHub에 푸시해 주세요.");
const branch = git("rev-parse", "--abbrev-ref", "HEAD");
const head = git("rev-parse", "HEAD");
git("fetch", "--quiet", "origin", branch);
let remote = "";
try { remote = git("rev-parse", "origin/" + branch); } catch { stop(`GitHub에 ${branch} 브랜치가 없어요. 먼저 푸시해 주세요.`); }
if (remote !== head) stop(`GitHub의 ${branch} 와 지금 폴더가 달라요. git pull / git push 로 맞춘 뒤 다시 해 주세요.`);
if (branch !== "cloudflare-retail-ready") console.warn(`⚠️ 운영 브랜치(cloudflare-retail-ready)가 아니라 ${branch} 에서 만들고 있어요. 시험용이 아니면 멈추세요.`);

const dist = path.join(ROOT, "dist");
fs.rmSync(dist, { recursive: true, force: true });
const files = deployFiles();
for (const f of files){
  const to = path.join(dist, f);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(path.join(ROOT, f), to);
}
fs.writeFileSync(path.join(dist, "DEPLOYED_FROM.txt"), `${branch} ${head}\n`);
console.log(`✅ dist/ 에 ${files.length}개 파일을 모았어요 (${branch} ${head.slice(0, 7)}).`);
console.log("   사장님 승인 후 Cloudflare Pages wonjuhunine-maintenance 에 dist 폴더를 올려 주세요.");
