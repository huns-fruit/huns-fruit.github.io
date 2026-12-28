/* 홍보 통계 전용. 방문 로그를 전송하지 않고 주문에 짧은 분류값 하나만 붙인다. */
(function () {
  "use strict";
  const names = new Map(Object.entries({
    threads:"스레드", instagram:"인스타그램", naverblog:"네이버 블로그",
    navercafe:"훈이네 카페", soso:"소소마켓", cafe:"네이버 카페 · 구분 불가",
    naverplace:"네이버 플레이스", band:"밴드", daangn:"당근",
    naversearch:"네이버 검색", kakao:"카카오톡", facebook:"페이스북", youtube:"유튜브",
    qr:"인쇄물 QR", other:"기타 검색·사이트"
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
    ["facebook.com","facebook"], ["youtube.com","youtube"], ["youtu.be","youtube"],
    ["google.com","other"], ["google.co.kr","other"], ["daum.net","other"], ["naver.com","other"]
  ];
  // 공지 배포 당일에만 최초 1회 설정. 미공지·잘못된 날짜는 기록을 시작하지 않는다.
  const noticeDay = "2026-12-28";
  const key = "hunine_entry_v3";
  const ttl = 3 * 3600000;
  function schedule(day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    const midnight = Date.parse(day + "T00:00:00Z");
    if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0,10) !== day) return null;
    // 공지일 + 7일이 지난 다음 날 한국 00시. 공지한 시각과 무관하게 하루 단위로 계산한다.
    const effective = new Date(midnight + 8 * 86400000).toISOString().slice(0,10);
    return Object.freeze({announced:day, effective, start:Date.parse(effective + "T00:00:00+09:00")});
  }
  const notice = schedule(noticeDay);
  let entry, started = false, loading;
  function parse(value) {
    const m = typeof value === "string" && /^(link|ref):([a-z]+)$/.exec(value);
    if (m && names.has(m[2]) && !(m[1] === "ref" && m[2] === "qr")) return {code:m[2], label:names.get(m[2]), via:m[1]};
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
      if (names.has(code) && code !== "other") return "link:" + code;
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
  function fresh(e, now) {
    return e && Number.isFinite(e.at) && e.at >= notice.start && e.at <= now && now - e.at < ttl && parse(e.value).via;
  }
  let serverTime, elapsedAt, deviceAt;
  // 절전 중 단조 시계가 멈추는 기기에서도 탭 기록을 오래 쓰지 않는다.
  function clock() { return serverTime + Math.max(performance.now() - elapsedAt, Date.now() - deviceAt); }
  async function start() {
    if (!notice) return;
    // 기기 시계가 빨라도 먼저 수집하지 않는다. 시각을 모르면 주문에 아무 값도 덧붙이지 않는다.
    const r = await fetch("/js/order-source.js", {method:"HEAD", cache:"no-store",
      credentials:"omit", referrerPolicy:"no-referrer", redirect:"error"});
    const now = Date.parse(r.headers.get("date"));
    if (!r.ok || !Number.isFinite(now) || now < notice.start) return;
    serverTime = now;
    elapsedAt = performance.now();
    deviceAt = Date.now();
    const value = match(location.search, document.referrer);
    try { entry = JSON.parse(sessionStorage.getItem(key)); } catch {}
    if (!fresh(entry,now)) {
      entry = null;
      try { sessionStorage.removeItem(key); } catch {}
    }
    // 첫 명시 링크가 추정 유입보다 우선한다. 다시 열어도 만료 시간을 늘리지 않는다.
    if (value && (!entry || (parse(entry.value).via === "ref" && parse(value).via === "link"))) {
      entry = {at:now, value};
      try { sessionStorage.setItem(key, JSON.stringify(entry)); } catch {}
    }
    started = true;
  }
  function capture() {
    if (!loading) loading = start().catch(() => {});
    return loading;
  }
  function current() {
    if (!started) return undefined;
    if (fresh(entry,clock())) return entry.value;
    if (entry) {
      try { sessionStorage.removeItem(key); } catch {}
      entry = null;
    }
    return "unknown";
  }
  window.HunineSource = Object.freeze({parse, current, capture, notice});
})();
