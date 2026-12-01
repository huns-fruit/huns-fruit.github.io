# 웹푸시(특가 알림) — 반영 순서와 실기기 검수

브랜치 `feature/web-push`. **사장님 검수·승인 전에는 운영(hoonie-shop·main)에 반영하지 않는다.**
기존 사장님용 새 주문 ntfy 알림은 그대로다(이 기능과 별개).

## 구성
| 파일 | 내용 |
|---|---|
| `db/push/003_web_push.sql` · `003_rollback.sql` | 구독·동의 기록·발송·결과 표, 손님/사장님/발송 함수, 예약 깨우기·정리(pg_cron). 001·002 다음에 실행 |
| `supabase/functions/push-send/index.ts` · `core.js` | 실제 발송(Edge Function). VAPID 비밀키는 이 함수 비밀값에만 |
| `sw.js` · `manifest.webmanifest` · `assets/icons/*` | 알림 받기·누르기(캐시 없음), 아이폰 홈 화면 추가용 정보·아이콘 |
| `js/push.js` · `css/push.css` | 손님 화면 🔔 버튼, 기종별 안내, 광고 수신 동의·해지 |
| `js/admin.js` · `admin.html` · `css/admin.css` | 사장님 '📣 푸시 알림 관리' 탭 |
| `js/shop.js` | 개인정보처리방침 문구(특가 알림·주문 보안 기록 추가, 시행일 12/8) |
| `db/push/test/*` | 시험 (아래) |

## 1. 실기기 검수 (운영 전, 시험 환경)
아이폰·갤럭시는 실제 휴대폰으로만 확인할 수 있다. 운영을 건드리지 않도록 **시험 Supabase + 시험 사이트**에서 한다.
1. 시험 Supabase 프로젝트(무료): `security/test/10_test_project_setup.sql` → `security/001` → `security/002` → `push/003` 실행
2. VAPID 키 만들기(검수자 컴퓨터): `npx web-push generate-vapid-keys`
   - 공개키: `update push_config set vapid_public_key='<공개키>', function_url='https://<시험ref>.supabase.co/functions/v1/push-send';`
   - 비밀키: 아래 3번 함수 비밀값에만 (채팅·코드·커밋에 넣지 않는다)
3. Edge Function 배포: `supabase functions deploy push-send --no-verify-jwt --project-ref <시험ref>`
   (또는 대시보드 Edge Functions → 새 함수 `push-send` → `index.ts`·`core.js` 붙여넣기 → **Verify JWT 끄기**)
   비밀값: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT=mailto:hhh3350@naver.com`, `PUSH_CRON_SECRET=<임의 긴 문자>`
4. 예약용 비밀: SQL `select vault.create_secret('<PUSH_CRON_SECRET 과 같은 값>', 'push_cron_secret');`
5. 시험 사이트: 이 브랜치를 다른 GitHub 저장소(무료 Pages)에 올리고 `js/core.js`·`sw.js` 의 `SB_URL`·`SB_KEY` 를 시험 프로젝트 값으로,
   함수 비밀값 `ALLOW_ORIGIN` 에 시험 사이트 주소를 넣는다. 시험 사이트에서도 주문하기는 누르지 않는다(시험 DB 라도 습관).
6. 확인 목록
   - [ ] 갤럭시 Chrome·삼성 인터넷: 🔔 → 동의 → 허용 → '신청 완료' 알림이 뜸
   - [ ] 아이폰 Safari: 🔔 → 홈 화면 추가 안내대로 추가 → 홈 아이콘으로 열기 → 동의 → 허용 → '신청 완료' 알림
   - [ ] 카카오톡에서 연 링크: '브라우저로 열기' 동작
   - [ ] 사장님 화면(아이폰은 홈 화면 추가 후) → '이 기기를 테스트 기기로 등록' → '내 폰으로 테스트' 수신
   - [ ] 화면을 끈 상태·브라우저를 닫은 상태에서도 수신, 알림을 누르면 지정한 화면(#deals 등)이 열림
   - [ ] 전체 발송·예약 발송(5분 뒤) 수신, 발송 내역의 성공·클릭 수
   - [ ] 알림 끄기 후 다음 발송을 받지 않음 · 휴대폰 설정에서 알림을 끄면 다음 발송 때 '만료'로 정리
   - [ ] 밤 9시 이후 전체 광고 발송이 거절됨
   - [ ] 주문 흐름(로컬 시험)·보안 로그·기존 탭 정상

## 2. 운영 반영 (검수 통과 + 사장님 승인 후)
1. 백업(Table Editor → CSV): `retail_orders`, `app_state`
2. hoonie-shop SQL Editor: `db/push/003_web_push.sql`
3. VAPID 키를 **새로** 만들어(시험 키 재사용 금지) 공개키·함수 주소를 `push_config` 에, 비밀키를 함수 비밀값에
4. `push-send` 배포 + 비밀값 + Vault `push_cron_secret`
5. 브랜치를 `main` 에 합쳐 배포
6. 개인정보처리방침: 시행일(12/8) 7일 전 공지 규칙 — 배포일이 늦어지면 시행일을 배포일+7일로 고친다
7. 사장님 폰을 테스트 기기로 등록 → 테스트 발송 확인

문제가 생기면: 사장님 화면에서 발송만 멈추면 되고(보내지 않으면 아무 일도 없음), 화면은 `git revert`,
DB 는 `003_rollback.sql`(동의 기록은 먼저 CSV 로 내려받아 보관).

## 3. 비용
| 항목 | 무료 한도 | 예상 사용 |
|---|---|---|
| Web Push 전달(Google·Apple) | 무료 | 무제한 |
| Supabase Edge Function 호출 | 월 50만 회 | 발송 1건 = 1회 (월 수십 회) |
| pg_cron 1분 깨우기 | DB 안에서 실행 | 예약이 있을 때만 함수 호출 |
| DB 용량(500MB 중 현재 28MB) | — | 구독 1만 명이어도 수 MB |
**예상 추가 비용 0원.** 유료(Pro, 월 $25)가 필요해지는 경우는 위 한도를 크게 넘을 때뿐이고, 그 전에 사장님 승인을 받는다.

## 4. 시험 (로컬, 운영과 무관)
```bash
python3 db/push/test/run_push_tests.py
WP_DIR=<web-push·http_ece 설치 폴더> node db/push/test/sender_test.mjs
WP_DIR=<…> DENO=<deno> node db/push/test/edge_local_test.mjs
node db/push/test/sw_test.js
```
브라우저 시험(`push_shop_test.js`, `push_admin_test.js`)은 저장소 폴더에서 `python3 -m http.server 8765 --bind 127.0.0.1` 을 띄운 뒤 실행.

## 5. 나중에 할 것
- 동의 2년 재확인(정보통신망법): 사장님 탭에 대상 수가 보임 → 재확인 알림·자동 해지 기능 추가
- 문자·카카오톡: `push_sends.channel` 에 'sms'·'kakao' 를 더하고 발송 함수만 추가 (유료 대행사 — 사전 승인)
- 주문 상태 알림(배달 출발 등): 같은 구독을 쓰되 주문과 기기를 잇는 동의가 따로 필요
