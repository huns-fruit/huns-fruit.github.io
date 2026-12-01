# 훈이네 단구점 주문 보안 — 시험 프로젝트 실행 결과

- 시험 일시: 2026-12-01 (KST) / Supabase Free 프로젝트 `hoonie-test`, 리전 Seoul(ap-northeast-2)
- 검증 대상 브랜치: `huns-fruit/huns-fruit.github.io` → `security/order-protection` (커밋 e68733b8)
- 실행한 SQL(문서 순서 그대로, 파일 원문 수정 없음): `10_test_project_setup.sql` → `001_order_security.sql` → `002_enable_extensions.sql` — 모두 오류 없이 완료
- 결과: 테이블 3개(retail_orders·retail_claims·app_state), 정책 14개, 함수 19개, 확장 pgcrypto 1.3 · pg_cron 1.6.4 · pg_net 0.20.4, `sec_purge_logs` 크론(17 4 * * *) 등록, `sec_settings` 기본값 문서와 동일
- 시험 후 시험 프로젝트는 삭제 완료(삭제 후 프로젝트 주소 응답 HTTP 410, API 조회 404 "Resource has been removed"). 운영 프로젝트(hoonie-shop)는 건드리지 않았습니다.

## 1. 가장 중요한 확인 — IP를 속일 수 없는가 → 통과 (조건부)

| 시도 | 결과 |
|---|---|
| `CF-Connecting-IP: 7.7.7.7` 를 넣어 요청 | **Cloudflare가 HTTP 403 `error code: 1000`으로 요청 거부** — Supabase·DB까지 도달하지 않음 |
| `X-Forwarded-For: 6.6.6.6`, `X-Real-IP: 8.8.8.8` 만 넣어 요청 | 주문 정상 접수, `order_security_log.ip` 에 **실제 IP 54.186.193.111** 기록. 6.6.6.6·8.8.8.8 은 어디에도 남지 않음 |

DB에 실제 도달한 헤더(시험용 `tmp_headers` 로 확인 후 삭제):

```
cf-connecting-ip : 54.186.193.111        ← Cloudflare가 붙임(손님이 바꿀 수 없음)
x-forwarded-for  : 6.6.6.6,54.186.193.111 ← 손님이 보낸 값이 첫 자리에 그대로 남음
sb-forwarded-for : 54.186.193.111
x-real-ip        : 전달되지 않음
```

**주의**: `sec_client_ip()` 는 `cf-connecting-ip` 가 없을 때만 `x-forwarded-for` 첫 값을 쓰므로, 그 경로로는 위조가 가능합니다. 지금은 Cloudflare를 거치므로 안전하지만, 커스텀 도메인 등 다른 경로로 REST를 노출하면 위험합니다. 현재 코드(cf-connecting-ip 우선)를 유지하는 조건에서 통과입니다.

## 2. 나머지 확인 항목

| 확인 | 결과 |
|---|---|
| 재시도 | 같은 요청 재전송 → `{"ok":true,"code":"retry","no":"HN20261201-000001"}`, 주문은 1건 |
| 30초 연속 | 주문번호만 `…000002` 로 바꿔 즉시 실행 → `{"ok":false,"code":"too_fast","msg":"방금 이 번호로 주문이 접수됐어요. 30초 뒤에 다시 주문해 주세요."}` |
| 차단 기록 | `order_security_log` `result=blocked`, `reason=30초 이내 연속 주문` 남음 |
| 가짜 입금 | 손님이 `"paid":true,"status":"done"` 을 보냈지만 DB는 `paid=false`, `status=received`, `paidAt`·`paidBy` 제거됨 |
| 손님 권한 로그 조회 | `GET /rest/v1/order_security_log?select=*` → HTTP 401 `permission denied for table order_security_log` (sec_settings·sec_blocked_phones·retail_orders 조회, `sec_purge_logs`·`sec_admin_set_settings` 실행도 모두 401) |

## 3. 덧붙여 확인한 것

- 사장님이 화면에서 막은 번호(010-7777-8888) → `code:"blocked_phone"`, 로그 `차단 번호: 사장님 화면 차단 명단`
- 옛 화면(캐시된 손님 페이지)의 직접 INSERT → 입금·상태를 서버가 `received` 로 보정, `secFlags:["legacy"]` 기록, 같은 번호 재전송은 409(예전 화면이 '이미 접수됨'으로 처리하는 동작 유지)
- `select sec_purge_logs()` 정상 동작(정리 0건)
