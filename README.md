# 훈이네과일야채 단구점 소매몰

이 저장소가 소매몰의 **원본**입니다. 여기서 직접 고치고 `main` 에 올리면
1~2분 뒤 https://huns-fruit.github.io/ 에 반영됩니다.

- https://huns-fruit.github.io/ — 손님 화면 (계산대 QR 주소)
- https://huns-fruit.github.io/admin.html — 사장님 화면
- /shop.html · /shop-admin.html — 옛 주소 (새 주소로 넘김)

## 작업 규칙 (2026-11-29부터)

1. **고치기 전에 GitHub 최신본을 먼저 받습니다** (`git pull`). 다른 기기에서 올린 수정을 덮어쓰지 않기 위해서예요.
2. **이 저장소의 파일을 직접 고칩니다.** 예전 워크스페이스 `hoonie-retail/` 과 `build.py deploy` 로는 더 이상 올리지 않습니다.
   올리면 이 저장소에서 고친 내용이 덮어써집니다.
3. **JS·CSS 를 고치면 캐시 버전도 올립니다.** `index.html`·`admin.html` 의 `?v=날짜-이름` 을 새 값으로 바꿔야
   손님 휴대폰이 새 파일을 받습니다. (`core.js`·`catalog.js` 는 두 HTML 이 같이 쓰므로 둘 다 바꿉니다.)
4. **진짜 주문을 넣어 시험하지 않습니다.** 주문하기를 누르면 사장님 폰 알림이 가고 공용 DB에 주문이 남습니다.
   주문 흐름은 로컬에서 `fetch` 를 가짜로 바꿔 시험합니다.

## 파일

| 파일 | 내용 |
|---|---|
| `index.html` · `js/shop.js` · `css/shop.css` | 손님 화면 |
| `admin.html` · `js/admin.js` · `css/admin.css` | 사장님·직원 화면 |
| `js/core.js` | 두 화면이 같이 쓰는 것 (가게 정보, 공용 DB 연결, 주문 올리기) |
| `js/catalog.js` | 상품 목록·가격·사진 |
| `css/base.css` | 공통 스타일 |
