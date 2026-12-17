select now() at time zone 'Asia/Seoul' as kst, (select jsonb_build_array(starts_on,pause_until,push_enabled) from purchase_wait.settings) as settings,
 (select count(*) from purchase_wait.release where day=date '2026-12-17') as releases,
 (select count(*) from purchase_wait.request where day=date '2026-12-17' and state='pending') as waiting,
 (select count(*) from cron.job where jobname like 'dangu-1217-%') as timers,
 (select count(*) from retail_private.price_catalog where singleton and price_revision='20261129-retail2') as catalogs, public.purchase_wait_status() as status;
