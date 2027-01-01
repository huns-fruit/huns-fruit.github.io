-- Same-day opt-in for new orders only. Do not scan or rewrite retail_orders.
-- Until the previously announced date, older checkout clients remain manual,
-- even if payment is confirmed after that date.
create or replace function bank_receipt.after_paid() returns trigger language plpgsql security definer set search_path='' as $$
declare why text; cut timestamptz;
begin
  select starts_at into cut from bank_receipt.control where enabled and starts_at<=now();
  if cut is null or new.created_at is null or new.created_at<cut or old.created_at is distinct from new.created_at
     or (new.data->>'pay'='무통장입금' and new.data->>'mode' in ('pickup','delivery')
         and new.data->>'receiptType' in ('income','expense')) is not true
     or new.data ?| array['pg','paymentKey','businessPricing'] or new.data->>'zone'='business'
     or exists(select from retail_private.business_invoices where order_id=new.id) then return null; end if;
  why:=bank_receipt.problem(new);
  if new.created_at<'2027-01-09 00:00:00+09'::timestamptz
     and old.data->>'receiptRoute' is distinct from 'toss_optin_v1' then why:='MANUAL'; end if;
  if auth.uid() is null or public.app_role() is distinct from 'admin' or auth.role() is distinct from 'authenticated'
    or current_setting('huns.order_change',true) is distinct from '1'
    or old.data->'paid' is distinct from 'false'::jsonb
    or (old.data - array['paid','paidAt','paidBy']) is distinct from (new.data - array['paid','paidAt','paidBy'])
    or old.id is distinct from new.id or (new.data->>'serverAt')::timestamptz<cut
    then why:='SOURCE'; end if;
  if new.data->>'total' ~ '^[1-9][0-9]{0,8}$' then
    insert into bank_receipt.jobs(oid,state,amount,kind,proof,actor,reason)
      values(new.id,case when why is null then 'READY' else 'REVIEW' end,(new.data->>'total')::integer,
        new.data->>'receiptType',bank_receipt.proof(new.data),auth.uid(),why)
      on conflict(oid,event) do nothing;
  end if;
  return null;
exception when others then
  raise warning 'bank_receipt capture failed (%)',sqlstate;
  return null;
end $$;

-- Move the existing scheduled start once. Never enable an unconfigured shop.
do $cutover$
declare scheduled constant timestamptz:='2027-01-09 00:00:00+09'; c bank_receipt.control;
begin
  select * into c from bank_receipt.control where singleton for update;
  if not found or c.starts_at is null or c.starts_at<>scheduled or scheduled<=now() then return; end if;
  if c.enabled is not true or c.health is distinct from 'OK' or c.checked_at is null
      or c.checked_at<now()-interval '1 hour' or exists(select from bank_receipt.jobs)
      or not exists(select from cron.job where active and jobname='retail_bank_receipt_minute'
                    and schedule='* * * * *' and command='select bank_receipt.tick()') then
    raise exception 'Check receipt gateway, jobs and scheduler before cutover';
  end if;
  update bank_receipt.control set starts_at=clock_timestamp() where singleton;
end $cutover$;
