/* claim-photos-admin.js — 사장님 화면(사진 접수): 처리 끝난 접수 사진을 3개월 안에 지우기. 지정된 사장님 계정에서만 열린다. */
const ClaimPhotos = (() => {
  const el = x => document.getElementById(x);
  const day = t => new Date(t).toLocaleDateString("ko-KR", {timeZone:"Asia/Seoul"});
  const time = t => new Date(t).toLocaleString("ko-KR", {timeZone:"Asia/Seoul"});
  const say = t => { el("cphMsg").textContent = t || ""; };
  let now = null;
  async function load() {
    const d = now = await sbRpc("retail_claim_photos_status", {}, 10000), last = d.runs[0];
    el("cphOn").checked = d.enabled; el("cphOn").disabled = false;
    el("cphWarn").textContent = d.stopped ? "하루 넘게 돌지 않았어요. 사진이 지워지지 않고 있어요." : last && (last.claims === null || last.parcels === null) ? "지난번에 일부 사진을 지우지 못했어요." : "";
    el("cphNow").textContent = d.due ? "지금 지울 때가 된 접수 " + d.due + "건 · 사진 " + d.duePhotos + "장 · 약 " + Math.max(0.1, d.dueBytes / 1048576).toFixed(1) + "MB" : "지금 지울 때가 된 사진이 없어요.";
    el("cphSoon").textContent = "처리가 끝나 기다리는 접수 " + d.waiting + "건 (30일 안에 지울 접수 " + d.soon + "건)" + (d.unknown ? " · 끝난 날짜 기록이 없는 접수 " + d.unknown + "건은 켠 뒤 처음 도는 날부터 세요." : "");
    el("cphList").innerHTML = d.list.map(x => "<li>" + (x.src === "parcel" ? "택배 " : "") + esc(x.label || "상품") + " · 사진 " + x.photos + "장 · " + day(x.closedAt) + " 처리 끝 · …" + esc(x.id) + "</li>").join("") + (d.due > d.list.length ? "<li>그 밖에 " + (d.due - d.list.length) + "건</li>" : "");
    el("cphRuns").innerHTML = d.runs.map(r => "<li>" + time(r.at) + " · " + (r.claims === null ? "사진 접수 실패" : "사진 접수 " + r.claims + "건") + " · " + (r.parcels === null ? "택배 실패" : "택배 " + r.parcels + "건") + "</li>").join("") || "<li>아직 지운 적이 없어요.</li>";
  }
  const fail = e => { now = null; el("cphOn").disabled = true; say(e?.status === 403 ? "지정된 사장님 계정에서만 볼 수 있어요." : "불러오지 못했어요. 새로고침을 눌러 주세요."); };
  async function change() {
    const c = el("cphOn"), on = c.checked;
    if (!now) return;
    if (on && !window.confirm((now.due ? "다음 새벽에 접수 " + now.due + "건의 사진 " + now.duePhotos + "장을 지워요." : "지금 지울 사진은 없어요.") + "\n그 뒤로도 처리가 끝난 접수의 사진을 3개월 안에 저절로 지워요. 지운 사진은 되돌릴 수 없어요.\n접수 내용과 처리 기록은 남아요. 켤까요?")) { c.checked = false; return; }
    c.disabled = true;
    try {
      const r = await sbRpc("retail_claim_photos_set", {p_on:on, p_expect:on ? now.due : null}, 10000);
      await load(); say(r === "saved" ? "저장했어요." : "그 사이 지울 건수가 바뀌었어요. 다시 확인하고 켜 주세요.");
    } catch { try { await load(); say("저장하지 못했어요. 다시 눌러 주세요."); } catch (e) { fail(e); } }
  }
  function mount() {
    const box = el("cphPanel"); box.hidden = false;
    const open = () => { say(""); load().catch(fail); };
    box.addEventListener("toggle", () => { if (box.open) open(); });
    el("cphRefresh").onclick = open; el("cphOn").onchange = change;
  }
  return {mount};
})();
