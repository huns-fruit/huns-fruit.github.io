# 주문 보안 1단계 — DB 변경과 반영 순서

이 폴더의 SQL은 **사장님 승인 후** Supabase SQL Editor에서 실행합니다. 화면 코드(`security/order-protection` 브랜치)는
DB 반영이 끝난 다음에 `main`에 합칩니다.

| 파일 | 내용 |
|---|---|
| `001_order_security.sql` | 1단계 전체 (한 트랜잭션: 중간에 실패하면 아무것도 바뀌지 않음, 다시 실행해도 안전) |
| `001_rollback.sql` | 되돌리기 (주문·상품 데이터는 그대로, 보안 기록만 같이 지워짐) |
| `002_enable_extensions.sql` | pg_cron(30일 자동 삭제)·pg_net(서버 알림) 켜기 — 001 다음 |
| `test/00_mock_supabase.sql` | 시험 전용: 로컬 PostgreSQL에 Supabase 흉내 (운영에서 실행 금지) |
| `test/run_tests.py` | 시험 29개 (횟수 제한, 동시 요청, 재시도, 차단, 기록 보존, 권한, 직원 제한, 자동 삭제) |

## 반영 순서

0. ~~확인용 SQL 결과 대조~~ — 2026-12-01 완료 (HANDOFF.md 4번)
1. **시험 프로젝트** (Supabase 무료 프로젝트 하나 더): 운영 구조만 복사(고객 데이터 없음) → `001` 실행 → 아래를 직접 확인
   - 위조한 `X-Forwarded-For`·`CF-Connecting-IP` 헤더를 보내도 기록된 IP가 실제 접속 IP인지 (`sec_client_ip`)
   - 시험 화면에서 주문 → 기록·차단·사장님 탭 동작
2. **운영 백업**: Database → Backups 확인, `retail_orders` CSV 내려받기
3. **운영 DB에 `001` → `002` 실행** → 예전 화면도 그대로 주문됨(트리거가 입금 표시 위조만 막음)
4. **화면 배포**: 브랜치를 `main`에 합침 (손님 화면은 `place_order` 사용, 사장님 화면에 보안 탭)
5. **알림 주소 교체**: 사장님 화면 설정에 새 ntfy 주제를 넣고 사장님 폰 ntfy 앱 구독을 새 주소로 바꿈
   (pg_net 이 켜져 있어야 서버가 알림을 보냄 · 그전까지는 손님 화면이 예전 주소로 보냄)
6. **3단계 (며칠 뒤)**: 예전 화면 캐시가 빠진 뒤 anon 의 `retail_orders` INSERT 권한과
   `decrement_catalog_stock` 공개 실행 권한을 회수

## 문제가 생기면

- **가장 빠른 방법**: 사장님 화면 → 주문 보안 로그 → 설정 → '주문 보안 기능' 끄기 (차단·제한 없이 접수, 기록만)
- **화면 되돌리기**: `main`에서 합친 커밋을 `git revert`
- **DB 되돌리기**: `001_rollback.sql` 실행 (보안 기록을 남겨야 하면 먼저 CSV 내려받기)

## 로컬 시험

```bash
python3 db/security/test/run_tests.py
```
브라우저 시험(쓰기 요청은 모두 가로챔): `shop_test.js`, `admin_test.js` — 파일 첫 줄 참고.

(PostgreSQL 16 이 `PGHOST`/`PGPORT` 에 떠 있어야 함. 매번 `sec_test` DB를 새로 만든다.)
