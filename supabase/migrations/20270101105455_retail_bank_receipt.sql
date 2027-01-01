-- Direct bank receipts. Do not change order state or call an HTTP endpoint from the sale.
set local lock_timeout = '2s';
create schema bank_receipt;
revoke all on schema bank_receipt from public, anon, authenticated, service_role;

create table bank_receipt.control (
  singleton bool primary key default true check(singleton),
  starts_at timestamptz, enabled boolean not null default false,
  health text, checked_at timestamptz, last_worker timestamptz, last_error timestamptz,
  check (not enabled or starts_at is not null)
);
insert into bank_receipt.control default values;
create table bank_receipt.signal (
  id uuid primary key default gen_random_uuid(), probe boolean not null,
  expires timestamptz not null default clock_timestamp()+interval '50 seconds'
);
create table bank_receipt.jobs (
  oid text not null, event text not null default '', -- '' = issue, otherwise verified refund id
  ref uuid not null unique default gen_random_uuid(),
  state text not null check(state in ('READY','SENDING','UNKNOWN','IN_PROGRESS','DONE','REVIEW')),
  amount integer not null check(amount>0), kind text not null check(kind in ('income','expense')),
  captured timestamptz not null default clock_timestamp(), proof bytea not null, actor uuid,
  sent_at timestamptz, lease uuid, due timestamptz not null default clock_timestamp(),
  receipt_key text, reason text, changed timestamptz default clock_timestamp() not null,
  primary key(oid,event)
);
create index bank_receipt_pending on bank_receipt.jobs(due) where state not in ('DONE','REVIEW');
create table bank_receipt.trail (
  ref uuid not null, at timestamptz not null default clock_timestamp(), state text not null, code text
);
create index bank_receipt_history on bank_receipt.trail(ref,at);
alter table bank_receipt.control enable row level security;
alter table bank_receipt.signal enable row level security;
alter table bank_receipt.jobs enable row level security;
alter table bank_receipt.trail enable row level security;
revoke all on all tables in schema bank_receipt from public, anon, authenticated, service_role;

create function bank_receipt.log_change() returns trigger language plpgsql set search_path='' as $$
begin
  insert into bank_receipt.trail values(new.ref, clock_timestamp(),new.state,new.reason);
  return null;
end $$;
create trigger log_change after insert or update on bank_receipt.jobs
  for each row execute function bank_receipt.log_change();

create function bank_receipt.proof(d jsonb) returns bytea language sql immutable set search_path='' as $$
  select extensions.digest(jsonb_build_array(d->'no',d->'serverAt',d->'mode',d->'pay',d->'receiptType',
    d->'receiptNo',d->'items',d->'total',d->'sub',d->'paidAt')::text,'sha256')
$$;
create function bank_receipt.problem(o public.retail_orders) returns text language plpgsql stable set search_path='' as $$
declare d jsonb:=o.data; num text:=regexp_replace(d->>'receiptNo','[ -]','','g'); it jsonb; subtotal bigint:=0;
begin
  if (o.status in ('received','accepted','delivering','ready','done','preparing')
      and d->>'status'=o.status and d->>'mode' in ('pickup','delivery') and d->>'pay'='무통장입금'
      and d->>'no'=o.id and d->'paid'='true'::jsonb and d->>'paidAt' is not null
      and d->>'receiptType' in ('income','expense') and d->>'serverAt' is not null) is not true
      or d ?| array['pg','paymentKey','refund','cancelAt','business','businessPricing','businessInvoice']
      or d->>'zone'='business' or exists(select from retail_private.business_invoices where order_id=o.id)
    then return 'ORDER_CHECK'; end if;
  if (jsonb_typeof(d->'receiptNo')='string' and length(d->>'receiptNo')<=32 and
     case when d->>'receiptType'='income' then num ~ '^01(0[0-9]{8}|[16789][0-9]{7,8})$'
       else num ~ '^[0-9]{10}$' and num <> '0000000000' end) is not true then return 'IDENTITY'; end if;
  if (jsonb_typeof(d->'items')='array' and jsonb_typeof(d->'total')='number'
       and d->>'total' ~ '^[1-9][0-9]{0,8}$' and d->'total'=d->'sub') is not true then return 'TOTAL'; end if;
  for it in select value from jsonb_array_elements(d->'items') loop
    if (it->>'price' ~ '^[0-9]{1,9}$' and it->>'qty' ~ '^[1-9][0-9]{0,5}$'
       and it->>'sum' ~ '^[0-9]{1,9}$' and (it->>'price')::bigint*(it->>'qty')::int=(it->>'sum')::int)
      is not true then return 'LINE'; end if;
    subtotal:=subtotal+(it->>'sum')::int;
  end loop;
  if subtotal<>(d->>'total')::int then return 'TOTAL'; end if;
  return null;
