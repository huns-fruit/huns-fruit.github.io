-- Run only in the approved target project after deploying the push-send function.
-- Reuses the existing function URL and the Vault secret used by push_cron_tick.
create or replace function purchase_wait.tick() returns void
language plpgsql security definer set search_path='' as $$
declare
  url text;
  secret text;
begin
  select function_url into url from public.push_config where id=1;
  select decrypted_secret into secret from vault.decrypted_secrets where name='push_cron_secret';
  if url is null or secret is null then return; end if;
  perform net.http_post(url:=url,body:='{"mode":"purchase-wait"}',
    headers:=jsonb_build_object('Content-Type','application/json','x-cron-secret',secret));
end
$$;
revoke all on function purchase_wait.tick() from public,anon,authenticated;
select cron.schedule('retail_purchase_wait_worker','*/5 * * * *','select purchase_wait.tick()');
