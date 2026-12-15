-- Applied only to the approved production project hiulxicbowkffoxjtvye.
-- Cloudflare Pages deployed and verified at 1c55c43a8319ceda8e34c7a39cb518d76ae1fcca.
-- This is a one-time operational setting, outside the automatic migration sequence.
update purchase_wait.settings
set starts_on = date '2026-12-15'
where singleton
  and starts_on is null
  and pause_until is null
  and push_enabled is false
  and (now() at time zone 'Asia/Seoul')::date = date '2026-12-15'
  and not exists (
    select 1 from cron.job where jobname = 'retail_purchase_wait_worker' and active
  )
returning starts_on, pause_until, push_enabled;
