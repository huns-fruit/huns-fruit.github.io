# CLAUDE.md

훈이네과일야채 단구점 소매몰. 사장님과의 대화는 한국어로, 쉬운 말로 한다.

## 배포 (2026-12-05부터)

- **실제 소매몰 = `cloudflare-retail-ready` 브랜치 → https://wonjuhunine.com/** (Cloudflare Pages). 여기에 커밋·푸시하면 배포된다.
- `main` 은 옛 주소 https://huns-fruit.github.io/ 의 '새 주소 안내' 페이지뿐이다. 소매몰 수정을 `main` 에 올리지 않는다.
- 작업 전에 항상 `git checkout cloudflare-retail-ready && git pull` 로 최신본을 받는다. 여러 기기·세션이 같은 브랜치에 올린다.
- 예전 워크스페이스 `hoonie-retail/` 의 `python3 build.py deploy` 로 이 저장소를 덮어쓰지 않는다.

## 고칠 때

- 빌드 도구 없음. 순수 HTML/CSS/JS, 전역 함수.
  `<script>` 순서: `core.js` → `catalog.js` → `js/shop/1~6` (손님) 또는 `js/admin/1~6` (사장님).
  시작 코드(`init()`·`authStart()`)는 마지막 파일에만 둔다. 파일 맨 위(함수 밖)에서 다른 파일의 함수를 부르지 않는다.
- JS·CSS 를 바꾸면 `index.html`·`admin.html` 의 `?v=YYYYMMDD-이름` 캐시 버전을 같이 올린다.
  `core.js`·`catalog.js` 는 두 HTML 모두에서 올린다. `js/shop/*`·`js/admin/*` 는 같은 폴더 파일을 같은 버전으로 올린다.
- **상품 추가·기본 가격 변경·`CLEARANCE` 변경 뒤에는 `node tools/price-snapshot.mjs --check`.**
  다르면 `--write` 로 SQL 을 만들어 커밋하고, 사장님께 Supabase SQL Editor 에서 실행해 달라고 안내한다
  (서버 가격표에 없는 상품·다른 기본가는 주문이 거절된다).
- 날짜가 지난 행사·점검 설정(`CLEARANCE` 줄, `PAUSE_EXTEND_DAY`, `DELIVERY_STOP_DAY`)은 끝나면 비운다.
- 커밋 메시지는 한국어로, 기존 형식(`무엇을 · 캐시 버전 xxx`)을 따른다.

## 시험할 때

- 라이브 사이트에서 '주문하기'를 누르지 않는다: 공용 DB(Supabase `retail_orders`)에 실제 주문이 들어가고 사장님 폰(ntfy)에 알림이 간다.
- 주문 흐름은 로컬 서버로 띄우고 `window.fetch` 를 GET 이 아닌 요청만 가짜 응답으로 바꿔 시험한다.
  (재고 차감 RPC `decrement_catalog_stock` 도 쓰기이므로 막는다.)
- 사장님 화면은 로그인이 필요하다. 계정 정보를 입력하지 않는다.
