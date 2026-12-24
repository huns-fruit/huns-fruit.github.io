# 처리 끝난 접수 사진 지우기

스위치는 기본 꺼짐이다. 사장님이 화면에서 켜야 지운다.
개인정보처리방침의 “사진 접수 자료는 보상 처리가 끝난 뒤 3개월 안에 삭제” 약속을 지키기 위한 기능이다. 저장소에서는 이 사진을 자동으로 지우는 기능을 찾지 못했다(운영 서버를 직접 확인한 것은 아니다).

## 규칙
- 처리가 끝난 접수의 **사진만** 지운다. 접수 내용, 처리 기록, 주문은 남긴다. 확인 중이거나 송금 승인만 한 접수는 지우지 않는다.
- 3개월이 되기 **이틀 전부터** 지운다. 하루 한 번 돌고, 한 번 실패해도 3개월을 넘기지 않게 하려는 것이다.
- 끝난 날짜는 `claim_guardian.reviews.changed_at`이다. 기록이 없는 옛 접수는 접수한 날부터 센다(`20261224170000_retail_claim_photos_basis.sql`).
- 택배 교환·환불에는 ‘처리 끝’ 기록이 없어 단추를 만들었다. 누른 날부터 센다. 사진을 지우기 전에는 되돌릴 수 있다. **누르지 않으면 지우지 않는다.**
- 사장님 화면(사진 접수 → 처리 끝난 사진 지우기)에 지울 건수가 먼저 나온다. 켤 때 그 건수를 서버가 다시 확인하고, 다르면 켜지지 않는다.
- 켜는 순간 지우지 않고 다음 새벽 3시 40분에 지운다. 하루 넘게 돌지 않거나 일부가 실패하면 화면에 알린다.
- 지운 사진은 되돌릴 수 없다. Supabase 백업에 얼마나 남는지는 확인하지 않았다.

## 파일
운영 서버에는 이 SQL과 `enable_cron.sql`을 넣었다(스위치 꺼짐).
`supabase/migrations/20261224150000_retail_claim_photos.sql`, `db/claim-photos/`, `js/claim-photos-admin.js`, `admin.html`, `js/admin.js`, `css/admin.css`, `js/parcel-ops.mjs`, `js/parcel-admin.mjs`, `parcel-admin.html`


## 멈추기
화면에서 끄거나 `db/claim-photos/disable_cron.sql`을 실행한다. 시험은 `feature/retail-member` 브랜치(아직 GitHub에 없음)의 `tools/test-claim-photos*.mjs`에 있다.