exception when others then return 'FORMAT';
end $$;

-- Only the existing authenticated admin RPC can arm an issue. Legacy/staff writes go to review.
create function bank_receipt.after_paid() returns trigger language plpgsql security definer set search_path='' as $$
declare why text; cut timestamptz;
begin
  select starts_at into cut from bank_receipt.control where enabled and starts_at<=now();
  if cut is null or new.created_at is null or new.created_at<cut or old.created_at is distinct from new.created_at
     or (new.data->>'pay'='무통장입금' and new.data->>'mode' in ('pickup','delivery')
         and new.data->>'receiptType' in ('income','expense')) is not true
     or new.data ?| array['pg','paymentKey','businessPricing'] or new.data->>'zone'='business'
     or exists(select from retail_private.business_invoices where order_id=new.id) then return null; end if;
  why:=bank_receipt.problem(new);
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
create trigger zz_bank_receipt_paid after update on public.retail_orders for each row
  when (new.data->'paid'='true'::jsonb and old.data->'paid' is distinct from 'true'::jsonb)
  execute function bank_receipt.after_paid();

-- Re-read the original order before reserving the single POST. A lost lease can only GET.
create function public.bank_receipt_take() returns jsonb language plpgsql security definer set search_path='' as $$
declare j bank_receipt.jobs; orig bank_receipt.jobs; o public.retail_orders; why text;
  op text; previous bigint; prior jsonb; n text; cut timestamptz;
