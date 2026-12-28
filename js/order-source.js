/* 홍보 통계 전용. 방문 로그를 전송하지 않고 주문에 짧은 분류값 하나만 붙인다. */
(function () {
  "use strict";
  const names = new Map(Object.entries({
    threads:"스레드", instagram:"인스타그램", naverblog:"네이버 블로그",
    navercafe:"훈이네 카페", soso:"소소마켓", cafe:"네이버 카페 · 구분 불가",
    naverplace:"네이버 플레이스", band:"밴드", daangn:"당근",
    naversearch:"네이버 검색", kakao:"카카오톡", facebook:"페이스북", youtube:"유튜브"
  }));
  const aliases = new Map(Object.entries({
    ig:"instagram", insta:"instagram", thread:"threads", naver_blog:"naverblog",
    blog:"naverblog", naver_cafe:"navercafe", wonjuhunine:"navercafe",
    naver_place:"naverplace", place:"naverplace", wonjusmallmarket:"soso",
    sosomarket:"soso", naverband:"band", naver_band:"band", kakaotalk:"kakao", fb:"facebook"
  }));
  const domains = [
    ["threads.com","threads"], ["threads.net","threads"], ["instagram.com","instagram"],
    ["blog.naver.com","naverblog"], ["cafe.naver.com","cafe"],
    ["place.naver.com","naverplace"], ["search.naver.com","naversearch"],
    ["band.us","band"], ["daangn.com","daangn"],
    ["facebook.com","facebook"], ["youtube.com","youtube"], ["youtu.be","youtube"]
  ];
  const key = "hunine_entry_v2";
  const day = () => new Date(Date.now() + 32400000).toISOString().slice(0,10);
  let entry;
  function parse(value) {
    const m = typeof value === "string" && /^(link|ref):([a-z]+)$/.exec(value);
    if (m && names.has(m[2])) return {code:m[2], label:names.get(m[2]), via:m[1]};
    if (value == null) return {code:"legacy", label:"기록 없음", via:null};
    return {code:"unknown", label:"출처 미확인", via:null};
  }
  function match(search, referrer) {
    const q = new URLSearchParams(search);
    if (q.has("payment") || q.has("parcelPay") || q.has("paymentKey")) return "";
    const tags = q.getAll("utm_source");
    if (tags.length === 1) {
      const tag = tags[0].trim().toLowerCase().replace(/-/g,"_");
      const code = aliases.get(tag) || tag;
      if (names.has(code)) return "link:" + code;
    }
    if (!referrer) return "";
    let url;
    try { url = new URL(referrer); } catch { return ""; }
    if (!/^https?:$/.test(url.protocol)) return "";
    const host = url.hostname.toLowerCase();
    const hit = domains.find(([d]) => host === d || host.endsWith("." + d));
    if (!hit) return "";
    // 네이버 카페는 보통 도메인만 전달한다. 글 주소가 보일 때만 개별 카페로 분류한다.
    if (hit[1] === "cafe") {
      if (/^\/wonjusmallmarket(?:\/|$)/i.test(url.pathname)) return "ref:soso";
      if (/^\/wonjuhunine(?:\/|$)/i.test(url.pathname)) return "ref:navercafe";
    }
    return "ref:" + hit[1];
  }
  function capture() {
    const today = day();
    try { entry = JSON.parse(sessionStorage.getItem(key)); } catch {}
    if (entry && entry.day === today && parse(entry.value).via) return;
    entry = null;
    try { sessionStorage.removeItem(key); } catch {}
    const value = match(location.search, document.referrer);
    if (!value) return;
    entry = {day:today, value};
    try { sessionStorage.setItem(key, JSON.stringify(entry)); } catch {}
  }
  function current() {
    return entry && entry.day === day() ? entry.value : "unknown";
  }
  window.HunineSource = Object.freeze({parse, current, capture});
})();
