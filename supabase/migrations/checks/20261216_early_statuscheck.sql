select public.purchase_wait_status() as status, (select row_to_json(s) from purchase_wait.settings s) as settings,
(select max(day) from purchase_wait.release) as latest,
(select count(*) from purchase_wait.request where day='2026-12-16' and state='pending') as pending,
(select json_agg(json_build_array(proname,substring(prosrc from '.{0,35}(?:21:00|21\s*\*\s*60|< 21|<21|is_closed).{0,35}'))) from pg_proc join pg_namespace on pronamespace=pg_namespace.oid where nspname in ('public','purchase_wait','retail_private') and prokind='f' and prosrc ~ '(21:00|21\s*\*\s*60|< 21|<21|is_closed)') as timed,
(select json_agg(json_build_array(jobname,schedule,active)) from cron.job where jobname like '%wait%' or jobname like '%release%') as jobs;
