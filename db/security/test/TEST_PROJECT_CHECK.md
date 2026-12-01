# 시험용 Supabase 프로젝트 확인 순서 (피클용)

⚠️ **운영 프로젝트(hoonie-shop)는 건드리지 않는다.** 아래는 전부 새로 만든 *시험용* 프로젝트에서 한다.
본인 Supabase 계정(무료)에 만들어도 되고, 사장님 조직에 만들어도 된다.

## 1. 시험 프로젝트 만들기
1. Supabase 대시보드 → **New project** → 이름 `hoonie-test`, 지역 **Seoul (ap-northeast-2)** 또는 운영과 같은 `ap-southeast-2`, 무료(Free).
2. 만들어지면 **SQL Editor** 에서 아래 3개 파일을 **순서대로** 통째로 붙여 실행한다 (GitHub 브랜치 `security/order-protection`).
   1. `db/security/test/10_test_project_setup.sql` — 운영과 같은 테이블·정책·함수 (고객 데이터 없음)
   2. `db/security/001_order_security.sql` — 이번 보안 기능
   3. `db/security/002_enable_extensions.sql` — 자동 삭제·서버 알림 확장
3. **Settings → API** 에서 `Project URL` 과 `anon`(publishable) 키를 메모한다. (시험 프로젝트 키라 운영과 무관)

## 2. 가장 중요한 확인: IP 를 속일 수 없는지
내 실제 IP 를 먼저 확인: 브라우저로 https://ifconfig.me 접속 → 나온 숫자를 메모.

터미널(맥·리눅스) 또는 Git Bash(윈도우)에서, `URL`·`KEY` 를 시험 프로젝트 값으로 바꿔 실행:

```bash
URL="https://<시험프로젝트>.supabase.co"; KEY="<시험프로젝트 anon 키>"
curl -s -X POST "$URL/rest/v1/rpc/place_order" \
  -H "apikey: $KEY" -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -H "X-Forwarded-For: 6.6.6.6" -H "CF-Connecting-IP: 7.7.7.7" -H "X-Real-IP: 8.8.8.8" \
  -d '{"p_order":{"no":"HN20261201-000001","name":"시험","phone":"010-0000-0001","mode":"pickup","items":[{"pid":"apple","oi":0,"qty":1,"price":10000}],"sub":10000,"total":10000,"paid":true,"status":"done"}}'
```

응답이 `{"ok": true, "code": "ok", ...}` 이면, SQL Editor 에서:

```sql
select at, result, ip, ua from order_security_log order by id desc limit 5;
```

- ✅ **`ip` 가 ifconfig.me 의 내 IP 와 같으면 통과.**
- ❌ `6.6.6.6` · `7.7.7.7` · `8.8.8.8` 중 하나가 찍히면 **실패** → 운영 반영하지 말고 아래 "IP 가 틀릴 때"를 해서 결과를 보낸다.

### IP 가 틀릴 때 (헤더 확인용 임시 함수 — 시험 프로젝트에서만)
```sql
create function public.tmp_headers() returns jsonb language sql security definer as $$ select current_setting('request.headers', true)::jsonb $$;
grant execute on function public.tmp_headers() to anon;
```
```bash
curl -s -X POST "$URL/rest/v1/rpc/tmp_headers" -H "apikey: $KEY" -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" -H "X-Forwarded-For: 6.6.6.6" -H "CF-Connecting-IP: 7.7.7.7" -d '{}'
```
나온 결과(헤더 목록)를 그대로 보내고, 확인이 끝나면 `drop function public.tmp_headers();`

## 3. 나머지 확인 (같은 curl 을 조금씩 바꿔서)
| 확인 | 하는 법 | 기대 결과 |
|---|---|---|
| 재시도 | 위 curl 을 **그대로** 한 번 더 | `"code":"retry"` (주문은 1건) |
| 30초 연속 | 주문번호 끝자리만 `000002` 로 바꿔 바로 실행 | `"code":"too_fast"` |
| 차단 기록 | `select result, reason from order_security_log order by id desc limit 3;` | `blocked` · `30초 이내 연속 주문` 이 남아 있음 |
| 가짜 입금 | 처음 curl 에 일부러 `"paid":true,"status":"done"` 을 넣었음 → 아래 SQL | `paid` 가 `false`, `status` 가 `received` |
| 손님 권한 | 로그 조회 curl (아래) | 오류(권한 없음) 또는 빈 결과 `[]` |

```sql
select id, data->>'paid' as paid, status from retail_orders;
```
```bash
curl -s "$URL/rest/v1/order_security_log?select=*" -H "apikey: $KEY" -H "Authorization: Bearer $KEY"
```

## 4. 보내줄 것
- 2번 결과(통과/실패, 실패면 헤더 목록)
- 3번 표의 각 결과 (응답 글자나 화면 사진)
- 끝나면 시험 프로젝트는 지워도 된다 (Settings → General → Delete project).
