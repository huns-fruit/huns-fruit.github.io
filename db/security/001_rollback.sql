-- 001_rollback.sql — 001_order_security.sql 되돌리기
-- 트리거·함수를 먼저 떼어 주문이 예전 방식 그대로 들어오게 한 뒤, 보안 표를 지운다.
-- retail_orders · retail_claims · app_state 의 데이터는 건드리지 않는다.
-- ⚠️ 보안 기록(order_security_log)도 함께 지워진다. 남겨야 하면 먼저 CSV 로 내려받는다
--    (Table Editor → order_security_log → Export) 또는 맨 아래 drop table 줄을 빼고 실행한다.
begin;

drop trigger if exists sec_orders_legacy_insert on public.retail_orders;
drop trigger if exists sec_orders_staff_guard   on public.retail_orders;
drop trigger if exists sec_orders_audit         on public.retail_orders;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'sec_purge_logs';
  end if;
end $$;

drop function if exists public.place_order(jsonb);
drop function if exists public.sec_orders_legacy_insert();
drop function if exists public.sec_orders_staff_guard();
drop function if exists public.sec_orders_audit();
drop function if exists public.sec_admin_set_settings(jsonb);
drop function if exists public.sec_admin_block(text, text, text, text);
drop function if exists public.sec_admin_unblock(text, text);
drop function if exists public.sec_purge_logs();
drop function if exists public.sec_log(text, text, text, text, text, text, text, bigint, text, text[], jsonb);
drop function if exists public.sec_phone_blocked(text);
drop function if exists public.sec_phone_hash(text);
drop function if exists public.sec_require_admin();
drop function if exists public.sec_client_ip();
drop function if exists public.sec_user_agent();
drop function if exists public.sec_digits(text);

drop table if exists public.order_security_log;
drop table if exists public.sec_blocked_ips;
drop table if exists public.sec_blocked_phones;
drop table if exists public.sec_settings;

drop function if exists public.sec_is_admin();
drop function if exists public.sec_role();
drop table if exists public.sec_staff;

commit;