begin
  select starts_at into cut from bank_receipt.control where enabled and starts_at<=now() and health='OK';
  if cut is null then return null; end if;
  for i in 1..12 loop
    select * into j from bank_receipt.jobs where state not in ('DONE','REVIEW') and due<=clock_timestamp()
      order by due,ref limit 1 for update skip locked;
    if not found then return null; end if;
    select * into orig from bank_receipt.jobs where oid=j.oid and event='';
    why:=null; n:=null; prior:='[]'; previous:=0;
    if j.sent_at is not null then
      op:='LOOKUP';
      if j.sent_at<now()-interval '4 days' then why:='TIMEOUT_REVIEW'; end if;
    elsif j.event='' then
      op:='ISSUE';
      select * into o from public.retail_orders where id=j.oid;
      if not found or o.created_at<cut or bank_receipt.proof(o.data) is distinct from j.proof
        or j.actor is null or exists(select from claim_guardian.reviews where order_id=j.oid
            and outcome in ('transfer_approved','transfer_recorded'))
        then why:='CHANGED';
      else
        why:=bank_receipt.problem(o);
        n:=regexp_replace(o.data->>'receiptNo','[ -]','','g');
      end if;
    else
      op:='CANCEL';
      -- Serialize cancellations per original. Do not spend an unresolved previous refund twice.
      perform 1 from bank_receipt.jobs where oid=j.oid and event='' for update;
      select coalesce(sum(amount),0),coalesce(jsonb_agg(receipt_key),'[]') into previous,prior
        from bank_receipt.jobs where oid=j.oid and event<>'' and state='DONE';
      if orig.state is distinct from 'DONE' or orig.receipt_key is null or previous+j.amount>orig.amount
        or not exists(select from claim_guardian.reviews where claim_id=j.event and order_id=j.oid
          and outcome='transfer_recorded' and amount=j.amount and changed_at>=orig.captured)
        or exists(select from bank_receipt.jobs where oid=j.oid and event<>'' and ref<>j.ref
          and state='REVIEW') then why:='REFUND_CHECK';
      elsif exists(select from bank_receipt.jobs where oid=j.oid and event<>'' and ref<>j.ref
          and state in ('IN_PROGRESS','SENDING','UNKNOWN')) then
        update bank_receipt.jobs set due=now()+interval '10 minutes' where ref=j.ref;
        continue;
      end if;
    end if;
    if why is not null then
      update bank_receipt.jobs set state='REVIEW',lease=null,changed=clock_timestamp(),reason=why where ref=j.ref;
      continue;
    end if;
    update bank_receipt.jobs set state='SENDING',sent_at=coalesce(sent_at,clock_timestamp()),lease=gen_random_uuid(),
      due=clock_timestamp()+interval '2 minutes',changed=clock_timestamp() where ref=j.ref returning * into j;
    return jsonb_build_object('op',op,'ref',j.ref,'lease',j.lease,'sentAt',j.sent_at,'orderId','BR-'||orig.ref::text,
      'kind',j.kind,'number',n,'amount',j.amount,'cancel',j.event<>'','originalKey',orig.receipt_key,
      'full',j.amount=orig.amount,'previous',prior,'key',j.receipt_key);
  end loop;
  return null;
