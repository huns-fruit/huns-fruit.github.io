# 회원, 회원가, 문자 (2026-12-26 제작, 운영 미반영)

## 올리기 전 사장님이 할 일
1. 솔라피 가입, 본인 확인, 발신번호 등록, 충전
2. 무료 수신거부 080 번호 준비 (솔라피에서 받을 수 있는지와 비용은 확인 필요)
3. API 키는 Supabase 비밀값 화면에 사장님이 직접 넣는다. 대화나 저장소에 적지 않는다.

## 올리는 순서 (각 단계 승인 후)
1. `cloudflare-retail-ready` 최신본을 합치고 시험을 다시 돌린다.
2. 운영의 `line_price`, `retail_card_prepare`, `toss-confirm` 이 저장소와 같은지 읽어서 확인한다.
3. `supabase/migrations/20261226160000_retail_members.sql` 실행. 꺼진 상태로 들어가 손님 화면은 그대로다.
4. `member-sms` 배포(--no-verify-jwt), 비밀값 SOLAPI_API_KEY, SOLAPI_API_SECRET, SMS_SENDER, SMS_CRON_SECRET.
   vault 에 `sms_cron_secret`(같은 값), `member_settings.function_url` 에 함수 주소.
5. `toss-confirm` 배포. 3번보다 먼저 하면 안 된다.
6. 개인정보처리방침에 회원 정보와 솔라피 위탁을 넣는다. 방침은 시행 7일 전에 알린다고 되어 있으니 날짜를 맞춘다.
7. 화면 배포, 사장님 화면 '회원·문자'에서 080 번호와 시험 번호 저장, 시험 문자, 그다음 '회원 기능 켜기'.

문제가 생기면 '회원 기능 끄기'만 눌러도 모두 일반 가격으로 돌아간다. 완전 되돌리기 SQL 은 `supabase/migrations/operations/20261226_retail_members_rollback.sql` (회원 명단도 지워짐).

## 시험
- 서버: `PGLITE=... node db/members/test/run.mjs`
- 손님 화면: `PW=... node tools/test-members-ui.cjs` · 사장님 화면: `PW=... node tools/test-members-admin.cjs`
- 카드: `node tools/test-card-safety.mjs`
