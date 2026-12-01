# 인수인계 — 소매몰 주문 보안 작업 (2026-12-01)

다음 담당자(사람·AI 모두)가 이 문서만 보고 이어서 할 수 있게 정리했다.
먼저 저장소 루트의 `CLAUDE.md`(작업 규칙)와 이 폴더의 `README.md`(반영 순서)를 읽는다.

## 1. 목표 (사장님 요청 요약)
- 같은 번호 30초 연속 주문 차단, 10분 3회, 같은 IP 10분 5회(기본 검토), 같은 주문 중복 방지,
  네트워크 재시도는 중복으로 안 셈, 동시 요청 우회 불가 — **모두 서버에서**, IP 는 서버가 아는 값
- 관리자 '주문 보안 로그' 탭: 초 단위 시각·주문번호·이름·번호·IP·기기/브라우저·금액·결과·사유·관리자 조작 이력·조작 계정
- 관리자 보안 설정: 번호/IP 차단·해제(사유), 횟수 설정, 기능 켜기·끄기, 날짜/번호/IP 검색, 의심·차단 따로 보기,
  로그 30일 자동 삭제(거래 기록은 보관), 관리자만 열람
- **지킬 것**: 손님 주문 방식·UI 유지, 회원가입·문자인증 금지, 기존 기능(배달·픽업·쿠폰·재고·푸시·접수/취소) 유지,
  기존 주문 데이터 삭제 금지, 운영 DB 에 시험 주문 금지, 유료 서비스 금지, **사장님 승인 전 운영 DB 변경·배포 금지**

## 2. 현재 상태
- 브랜치 `security/order-protection` 에 1단계 구현 완료(커밋 2개). **`main` 미반영 = 사이트 그대로, 운영 DB 그대로.**
- 사장님 결정: 금액 이상은 1단계에서 **표시만**(차단 X), 같은 IP 초과는 처음 1~2주 **기록만**. 번호 제한은 처음부터 차단.
- 시험(로컬 PostgreSQL + 가짜 Supabase): DB 32개 · 손님 화면 7개 · 사장님 화면 — 모두 통과.

## 3. 바뀐 파일
| 파일 | 내용 |
|---|---|
| `db/security/001_order_security.sql` | `place_order()` 서버 주문 함수, `order_security_log`, `sec_settings`, `sec_blocked_phones/ips`, `sec_staff`, 관리 함수 `sec_admin_*`, 트리거 3개(예전 화면 주문 보정 / 직원 권한 / 조작 기록), `sec_purge_logs()` + pg_cron |
| `db/security/001_rollback.sql` | 되돌리기 (주문 데이터 유지) |
| `db/security/test/*` | 가짜 Supabase(`00_mock_supabase.sql`), DB 시험 `run_tests.py`, 브라우저 시험 `shop_test.js` · `admin_test.js` |
| `js/core.js` | `pushOrder()` → `rpc/place_order` 호출, 결과 객체 반환. 함수가 없으면(404) 예전 INSERT 로 대체 |
| `js/shop.js` | 서버 거절 안내, `stockHint` 전송, 서버가 알림 보냈으면 ntfy 생략, 서버가 재고 줄였으면 `decrement_catalog_stock` 생략 |
| `js/admin.js`, `admin.html`, `css/admin.css` | '🛡️ 주문 보안 로그' 탭(사장님만), 주문 카드 '⚠️ 확인 필요' 표시 |
| `index.html`, `admin.html` | 캐시 버전 `20261201-sec1` |

## 4. 운영 DB 에서 확인된 사실 (공개 키로 읽기만 해서 확인)
- anon: `retail_orders`·`retail_claims` 는 INSERT 만(조회·수정·삭제 불가), `app_state` 는 SELECT 만
- 회원가입 막힘(`disable_signup: true`)
- `app_state` 의 `bangok_catalog_v1`(반곡점 도매가)가 로그인 없이 공개됨 — 별도 과제
- **아직 모름**: 실제 RLS 정책 본문, `decrement_catalog_stock` 본문, 테이블 열 구조, pg_cron/pg_net 사용 여부
  → 사장님이 Supabase SQL Editor 에서 아래 조회 SQL 을 실행해 결과를 받아야 함 (읽기 전용)

```sql
select json_build_object(
  'rls', (select json_agg(json_build_object('t',c.relname,'rls',c.relrowsecurity)) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r'),
  'policies', (select json_agg(json_build_object('t',tablename,'name',policyname,'roles',roles,'cmd',cmd,'using',qual,'check',with_check)) from pg_policies where schemaname='public'),
  'grants', (select json_agg(json_build_object('role',grantee,'t',table_name,'priv',privilege_type)) from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated')),
  'functions', (select json_agg(json_build_object('name',p.proname,'args',pg_get_function_identity_arguments(p.oid),'definer',p.prosecdef,'anon',has_function_privilege('anon',p.oid,'execute'),'def',pg_get_functiondef(p.oid))) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f'),
  'triggers', (select json_agg(json_build_object('t',event_object_table,'name',trigger_name,'when',action_timing,'on',event_manipulation,'do',action_statement)) from information_schema.triggers where trigger_schema='public'),
  'columns', (select json_agg(json_build_object('t',table_name,'c',column_name,'type',data_type,'default',column_default)) from information_schema.columns where table_schema='public'),
  'extensions', (select json_agg(extname) from pg_extension)
) as report;
```

## 5. 남은 일 (순서대로)
1. 위 SQL 결과로 `001_order_security.sql` 을 실제 구조에 맞춤 (특히 `retail_orders` 열, 기존 RLS, `decrement_catalog_stock`)
2. 무료 Supabase **시험 프로젝트**에 구조만 복사 → `001` 적용 → **IP 위조 확인**
   (`sec_client_ip()` 는 `cf-connecting-ip` → `x-forwarded-for` 첫 값 순. 위조 헤더를 보내 실제 IP 가 기록되는지)
3. 사장님 승인 → 운영 백업 → 운영 DB 에 `001` → 브랜치를 `main` 에 합쳐 배포 → ntfy 새 주제 설정·폰 구독 변경
4. 며칠 뒤 3단계: anon 의 `retail_orders` INSERT 권한과 `decrement_catalog_stock` 공개 실행 회수
5. 2단계: 가격 원본(`catalog.js` 기본가·`shop.js` 행사가)을 DB 로 옮겨 서버 금액 검증을 '표시'→'차단'으로, IP 기준 확정

## 6. 결정 대기·알려진 한계
- **로그 폭탄**: 차단된 요청도 1건마다 1줄 기록 → 같은 IP·같은 사유 1분 내 반복은 한 줄로 합치기 제안(사장님 답 대기)
- 보안 탭에서 막은 번호는 주문 카드의 '막은 손님' 표시에 안 나옴(서버 차단은 정상)
- '가격 너무 쌈' 표시가 옵션 상품에서 잘못 뜰 수 있음(표시만)
- 직원 계정의 가격 수정(`app_state`)은 아직 화면에서만 막힘
- 예전 화면 캐시 손님의 차단 시도는 기록이 안 남음(전환 기간 한정)

## 7. 주의
- 라이브 사이트에서 '주문하기' 누르지 말 것 (실제 주문 + 사장님 폰 알림). 시험은 로컬 + 쓰기 요청 가로채기.
- Supabase 액세스 토큰·비밀번호를 대화창이나 코드·커밋에 넣지 말 것.
- 사장님과는 한국어로, 쉬운 말로.
