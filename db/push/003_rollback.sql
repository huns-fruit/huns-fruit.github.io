-- 003_rollback.sql — 웹푸시 되돌리기. 주문·상품·보안 표는 건드리지 않는다.
-- ⚠️ 구독자 명단·발송 내역·광고 수신 동의 기록이 함께 지워진다.
--    동의 기록은 법정 보관 대상이므로, 지우기 전에 push_consent_log 를 CSV 로 내려받아 보관한다.
begin;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('push_cron_tick', 'push_cleanup');
  end if;
end $$;
drop function if exists public.push_cron_tick();
drop function if exists public.push_cleanup();
drop function if exists public.push_finish(bigint, text);
drop function if exists public.push_record(bigint, jsonb);
drop function if exists public.push_targets(bigint);
drop function if exists public.push_claim_due();
drop function if exists public.push_begin_send(bigint);
drop function if exists public.push_cancel_send(bigint);
drop function if exists public.push_create_send(text, text, text, text, text, timestamptz, boolean);
drop function if exists public.push_register_test_device(text);
drop function if exists public.push_stats();
drop function if exists public.push_click(bigint, text);
drop function if exists public.push_unsubscribe(text);
drop function if exists public.push_subscribe(jsonb);
drop function if exists public.push_public_key();
drop function if exists public.push_require_admin();
drop function if exists public.push_clean_url(text);
drop function if exists public.push_is_night(timestamptz);
drop table if exists public.push_deliveries;
drop table if exists public.push_sends;
drop table if exists public.push_consent_log;
drop table if exists public.push_subscriptions;
drop table if exists public.push_config;
commit;
