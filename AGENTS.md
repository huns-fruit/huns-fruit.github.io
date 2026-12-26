# CLAUDE.md (AGENTS.md 와 같은 내용)

훈이네과일야채 단구점 소매몰. 사장님과의 대화는 한국어로, 쉬운 말로 한다.

## 운영 주소와 원본

- 손님 화면: https://wonjuhunine.com/ · 사장님 화면: https://wonjuhunine.com/admin
- 호스팅: Cloudflare Pages 프로젝트 `wonjuhunine-maintenance` (직접 업로드 방식, Git 자동 배포 아님)
  - 운영 원본 주소: https://wonjuhunine-maintenance.pages.dev (wonjuhunine.com 과 같은 배포)
- **원본은 이 저장소의 `cloudflare-retail-ready` 브랜치다.** (2026-12-13 운영과 똑같이 맞춤)
- 옛 주소 https://huns-fruit.github.io/ 는 `main` 브랜치의 이동 안내 페이지다. `main` 에 소매몰 코드를 올리지 않는다.

## 절대 하지 말 것

- **운영 사이트에서 파일을 내려받아 고친 뒤 바로 올리지 않는다.** (12/5~12/12 이렇게 올려서 GitHub와 운영이 9번 어긋났다)
- GitHub에 커밋·푸시하지 않은 코드를 운영에 올리지 않는다.
- 사장님 승인 없이 운영에 배포하지 않는다.
- `cleanup/code-review-20261212` 등 옛 브랜치를 운영에 올리지 않는다 (운영 기능이 빠진 옛 코드다).

## 고치고 올리는 순서

1. `git pull` 로 최신본을 받는다 (여러 기기·세션이 같은 브랜치에 올린다).
2. `node tools/check-production.mjs` — ✅ 가 나와야 시작한다. ❌ 면 누군가 운영에 직접 올린 것이니 그 내용부터 저장소에 옮긴다.
3. 파일을 고친다. JS·CSS 를 바꾸면 `index.html`·`admin.html` 의 `?v=YYYYMMDD-이름` 캐시 버전을 같이 올린다.
4. 커밋하고 `cloudflare-retail-ready` 에 푸시한다. 커밋 메시지는 한국어, `무엇을 · 캐시 버전 xxx` 형식.
5. `node tools/build-deploy.mjs` — 커밋·푸시가 안 됐으면 멈춘다. 통과하면 `dist/` 가 생긴다.
6. 사장님 승인 후 Cloudflare 대시보드 → wonjuhunine-maintenance → Create deployment 에 `dist` 폴더를 올린다.
7. 올린 뒤 `node tools/check-production.mjs` 로 ✅ 를 확인한다. https://wonjuhunine.com/DEPLOYED_FROM.txt 에 커밋 번호가 보인다.

## 서버(Supabase `hoonie-shop`)

- 새 상품을 `js/catalog.js` 에 넣거나 기본 가격을 바꾸면 서버 가격표(`retail_private.price_catalog`)도 맞춰야 한다. 안 맞으면 주문이 "상품 가격이나 판매 조건이 바뀌었어요"로 거절된다 (12/3~5 실패 81건의 원인).
- 회원 기능(`docs-members.md`)을 적용한 뒤에는 `retail_private.line_price` 를 통째로 바꾸지 않는다. 원래 가격 계산은 `line_price_regular` 에 있다. `line_price` 를 덮으면 회원 주문이 모두 거절된다.
- SQL 을 Supabase 에서 실행했으면 그 SQL 도 `supabase/migrations/` 에 커밋한다.

## 시험할 때

- 라이브 사이트에서 '주문하기'를 누르지 않는다: 공용 DB(`retail_orders`)에 실제 주문이 들어가고 사장님 폰 알림이 간다.
- 주문 흐름은 로컬 서버로 띄우고 `window.fetch` 의 GET 이 아닌 요청만 가짜 응답으로 바꿔 시험한다 (`decrement_catalog_stock` 도 막는다).
- 사장님 화면은 로그인이 필요하다. 계정 정보를 입력하지 않는다.

## 파일

- 빌드 도구 없음. 순수 HTML/CSS/JS. `<script>` 순서: `core.js` → `catalog.js` → `business.js` → `claim-flow.js` → `shop.js` / `admin.js`.
- 손님: `index.html` · `js/shop.js` · `css/shop.css` / 사장님: `admin.html` · `js/admin.js` / 공용: `js/core.js`, `js/catalog.js`
- 사업자: `js/business.js` · 사진 접수: `js/claim-flow.js`, `claim-account.html` · 문의: `js/inquiries.js`
- 택배: `parcel.html`, `parcel-admin.html`, `js/parcel*.js|mjs` · 특가 알림: `js/push.js`, `sw.js`
- `db/`, `supabase/`, `tools/`, `*.md` 는 배포되지 않는다.
