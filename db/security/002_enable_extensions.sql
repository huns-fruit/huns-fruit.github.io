-- 002_enable_extensions.sql — 001 다음에 실행 (사장님 승인 후)
-- 운영 DB 조회 결과(2026-12-01) pg_cron · pg_net 이 꺼져 있다. 둘 다 Supabase 무료 기능이다.
--   pg_cron : 보안 기록 30일 자동 삭제 (매일 새벽 4:17 UTC = 한국 13:17)
--   pg_net  : 새 주문 알림을 서버가 보냄 (손님 화면 코드에서 ntfy 주소를 뺄 수 있음)
-- 대시보드 Database → Extensions 에서 켜도 같다. 끄려면 002_rollback 부분 참고.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.unschedule(jobid) from cron.job where jobname = 'sec_purge_logs';
select cron.schedule('sec_purge_logs', '17 4 * * *', 'select public.sec_purge_logs()');

-- 되돌리기:
--   select cron.unschedule(jobid) from cron.job where jobname = 'sec_purge_logs';
--   (확장 자체는 켜 둬도 비용·영향 없음)
