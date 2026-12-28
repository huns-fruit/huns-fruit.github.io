// 실제 공지 배포 승인을 받은 당일에만 사용. 로컬 준비 도구이며 푸시·배포하지 않는다.
// node tools/prepare-sns-notice.mjs --today
import {readFileSync, writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {resolve} from "node:path";

export function prepare(root, now) {
  const day = new Date(now + 9*3600000).toISOString().slice(0,10);
  const file = resolve(root, "js/order-source.js");
  const script = readFileSync(file,"utf8");
  const marker = 'const noticeDay = "";';
  if (script.split(marker).length !== 2) throw Error("이미 공지일이 있거나 설정을 찾을 수 없어요. 최초 공지일을 유지하세요.");
  const edits = ["index.html","admin.html","parcel.html"].map(name => {
    const path = resolve(root,name);
    const html = readFileSync(path,"utf8");
    const tag = /(js\/order-source\.js\?v=)[\w.-]+/g;
    if (html.match(tag)?.length !== 1) throw Error(name+" 유입 기록 스크립트를 확인하세요.");
    return [path,html.replace(tag,(_,prefix)=>prefix+day.replaceAll("-","")+"-sns-notice")];
  });
  edits.push([file,script.replace(marker,'const noticeDay = "'+day+'";')]);
  for (const [path,content] of edits) writeFileSync(path,content);
  return day;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3 || process.argv[2] !== "--today") throw Error("실제 공지 배포 당일에만 --today 옵션으로 준비하세요.");
  const day = prepare(fileURLToPath(new URL("../",import.meta.url)),Date.now());
  console.log(day+" 공지 준비만 완료. 검증·커밋·푸시·배포 후 실제 공지일을 확인하세요. 날짜가 바뀌면 이전 준비본을 배포하지 마세요.");
}
