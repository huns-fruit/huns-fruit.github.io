select public.purchase_wait_status() as status,
 (select count(*) from cron.job where jobname='dangu-open-20261220-2100' and active and schedule='* * * * *'
 and command like '%2026-12-20 21:00:00+09%' and command like '%2026-12-21 00:00:00+09%') as scheduled,
 (select published_at at time zone 'Asia/Seoul' from purchase_wait.release where day=date '2026-12-20') as released,
 (select count(*) from purchase_wait.request where day=date '2026-12-20' and state='pending') as pending;
