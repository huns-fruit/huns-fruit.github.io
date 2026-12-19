select enabled,card_enabled,
 (select bool_or(enabled) from hoonie_parcel_private.settings) legacy,
 (select count(*) from hoonie_parcel_private.orders_v3) orders,
 (select count(*) from hoonie_parcel_private.goods_v3) goods,
 exists(select from pg_extension where extname='pg_net') as net,
 (select active from cron.job where jobname='dangu-parcel-reconcile-v5') active,
 (select status from cron.job_run_details join cron.job using(jobid)
 where jobname='dangu-parcel-reconcile-v5' order by start_time desc limit 1) last_run
 from hoonie_parcel_private.gate_v3;
