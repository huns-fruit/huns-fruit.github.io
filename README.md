# 훈이네과일야채 단구점 소매몰

이 저장소가 소매몰의 **원본**입니다.

## 어디로 배포되나 (2026-12-05부터)

| 브랜치 | 주소 | 하는 일 |
|---|---|---|
| **`cloudflare-retail-ready`** | **https://wonjuhunine.com/** (손님) · https://wonjuhunine.com/admin.html (사장님) | **실제 소매몰.** 여기에 올리면 1~2분 뒤 손님 화면에 반영돼요 (Cloudflare Pages). |
| `main` | https://huns-fruit.github.io/ | 옛 주소. 새 주소로 넘겨 주는 안내 페이지만 있어요. **소매몰을 고치려고 main 을 고치면 안 돼요.** |
| `cloudflare-staging` · `cloudflare-retail-private-qa` | (시험용) | 큰 변경을 먼저 시험해 보는 곳 |

## 작업 규칙

1. **고치기 전에 최신본을 받습니다.** `git checkout cloudflare-retail-ready && git pull`
   다른 기기·세션에서 올린 수정을 덮어쓰지 않기 위해서예요.
2. **이 저장소의 파일을 직접 고칩니다.** 예전 워크스페이스 `hoonie-retail/` 과 `build.py deploy` 는 쓰지 않습니다.
3. **JS·CSS 를 고치면 캐시 버전도 올립니다.** `index.html`·`admin.html` 의 `?v=날짜-이름` 을 새 값으로 바꿔야
   손님 휴대폰이 새 파일을 받습니다. (`core.js`·`catalog.js` 는 두 HTML 이 같이 쓰므로 둘 다 바꿉니다.)
4. **상품을 넣거나 기본 가격을 바꾸면 서버 가격표도 맞춥니다.** (아래 '서버 가격표' 참고)
5. **진짜 주문을 넣어 시험하지 않습니다.** 주문하기를 누르면 사장님 폰 알림이 가고 공용 DB에 주문이 남습니다.
   주문 흐름은 로컬에서 `fetch` 를 가짜로 바꿔 시험합니다.

## 서버 가격표 (꼭 같이 맞추기)

손님이 주문하면 서버가 장바구니 가격을 **서버 가격표**와 다시 맞춰 봅니다.
서버 가격표에 없는 상품이나 기본 가격이 다른 상품이 있으면 주문이 거절됩니다
("상품 가격이나 판매 조건이 바뀌었어요").

- `js/catalog.js` 에 상품을 넣거나, 상품의 기본 `price` 를 바꾸거나, 손님 화면 `CLEARANCE`(시간 정한 떨이)를 바꾸면:
  1. `node tools/price-snapshot.mjs --write` → `supabase/migrations/` 에 SQL 이 생깁니다.
  2. 그 SQL 을 Supabase → SQL Editor 에 붙여 넣어 실행합니다.
  3. 코드와 SQL·`supabase/price-snapshot.json` 을 같이 커밋합니다.
- `node tools/price-snapshot.mjs --check` 로 맞는지 볼 수 있어요. GitHub 에 올리면 자동으로 확인하고, 다르면 빨간 X 가 뜹니다.
- 사장님 페이지에서 고친 가격·포장가는 공용 DB(`app_state`)에 있어서 이 작업이 필요 없어요.

## 파일

| 파일 | 내용 |
|---|---|
| `index.html` · `css/shop.css` | 손님 화면 |
| `js/shop/1-sync.js` | 공용 DB와 상품·주문 상태 맞추기, 배달 권역 |
| `js/shop/2-rules.js` | 가격·떨이(`CLEARANCE`)·등급·포장만·마감/점검 시간 규칙 |
| `js/shop/3-orders.js` | 받는 시간·일요일 규칙, 주문 저장, 입금·토스 결제, 새 주문 알림 |
| `js/shop/4-menu.js` | 금액 계산·최소주문, 배달/포장 탭, 메뉴 목록, 오늘의 행사, 담기 |
| `js/shop/5-cart.js` | 장바구니, 옵션 시트, 사진 접수, 약관, 화면 전환, 점검 화면 |
| `js/shop/6-checkout.js` | 주문서, 주문 완료, 이벤트 연결, 시작 |
| `admin.html` · `css/admin.css` | 사장님·직원 화면 |
| `js/admin/1-catalog.js` | 상품 정보 저장, 입금 확인, 사진 접수 동기화 |
| `js/admin/2-alerts.js` | 새 주문 알림음·감지, 화면 꺼짐 방지 |
| `js/admin/3-orders.js` | 주문 목록, 단골, 도매몰 권하기, 막은 손님 |
| `js/admin/4-print.js` | 영수증·가게 프린터, 주문 취소, 사진 접수 처리 |
| `js/admin/5-manage.js` | 상품 관리, 주문 보안 로그·새 주문 알림 주제, 푸시 알림 관리 |
| `js/admin/6-boot.js` | 탭, 이벤트, 로그인·권한, 시작 |
| `js/core.js` | 두 화면이 같이 쓰는 것 (가게 정보, 공용 DB 연결, 주문 올리기) |
| `js/catalog.js` | 상품 목록·가격·사진 |
| `js/push.js` · `sw.js` | 손님 특가 알림(웹 푸시) |
| `css/base.css` | 공통 스타일 |
| `tools/price-snapshot.mjs` | 서버 가격표 확인·SQL 만들기 |
| `supabase/migrations/` | 서버(DB) 변경 SQL |

JS 파일은 모두 전역 함수를 쓰고 HTML 에서 번호 순서대로 불러옵니다. 시작 코드(`init()` · `authStart()`)는 마지막 파일에만 있습니다.

## 새 주문 알림 (ntfy)

사장님 화면 → 🛡️ 주문 보안 로그 → ⚙️ 주문 보안 설정 맨 아래 **📲 새 주문 알림** 에서 비밀 주제를 만들 수 있어요.
비밀 주제를 넣으면 서버가 그 주제로 알림을 보내고, 손님 화면 코드에 적힌 공개 주제는 쓰지 않아요.
휴대폰 ntfy 앱에서 새 주제를 구독하고 시험 알림을 확인한 뒤 바꾸세요. 잘 오면 옛 주제 구독은 지워도 돼요.
