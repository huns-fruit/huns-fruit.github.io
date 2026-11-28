# CLAUDE.md

훈이네과일야채 단구점 소매몰 (GitHub Pages, https://huns-fruit.github.io/). 사장님과의 대화는 한국어로, 쉬운 말로 한다.

## 이 저장소가 원본이다

- 2026-11-29부터 이 저장소가 정본이다. 파일을 여기서 직접 고치고 `main` 에 커밋·푸시하면 배포된다.
- 예전 워크스페이스 `hoonie-retail/` 의 `python3 build.py deploy` 로 이 저장소를 덮어쓰지 않는다.
  그 워크스페이스에서 작업 중이라면 고친 내용을 이 저장소에 직접 옮기고, build 는 돌리지 않는다.
- 작업 전에 항상 `git pull` 로 최신본을 받는다. 여러 기기·세션이 같은 `main` 에 올린다.

## 고칠 때

- 빌드 도구 없음. 순수 HTML/CSS/JS, 전역 함수, `<script>` 순서: `core.js` → `catalog.js` → `shop.js` / `admin.js`.
- JS·CSS 를 바꾸면 `index.html`·`admin.html` 의 `?v=YYYYMMDD-이름` 캐시 버전을 같이 올린다.
  `core.js`·`catalog.js` 는 두 HTML 모두에서 올린다.
- 커밋 메시지는 한국어로, 기존 형식(`무엇을 · 캐시 버전 xxx`)을 따른다.

## 시험할 때

- 라이브 사이트에서 '주문하기'를 누르지 않는다: 공용 DB(Supabase `retail_orders`)에 실제 주문이 들어가고 사장님 폰(ntfy)에 알림이 간다.
- 주문 흐름은 로컬 서버로 띄우고 `window.fetch` 를 GET 이 아닌 요청만 가짜 응답으로 바꿔 시험한다.
  (재고 차감 RPC `decrement_catalog_stock` 도 쓰기이므로 막는다.)
- 사장님 화면은 로그인이 필요하다. 계정 정보를 입력하지 않는다.