end $$;
create function public.bank_receipt_finish(p_ref uuid,p_lease uuid,p_state text,p_key text,p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_state not in ('DONE','REVIEW','UNKNOWN','IN_PROGRESS') or length(p_key)>200
    or (p_state in ('DONE','IN_PROGRESS') and coalesce(length(p_key),0)=0)
    or p_reason !~ '^[A-Z0-9_]{1,64}$' then return false; end if;
  update bank_receipt.jobs set state=p_state, reason=p_reason, receipt_key=coalesce(receipt_key,p_key),
    changed=clock_timestamp(),lease=null,
    due=clock_timestamp()+case when p_state='IN_PROGRESS' then interval '1 hour'
      when sent_at<now()-interval '30 minutes' then interval '2 hours' else interval '5 minutes' end
    where ref=p_ref and lease=p_lease and state='SENDING' and (receipt_key is null or p_key is null or receipt_key=p_key);
  return found;
end $$;

-- Cron sends an expiring wake-up signal only. It contains no access key or transaction.
-- The recipient cannot supply a job or see a result. Only the service role can redeem a signal.
create function bank_receipt.wake(probe boolean) returns bigint language plpgsql set search_path='' as $$
declare ticket uuid;
begin
  delete from bank_receipt.signal where expires<=now();
  insert into bank_receipt.signal(probe) values(probe) returning id into ticket;
  return net.http_post(url:='https://hiulxicbowkffoxjtvye.supabase.co/functions/v1/bank-receipt',
    headers:=jsonb_build_object('Content-Type','application/json','X-Receipt-Signal',ticket::text),
    body:='{}'::jsonb,timeout_milliseconds:=50000);
end $$;
create function public.bank_receipt_open(p_signal uuid) returns text
language plpgsql security definer set search_path='' as $$
declare is_check boolean;
begin
  delete from bank_receipt.signal where id=p_signal and expires>clock_timestamp() returning probe into is_check;
  if not found then return null; end if;
  update bank_receipt.control set last_worker=clock_timestamp();
  return case when is_check then 'probe' else 'work' end;
end $$;
create function public.bank_receipt_health(p_code text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if p_code ~ '^[A-Z0-9_]{1,64}$' then
    update bank_receipt.control set checked_at=clock_timestamp(), health=p_code;
  end if;
end $$;

-- The existing verified bank transfer record, not status/cancel or unmark, is proof of a refund.
create function bank_receipt.tick() returns void language plpgsql set search_path='' as $$
declare c bank_receipt.control;
begin
  select * into c from bank_receipt.control;
  if not c.enabled then return; end if;
  delete from bank_receipt.signal where expires<=now();
  if c.checked_at is null or c.checked_at<now()-interval '12 hours'
    or (c.health is distinct from 'OK' and c.checked_at<now()-interval '15 minutes') then
    perform bank_receipt.wake(true); return;
  end if;
  if c.starts_at>now() or c.health is distinct from 'OK' then return; end if;
  insert into bank_receipt.jobs(oid,event,amount,kind,proof,state)
    select j.oid,r.claim_id,r.amount,j.kind,j.proof,'READY'
    from claim_guardian.reviews r join bank_receipt.jobs j on j.oid=r.order_id and j.event=''
    where r.outcome='transfer_recorded' and r.changed_at>=j.captured and r.amount>0
      and r.claim_id<>'' and j.state='DONE'
      and not exists(select from bank_receipt.jobs x where x.oid=j.oid and x.event=r.claim_id)
    on conflict(oid,event) do nothing;
  if exists(select from bank_receipt.jobs where state not in ('DONE','REVIEW') and due<=now()) then
    perform bank_receipt.wake(false);
  end if;
end $$;

-- No receipt identity, API keys, buyer names or links in the operator view.
create function bank_receipt.report() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c bank_receipt.control;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or public.app_role() is distinct from 'admin'
    then raise insufficient_privilege; end if;
  select * into c from bank_receipt.control;
  return jsonb_build_object('enabled',c.enabled,'starts',c.starts_at,'ready',coalesce(c.health='OK' and c.checked_at>now()-interval '13 hours',false),
    'rows',coalesce((select jsonb_agg(t) from (
      select j.oid, j.event<>'' as refund, j.state, j.amount,j.reason,j.changed, 'BR-'||root.ref::text as ref
        from bank_receipt.jobs j join bank_receipt.jobs root on root.oid=j.oid and root.event=''
      union all
      select o.id,false,'REVIEW',null::integer,
        case when o.data->>'receiptType' in ('income','expense') then 'MISSING' else 'NO_REQUEST' end,
        o.updated_at,null
      from public.retail_orders o
      where o.created_at>=c.starts_at and o.data->>'pay'='무통장입금' and o.data->'paid'='true'::jsonb
        and o.data->>'mode' in ('pickup','delivery') and not o.data ?| array['pg','businessPricing']
        and not exists(select from retail_private.business_invoices where order_id=o.id)
        and not exists(select from bank_receipt.jobs where oid=o.id)
        and (o.data->>'receiptType' in ('income','expense') or
          (o.data->>'total' ~ '^[1-9][0-9]{5,8}$' and o.status<>'canceled' and o.created_at>now()-interval '7 days'))
    order by changed desc limit 100) t),'[]'::jsonb));
end $$;
create function public.bank_receipt_report() returns jsonb language sql stable security invoker set search_path=''
  as $$ select bank_receipt.report() $$;
revoke all on all functions in schema bank_receipt from public,anon,authenticated,service_role;
grant usage on schema bank_receipt to authenticated;
grant execute on function bank_receipt.report() to authenticated;
revoke all on function public.bank_receipt_report() from public,anon,authenticated,service_role;
grant execute on function public.bank_receipt_report() to authenticated;
revoke all on function public.bank_receipt_take(),public.bank_receipt_finish(uuid,uuid,text,text,text),
  public.bank_receipt_open(uuid),public.bank_receipt_health(text) from public,anon,authenticated,service_role;
grant execute on function public.bank_receipt_take(),public.bank_receipt_finish(uuid,uuid,text,text,text),
  public.bank_receipt_open(uuid),public.bank_receipt_health(text) to service_role;
notify pgrst,'reload schema';
