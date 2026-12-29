#!/usr/bin/env node
/* tools/build-guides.mjs — 검색·AI용 안내 페이지 5개와 sitemap.xml, 첫 화면 가게 정보표를 만든다.
 * 쓰는 법: node tools/build-guides.mjs  (글을 고칠 때는 이 파일만 고치고 다시 실행한다)
 * 가격과 품절은 글에 적지 않는다. js/guide.js 가 소매몰과 같은 상품표에서 그때그때 읽어 온다. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), SITE = "https://wonjuhunine.com", DAY = "2026-12-29", V = "20261229-guide1";
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const store = { "@type": "GroceryStore", "@id": SITE + "/#store", name: "훈이네과일야채 단구점", alternateName: ["훈이네과일야채", "훈이네 과일야채", "훈이네"], url: SITE + "/", telephone: "+82-33-765-1531",
  description: "강원 원주시 단구동에 있는 과일·채소 가게. 딸기, 귤, 사과, 배 등을 매장과 온라인에서 팔고 원주 시내로 배달합니다.", image: SITE + "/assets/photos/shushu-geumsil-1229.webp", currenciesAccepted: "KRW",
  address: { "@type": "PostalAddress", streetAddress: "단구로 398, 단관청솔3차아파트 상가동 101호", addressLocality: "원주시", addressRegion: "강원특별자치도", addressCountry: "KR" },
  areaServed: { "@type": "City", name: "원주시" }, sameAs: ["https://www.instagram.com/fruit_youth/", "https://cafe.naver.com/wonjuhunine", "https://www.band.us/page/91708412"],
  openingHoursSpecification: [{ "@type": "OpeningHoursSpecification", dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], opens: "09:00", closes: "20:00" }, { "@type": "OpeningHoursSpecification", dayOfWeek: "Sunday", opens: "10:00", closes: "20:00" }] };
const refund = ["과일이 상했거나 주문과 다르면 어떻게 하나요?", "교환하거나 환불해 드립니다. 다음 날 발견하셨다면 다음 날까지 알려 주세요. 사진과 함께 소매몰에 접수하거나 매장(033-765-1531)으로 전화하시면 됩니다. 단순히 마음이 바뀐 경우는 신선식품이라 반품이 어렵습니다."];
const pages = [
  { slug: "wonju-fruit", nav: "원주 과일가게", kind: "all", title: "원주 과일가게 훈이네과일야채 단구점 | 과일 배달·포장", h1: "원주에서 과일 살 곳을 찾으세요?",
    desc: "원주 단구동 과일가게 훈이네과일야채. 딸기·귤·사과·배를 매장에서 사거나 원주 시내 3만 원부터 무료배달로 받으세요. 위치, 영업시간, 배달 지역 안내.",
    lead: "훈이네과일야채 단구점은 원주시 단구동에 있는 과일·채소 가게입니다. 매장에서 바로 사거나, 온라인으로 주문해 배달이나 포장으로 받을 수 있습니다. 원주 시내는 3만 원부터 무료로 배달합니다.",
    secs: [["어떤 과일을 파나요?", "<p>겨울에는 딸기, 귤, 사과, 배를 중심으로 한라봉·천혜향·샤인머스켓·키위·블루베리 같은 과일을 팝니다. 양파, 대파, 고구마, 계란, 두부 같은 장거리도 함께 살 수 있습니다. 들어오는 상품은 날마다 달라집니다.</p>"],
      ["내게 맞는 과일 고르기", "<ul><li><b>집에서 편하게 먹을 때:</b> 이름에 ‘가정용’이나 ‘B급’이 붙은 상품을 먼저 보세요. 같은 과일 중 값이 낮은 편입니다.</li><li><b>아이 간식이나 한 끼 분량:</b> 딸기 500g 한 팩, 블루베리 한 팩, 바나나 한 송이처럼 작은 단위가 편합니다.</li><li><b>여럿이 나눠 먹을 때:</b> 귤 5kg, 배 5kg처럼 상자 단위를 비교해 보세요.</li></ul>"]],
    faq: [["원주에서 과일 배달되는 곳이 있나요?", "네. 훈이네과일야채 단구점이 원주 시내는 3만 원부터, 기업도시·태장동·우산동·흥업면은 5만 원부터 무료로 배달합니다. 계란 금액은 최소 주문 금액에서 빠집니다."],
      ["원주 과일 맛집을 찾는데, 맛있는 과일은 어떻게 고르나요?", "그날 어떤 과일이 좋은지는 들어온 상품마다 다릅니다. 매장(033-765-1531)에 전화해 단맛, 새콤한 정도, 드실 날을 말씀하시고 오늘 상품을 물어보세요."],
      ["몇 시까지 하나요?", "월요일부터 토요일은 오전 9시~오후 8시, 일요일은 오전 10시~오후 8시입니다. 일요일에는 배달 없이 매장과 포장만 합니다."], refund] },
  { slug: "wonju-strawberry", nav: "원주 딸기", kind: "strawberry", title: "원주 딸기 파는 곳 | 훈이네과일야채 단구점 딸기 배달·포장", h1: "원주에서 딸기, 어디서 살까요?", img: ["/assets/photos/shushu-geumsil-1229.webp", "훈이네과일야채 단구점에서 파는 슈슈금실딸기 500g 한 팩"],
    desc: "원주 단구동 훈이네과일야채에서 딸기를 500g 한 팩부터 살 수 있습니다. 3×4와 3×5, 스치딸기 번호의 차이와 배달·포장 방법을 알려 드립니다.",
    lead: "원주 단구동 훈이네과일야채 단구점에서 딸기를 500g 한 팩부터 1kg 상자까지 팝니다. 매장에서 바로 사거나 온라인으로 주문하면 됩니다.",
    secs: [["3×4와 3×5는 뭐가 다른가요?", "<p>한 팩에 든 딸기 개수가 다릅니다. 무게는 둘 다 500g이라, 개수가 적은 쪽의 알이 더 큽니다.</p><table><tr><th>표시</th><th>500g 한 팩</th><th>이럴 때</th></tr><tr><td>3×4</td><td>12알씩 2단, 24알</td><td>큰 알을 좋아할 때</td></tr><tr><td>3×5</td><td>15알씩 2단, 30알</td><td>여럿이 나눠 먹을 때</td></tr></table>"],
      ["스치딸기 1번~5번은 크기입니다", "<p>1번이 가장 크고 5번이 가장 작습니다. 큰 알을 그대로 드시려면 앞 번호를, 갈아 마시거나 요거트에 넣으시려면 뒤 번호를 보세요.</p>"],
      ["딸기 보관하는 법", "<p>씻지 않은 채로 냉장고에 넣고, 먹기 직전에 씻으세요. 물러진 알이 있으면 먼저 골라내고 되도록 빨리 드시는 게 좋습니다.</p>"]],
    faq: [["원주에서 딸기 배달되나요?", "네. 딸기를 포함해 3만 원이 넘으면 원주 시내로 무료배달합니다. 낮 12시 전 주문은 당일 또는 다음 날, 그 뒤 주문은 다음 배달일에 차례로 배달합니다."],
      ["딸기 한 팩만 살 수도 있나요?", "매장에 오시면 한 팩만 사셔도 됩니다. 온라인 주문은 포장 2만 원, 시내 배달 3만 원부터입니다."], refund] },
  { slug: "wonju-apple", nav: "원주 사과", kind: "apple", title: "원주 사과 파는 곳 | 훈이네과일야채 단구점 부사·가정용 사과", h1: "원주에서 사과 살 곳",
    desc: "원주 단구동 훈이네과일야채에서 부사사과, 양구사과, 가정용 사과를 봉지·개수·kg 단위로 살 수 있습니다. 고르는 법과 배달·포장 안내.",
    lead: "원주 단구동 훈이네과일야채 단구점에서 부사를 비롯한 사과를 낱개 묶음과 kg 단위로 팝니다. 산지는 상품마다 적어 두었습니다.",
    secs: [["가정용 사과는 어떤 때 좋은가요?", "<p>집에서 깎아 먹거나 갈아 마실 때 알맞습니다. 선물하실 거라면 매장에 먼저 전화해 그날 상품의 모양과 색을 확인하세요.</p>"],
      ["개수와 무게, 어떻게 비교하나요?", "<p>10개·20개로 파는 사과는 알 크기에 따라 무게가 달라집니다. 한 알씩 나눠 먹는다면 개수로, 값을 비교한다면 kg으로 적힌 상품끼리 보시면 쉽습니다.</p>"],
      ["사과 보관하는 법", "<p>비닐에 담아 냉장고에 넣어 두세요. 사과에서 나오는 가스가 다른 과일을 빨리 익게 하므로 따로 두는 게 좋습니다.</p>"]],
    faq: [["원주에서 사과 배달되나요?", "네. 다른 과일·채소와 합쳐 3만 원이 넘으면 원주 시내로 무료배달합니다. 기업도시·태장동·우산동·흥업면은 5만 원부터입니다."], refund] },
  { slug: "wonju-pear", nav: "원주 배", kind: "pear", title: "원주 배 파는 곳 | 훈이네과일야채 단구점 신고배", h1: "원주에서 배 살 곳",
    desc: "원주 단구동 훈이네과일야채에서 신고배를 봉지와 5kg 단위로 살 수 있습니다. 가정용 배 고르기, 보관법, 배달·포장 안내.",
    lead: "원주 단구동 훈이네과일야채 단구점에서 신고배를 팝니다. 조금만 드실 때는 봉지로, 넉넉히 두고 드실 때는 5kg 단위로 고르실 수 있습니다.",
    secs: [["봉지와 5kg, 무엇을 살까요?", "<p>며칠 안에 드실 만큼이면 봉지가 편합니다. 배숙을 만들거나 고기를 재우는 등 많이 쓰신다면 가정용 5kg을 비교해 보세요.</p>"],
      ["배 보관하는 법", "<p>한 알씩 종이로 싸서 냉장고에 넣으면 마르는 것을 줄일 수 있습니다. 사과와는 따로 두세요.</p>"]],
    faq: [["차례상이나 선물용 배도 있나요?", "그때그때 들어오는 상품이 다릅니다. 필요한 날짜와 개수를 매장(033-765-1531)에 먼저 물어봐 주세요."], refund] },
  { slug: "wonju-tangerine", nav: "원주 귤", kind: "tangerine", title: "원주 귤 파는 곳 | 훈이네과일야채 단구점 감귤·한라봉", h1: "원주에서 귤 살 곳",
    desc: "원주 단구동 훈이네과일야채에서 감귤을 5kg 단위로, 한라봉·천혜향·레드향도 살 수 있습니다. A급과 B급, S·M·L 크기 고르기와 배달 안내.",
    lead: "원주 단구동 훈이네과일야채 단구점에서 감귤을 5kg 단위로 팝니다. 한라봉, 천혜향, 레드향 같은 만감류도 들어옵니다.",
    secs: [["S·M·L은 귤 크기입니다", "<p>S가 작고 M, L, 2L로 갈수록 큽니다. 같은 5kg이라면 S가 개수는 더 많습니다. 한입에 먹기 편한 작은 귤을 찾으시면 S를, 큼직한 귤이 좋으시면 L을 보세요.</p>"],
      ["A급과 B급은 어떻게 고르나요?", "<p>겉모양이 중요하면 A급을, 집에서 편하게 드시면 B급을 비교해 보세요. B급은 값이 낮은 편입니다.</p>"],
      ["귤 보관하는 법", "<p>받으시면 상자를 열어 무른 귤부터 골라내세요. 서로 눌리지 않게 펴서 서늘하고 바람이 통하는 곳에 두시면 됩니다.</p>"]],
    faq: [["원주에서 귤 한 상자 배달되나요?", "네. 귤을 포함해 3만 원이 넘으면 원주 시내로 무료배달합니다. 모자란 금액은 딸기나 채소로 함께 채우셔도 됩니다."], refund] }
];
const strip = h => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const live = p => `<section id="live" data-kind="${p.kind}" hidden><h2>지금 살 수 있는 상품</h2><p class="note" id="liveAt"></p><ul id="liveList"></ul></section>`;
function html(p){
  const url = `${SITE}/${p.slug}`, ld = { "@context": "https://schema.org", "@graph": [store,
    { "@type": "WebPage", "@id": url, url, name: p.title, description: p.desc, inLanguage: "ko-KR", dateModified: DAY, about: { "@id": SITE + "/#store" } },
    { "@type": "FAQPage", mainEntity: p.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: strip(a) } })) }] };
  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#14573A">
<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.desc)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:locale" content="ko_KR">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/assets/photos/shushu-geumsil-1229.webp">
<link rel="icon" href="/assets/icons/apple-touch-icon.png?v=20261202-icon1">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css">
<link rel="stylesheet" href="/css/guide.css?v=${V}">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>
</head>
<body>
<header><a href="/">훈이네과일야채 <span>원주 단구점</span></a><a href="tel:0337651531">전화하기</a></header>
<main>
<h1>${esc(p.h1)}</h1>
<p class="lead">${esc(p.lead)}</p>
<p class="go"><a class="btn" href="/">오늘 가격 보고 주문하기</a><a class="btn sub" href="https://map.naver.com/p/search/${encodeURIComponent("훈이네과일야채 단구점")}">네이버 지도에서 보기</a></p>
${p.img ? `<img src="${p.img[0]}" alt="${esc(p.img[1])}" width="720" height="540">` : ""}
${p.kind === "all" ? "" : live(p)}
${p.secs.map(([h, b]) => `<section><h2>${esc(h)}</h2>${b}</section>`).join("\n")}
<section><h2>매장 위치와 배달</h2>
<dl><dt>주소</dt><dd>강원특별자치도 원주시 단구로 398, 단관청솔3차아파트 상가동 101호 (단구동)</dd>
<dt>전화</dt><dd><a href="tel:0337651531">033-765-1531</a></dd>
<dt>영업시간</dt><dd>월~토 09:00~20:00, 일 10:00~20:00</dd>
<dt>시내 배달</dt><dd>3만 원부터 무료. 낮 12시 전 주문은 당일 또는 다음 날 배달</dd>
<dt>그 외 배달</dt><dd>기업도시·태장동·우산동·흥업면 5만 원부터 무료</dd>
<dt>온라인 포장</dt><dd>2만 원부터. 매장에서 직접 사실 때는 금액 제한이 없습니다</dd>
<dt>쉬는 때</dt><dd>일요일은 배달이 없습니다. 매일 오후 6~9시는 배달 주문을, 오후 8~9시는 모든 온라인 주문을 쉽니다</dd></dl></section>
<section><h2>자주 묻는 질문</h2>
${p.faq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join("\n")}</section>
${p.kind === "all" ? live(p) : ""}
<nav><h2>다른 과일 보기</h2><p>${pages.filter(x => x !== p).map(x => `<a href="/${x.slug}">${x.nav}</a>`).join("")}</p></nav>
</main>
<footer>훈이네과일야채 단구점 · 대표 황관훈 · 사업자등록번호 421-28-01608<br>안내 내용 확인일 ${DAY}. 가격과 품절은 주문 화면을 기준으로 합니다.</footer>
<script>var state={catalog:{}};</script>
<script src="/js/guide.js?v=${V}" defer></script>
</body>
</html>
`;
}
for (const p of pages) fs.writeFileSync(path.join(ROOT, p.slug + ".html"), html(p));
fs.writeFileSync(path.join(ROOT, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${["", ...pages.map(p => p.slug)].map(s => `<url><loc>${SITE}/${s}</loc>${s ? `<lastmod>${DAY}</lastmod>` : ""}</url>`).join("\n")}\n</urlset>\n`);
fs.writeFileSync(path.join(ROOT, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
/* 첫 화면: 머리말의 표식 사이와 바닥글 한 줄만 바꾼다. 주문 코드는 건드리지 않는다. */
const f = path.join(ROOT, "index.html"); let h = fs.readFileSync(f, "utf8"); const nl = h.includes("\r\n") ? "\r\n" : "\n";
h = h.replace(/<!-- guide:head -->[\s\S]*?<!-- \/guide:head -->\r?\n/, "").replace(/[ \t]*<!-- guide:foot -->.*\r?\n/, "");
h = h.replace("</head>", `<!-- guide:head -->${nl}<link rel="canonical" href="${SITE}/">${nl}<meta name="google-site-verification" content="C1I64HqinxS0bib8r1f7FeqGd1XpsLFj3W2VOAbTSNc">${nl}<meta name="naver-site-verification" content="b936759c379b363c32c36f99e7ffcbf0b8ea3d1c">${nl}<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", ...store })}</script>${nl}<!-- /guide:head -->${nl}</head>`);
h = h.replace('    <p class="pf-copy">', `    <!-- guide:foot --><p class="pf-note">과일 안내: ${pages.map(p => `<a href="/${p.slug}">${p.nav}</a>`).join(" · ")}</p>${nl}    <p class="pf-copy">`);
fs.writeFileSync(f, h); console.log("안내 페이지", pages.length, "개와 sitemap.xml, robots.txt, 첫 화면 정보표를 만들었어요.");
