create schema if not exists retail_private;
create schema purchase_wait;
revoke all on schema purchase_wait from public, anon, authenticated;

create table purchase_wait.settings (
  singleton boolean primary key default true check (singleton),
  starts_on date,
  pause_until timestamptz,
  push_enabled boolean not null default false
);
insert into purchase_wait.settings default values;

create table purchase_wait.release (
  day date primary key,
  revision text not null,
  published_at timestamptz not null,
  received jsonb not null default '{}'
);
create table purchase_wait.request (
  id uuid primary key default gen_random_uuid(),
  device text not null,
  day date not null,
  mode text not null check (mode in ('delivery','pickup')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  state text not null default 'pending' check (state in ('pending','closed','ready','cancelled','converted')),
  lines jsonb not null,
  offer jsonb,
  subscription uuid,
  order_id text unique,
  order_sub bigint,
  unique (device,day,mode)
);
create index purchase_wait_day_state on purchase_wait.request(day,state);
create table purchase_wait.rate (
  fingerprint text not null,
  minute timestamptz not null,
  attempts integer not null,
  primary key(fingerprint,minute)
);
create table purchase_wait.outbox (
  request_id uuid primary key references purchase_wait.request(id) on delete cascade,
  queued_at timestamptz not null default now(),
  state text not null default 'queued' check(state in ('queued','sending','sent','failed','skipped')),
  changed_at timestamptz not null default now(),
  due_at timestamptz not null default now(),
  attempts integer not null default 0,
  reason text
);
alter table purchase_wait.settings enable row level security;
alter table purchase_wait.release enable row level security;
alter table purchase_wait.request enable row level security;
alter table purchase_wait.rate enable row level security;
alter table purchase_wait.outbox enable row level security;

create function purchase_wait.round_at(mode text, at_time timestamptz) returns date
language sql immutable set search_path = '' as $$
  select (at_time at time zone 'Asia/Seoul')::date -
    case when (at_time at time zone 'Asia/Seoul')::time <
       case when mode='delivery' then time '18:00' else time '20:00' end then 1 else 0 end
$$;

create function purchase_wait.is_closed(p_mode text, p_at timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((select starts_on <= purchase_wait.round_at(p_mode,p_at) and (
    coalesce(p_at < pause_until,false)
    or ((p_at at time zone 'Asia/Seoul')::date = purchase_wait.round_at(p_mode,p_at)
        and (p_at at time zone 'Asia/Seoul')::time < time '21:00')
    or not exists(select from purchase_wait.release where day=purchase_wait.round_at(p_mode,p_at)))
    from purchase_wait.settings),false)
$$;

create function purchase_wait.device_key(raw text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if raw is null or raw !~ '^[a-f0-9]{64}$' then raise exception 'invalid device key'; end if;
  return encode(sha256(convert_to(raw,'UTF8')),'hex');
end
$$;

create function purchase_wait.quote(p_lines jsonb,p_mode text,p_catalog jsonb,p_at timestamptz) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(l || jsonb_build_object('price',price,'stock',stock,
    'available',coalesce(price > 0 and stock > 0 and o->'soldout' is distinct from 'true'::jsonb,false))
    order by n),'[]'::jsonb)
  from jsonb_array_elements(p_lines) with ordinality as x(l,n)
  cross join lateral (select p_catalog->'items'->(l->>'pid') as o) as overrides
  cross join lateral (select
    case when p_mode='delivery' and (o->>'grade'='C' or o->'ogrades'->>((l->>'oi')::int)='C') then null
      else retail_private.line_price(l->>'pid',(l->>'oi')::int,p_mode,o,p_at) end as price,
    case when jsonb_typeof(o->'stock')='number' then greatest(0,(o->>'stock')::int) end as stock) as offer
$$;

create function public.purchase_wait_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('enabled',coalesce(starts_on <= (now() at time zone 'Asia/Seoul')::date,false),
    'delivery',purchase_wait.is_closed('delivery',now()),'pickup',purchase_wait.is_closed('pickup',now()))
  from purchase_wait.settings
$$;

create function public.purchase_wait_save(p_key text,p_mode text,p_lines jsonb,p_subscription jsonb default null,p_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  device_key text := purchase_wait.device_key(p_key);
  at_time timestamptz := clock_timestamp();
  round_day date := purchase_wait.round_at(p_mode,at_time);
  catalog jsonb;
  definitions jsonb;
  clean jsonb;
  push_id uuid;
  request_id uuid;
  attempts int;
begin
  if p_mode is null or p_mode not in ('delivery','pickup') then raise exception 'invalid mode'; end if;
  if not (select coalesce(starts_on <= (at_time at time zone 'Asia/Seoul')::date,false) from purchase_wait.settings)
    then raise exception 'purchase wait disabled'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'invalid lines'; end if;
  if jsonb_array_length(p_lines) not between 1 and 20 or octet_length(p_lines::text)>6000
    then raise exception 'invalid lines'; end if;
  insert into purchase_wait.rate as r values (
    encode(sha256(convert_to(coalesce(public.sec_client_ip(),'unknown'),'UTF8')),'hex'),
    date_trunc('minute',at_time),1)
  on conflict(fingerprint,minute) do update set attempts=r.attempts+1 returning r.attempts into attempts;
  if attempts>12 then return null; end if;
  -- During normal hours a sold-out request belongs to the next publication.
  if not purchase_wait.is_closed(p_mode,at_time) then
    round_day := (at_time at time zone 'Asia/Seoul')::date;
    if exists(select from purchase_wait.release where day=round_day) then round_day := round_day+1; end if;
  end if;
  if p_id is not null then
    select day into round_day from purchase_wait.request where id=p_id and device=device_key
      and mode=p_mode and state='pending' and expires_at>at_time;
    if not found then return null; end if;
  end if;
  perform pg_advisory_xact_lock(617024,round_day-date '2000-01-01');
  if exists(select from purchase_wait.release where day=round_day) then return null; end if;
  select value into strict catalog from public.app_state where key='retail_catalog';
  select products into strict definitions from retail_private.price_catalog where singleton;
  if exists(select from jsonb_array_elements(p_lines) as x(l)
    where jsonb_typeof(l) is distinct from 'object'
      or coalesce(l->>'pid','') !~ '^[a-zA-Z0-9_-]{1,100}$'
      or coalesce(l->>'oi','') !~ '^([0-9]|[1-9][0-9])$'
      or coalesce(l->>'qty','') !~ '^([1-9]|1[0-9]|20)$') then raise exception 'invalid quantities'; end if;
  select jsonb_agg(jsonb_build_object('pid',l->>'pid','oi',(l->>'oi')::int,'qty',(l->>'qty')::int,
    'restock',catalog->'items'->(l->>'pid')->'soldout'='true'::jsonb
      or coalesce(catalog->'items'->(l->>'pid')->>'stock','')='0')) into clean
  from jsonb_array_elements(p_lines) as x(l)
  where definitions ? (l->>'pid')
    and (case when definitions->(l->>'pid') ? 'opts'
          then definitions->(l->>'pid')->'opts'->((l->>'oi')::int) is not null else (l->>'oi')::int=0 end)
    and (p_mode='pickup' or (
      definitions->(l->>'pid')->'pickupOnly' is distinct from 'true'::jsonb
      and catalog->'items'->(l->>'pid')->'pickupOnly' is distinct from 'true'::jsonb
      and catalog->'items'->(l->>'pid')->>'grade' is distinct from 'C'
      and catalog->'items'->(l->>'pid')->'ogrades'->>((l->>'oi')::int) is distinct from 'C'
      and not coalesce((definitions->(l->>'pid')->'clearance'->>'pickupOnly')::boolean and
        (at_time at time zone 'Asia/Seoul') >= (definitions->(l->>'pid')->'clearance'->>'from')::timestamp and
        (at_time at time zone 'Asia/Seoul') < (definitions->(l->>'pid')->'clearance'->>'to')::timestamp,false)));
  if jsonb_array_length(clean) is distinct from jsonb_array_length(p_lines) or exists(
    select from jsonb_array_elements(clean) as x(l) group by l->>'pid',l->>'oi' having count(*)>1
  ) then raise exception 'invalid product or fulfillment'; end if;
  if p_id is null and not purchase_wait.is_closed(p_mode,at_time) and exists(
    select from jsonb_array_elements(clean) as x(l) where l->'restock' is distinct from 'true'::jsonb
  ) then raise exception 'only out-of-stock items can be requested now'; end if;
  if p_subscription is not null then
    select id into push_id from public.push_subscriptions
    where active and not is_admin_test and endpoint=p_subscription->>'endpoint' and auth=p_subscription->>'auth';
    if push_id is null then raise exception 'push subscription not found'; end if;
  end if;
  if p_id is not null then
    update purchase_wait.request set lines=clean,subscription=push_id,updated_at=at_time
      where id=p_id and device=device_key and state='pending' and expires_at>at_time returning id into request_id;
    return request_id;
  end if;
  insert into purchase_wait.request as r (device,day,mode,lines,subscription)
  values(device_key,round_day,p_mode,clean,push_id)
  on conflict(device,day,mode) do update set lines=excluded.lines,subscription=excluded.subscription,
      updated_at=at_time,state='pending',expires_at=at_time+interval '7 days'
  where r.state in ('pending','cancelled') returning id into request_id;
  return request_id;
end
$$;

create function public.purchase_wait_list(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'day',r.day,'mode',r.mode,'state',r.state,
    'lines',r.lines,'notify',r.subscription is not null,'offer',r.offer,'current',case when r.state='ready' then
      purchase_wait.quote(r.lines,r.mode,c.value,now()) end,
    'can_load',r.state='ready' and not purchase_wait.is_closed(r.mode,now())
      and r.day >= purchase_wait.round_at(r.mode,now())) order by r.day desc,r.mode),'[]'::jsonb)
  from purchase_wait.request r cross join public.app_state c
  where c.key='retail_catalog' and r.device=purchase_wait.device_key(p_key) and r.expires_at>now()
$$;

create function public.purchase_wait_cancel(p_key text,p_id uuid) returns boolean
language sql security definer set search_path = '' as $$
  with cancelled as (
    update purchase_wait.request set state='cancelled', subscription=null,updated_at=now()
    where id=p_id and device=purchase_wait.device_key(p_key) and state in ('pending','ready','closed')
      and expires_at>now() returning id
  ) select exists(select from cancelled)
$$;

create function public.purchase_wait_publish(p_received jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  at_time timestamptz := clock_timestamp();
  round_day date := (at_time at time zone 'Asia/Seoul')::date;
  catalog jsonb;
  affected int;
begin
  if public.app_role() is distinct from 'admin' then raise exception 'forbidden' using errcode='42501'; end if;
  if not exists(select from purchase_wait.settings where starts_on<=round_day)
    then raise exception 'purchase wait disabled'; end if;
  if (at_time at time zone 'Asia/Seoul')::time < time '20:00'
    then round_day := round_day-1; end if;
  if jsonb_typeof(p_received) is distinct from 'object' or octet_length(p_received::text)>12000
    then raise exception 'invalid receiving quantities'; end if;
  if exists(select from jsonb_each_text(p_received) where key !~ '^[a-zA-Z0-9_-]{1,100}$' or value !~ '^[0-9]{1,6}$')
    then raise exception 'invalid receiving quantities'; end if;
  perform pg_advisory_xact_lock(617024,round_day-date '2000-01-01');
  select value into strict catalog from public.app_state where key='retail_catalog' for share;
  insert into purchase_wait.release values(round_day,coalesce(catalog->>'updatedAt',''),at_time,p_received)
    on conflict(day) do nothing;
  if not found then return jsonb_build_object('day',round_day,'already',true); end if;
  update purchase_wait.request r set offer=purchase_wait.quote(r.lines,r.mode,catalog,at_time),state='ready',updated_at=at_time
    where day=round_day and state='pending' and expires_at>at_time;
  get diagnostics affected = row_count;
  update purchase_wait.request r set state='closed' where day=round_day and state='ready'
    and not exists(select from jsonb_array_elements(r.offer) a where a->'available'='true'::jsonb);
  insert into purchase_wait.outbox(request_id,due_at)
    select r.id,greatest(at_time, (round_day + time '21:00') at time zone 'Asia/Seoul',
                         (select pause_until from purchase_wait.settings))
    from purchase_wait.request r where r.day=round_day and r.state='ready' and r.subscription is not null
      and (select push_enabled from purchase_wait.settings)
    on conflict do nothing;
  return jsonb_build_object('day',round_day,'confirmed',affected);
end
$$;

create function public.purchase_wait_admin() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if public.app_role() is distinct from 'admin' then raise exception 'forbidden' using errcode='42501'; end if;
  with recent as (select * from purchase_wait.request where created_at>=now()-interval '30 days' and state<>'cancelled'),
  active as (select * from recent where expires_at>now() and state='pending'),
  demand as (
    select l->>'pid' pid,sum((l->>'qty')::int) wanted,
      coalesce(sum((l->>'qty')::int) filter(where l->'restock'='true'::jsonb),0) restock
    from active cross join lateral jsonb_array_elements(lines) as x(l) group by 1
  ), trends as (
    select l->>'pid' pid,(created_at at time zone 'Asia/Seoul')::date as demand_day,sum((l->>'qty')::int) qty
    from recent cross join lateral jsonb_array_elements(lines) as x(l) group by 1,2
  )
  select jsonb_build_object(
    'active', (select count(distinct device) from active),
    'modes',(select jsonb_object_agg(mode,n) from (select mode,count(*) n from active group by mode) m),
    'hours',(select jsonb_object_agg(h,n) from (select extract(hour from created_at at time zone 'Asia/Seoul') h,count(*) n from recent group by 1) x),
    'confirmed',(select count(*) from recent where state in ('ready','converted')),
    'unconverted',(select count(distinct device) from recent where state='ready'),
    'converted',(select count(*) from recent where state='converted'),
    'sales',(select coalesce(sum(r.order_sub),0) from recent r join public.retail_orders o on o.id=r.order_id where o.status not in ('canceled','cancelled')),
    'demand',(select coalesce(jsonb_agg(to_jsonb(d) || jsonb_build_object('stock',c.value->'items'->d.pid->'stock','received',rel.received->d.pid) order by d.restock desc,d.wanted desc),'[]')
              from demand d cross join public.app_state c left join lateral
              (select received from purchase_wait.release order by day desc limit 1) rel on true where c.key='retail_catalog'),
    'trends',(select coalesce(jsonb_agg(to_jsonb(t) order by demand_day,pid),'[]') from trends t),
    'outbox',(select jsonb_object_agg(state,n) from (select state,count(*) n from purchase_wait.outbox group by state) x)
  ) into result;
  return result;
end
$$;

create function purchase_wait.order_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  wait_id text := new.data->>'purchaseWaitId';
  wait_key text := new.data->>'purchaseWaitKey';
  claim purchase_wait.request%rowtype;
  current_quote jsonb;
  catalog jsonb;
  requested_mode text := new.data->>'mode';
  at_time timestamptz := clock_timestamp();
begin
  new.data := new.data - 'purchaseWaitId' - 'purchaseWaitKey';
  if requested_mode is null or requested_mode not in ('pickup','delivery') then return new; end if;
  -- Counter/admin inserts without wait credentials retain their existing path.
  if auth.role() in ('anon','authenticated') and coalesce(public.app_role(),'') not in ('admin','staff') and purchase_wait.is_closed(requested_mode,at_time)
    then raise exception 'purchase_wait_closed'; end if;
  if wait_id is null and wait_key is null then return new; end if;
  select value into strict catalog from public.app_state where key='retail_catalog' for update;
  select * into claim from purchase_wait.request where id::text=wait_id and device=purchase_wait.device_key(wait_key)
    and mode=requested_mode and state='ready' and expires_at>at_time
    and day>=purchase_wait.round_at(requested_mode,at_time) for update;
  if not found or purchase_wait.is_closed(requested_mode,at_time) then raise exception 'purchase_wait_offer_invalid'; end if;
  current_quote := purchase_wait.quote(claim.lines,requested_mode,catalog,at_time);
  if not exists(
    select from jsonb_array_elements(new.data->'items') as x(l)
    join jsonb_array_elements(current_quote) as y(q)
      on q->>'pid'=l->>'pid' and q->>'oi'=coalesce(l->>'oi','0')
    where q->'available'='true'::jsonb and q->'price'=l->'price'
  ) then raise exception 'purchase_wait_offer_changed'; end if;
  update purchase_wait.request set state='converted',order_id=new.id,order_sub=(new.data->>'sub')::bigint,
    subscription=null,updated_at=at_time where id=claim.id;
  return new;
end
$$;
create trigger purchase_wait_order_guard before insert on public.retail_orders
  for each row execute function purchase_wait.order_guard();

create function public.purchase_wait_push_claim() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare jobs jsonb;
begin
  if coalesce(auth.role(),'') <> 'service_role' then raise exception 'forbidden' using errcode='42501'; end if;
  delete from purchase_wait.rate where minute<now()-interval '1 day';
  update purchase_wait.request set subscription=null where expires_at<=now() and subscription is not null;
  delete from purchase_wait.request where expires_at<now()-interval '30 days';
  update purchase_wait.outbox set state='failed',reason='delivery_unknown',changed_at=now()
    where state='sending' and changed_at<now()-interval '15 minutes';
  update purchase_wait.outbox o set state='skipped',changed_at=now()
    from purchase_wait.request r where r.id=o.request_id and o.state='queued'
      and (r.state<>'ready' or r.expires_at<=now() or not exists(
        select from public.push_subscriptions s where s.id=r.subscription and s.active and not s.is_admin_test));
  if not (select push_enabled from purchase_wait.settings) then return '[]'; end if;
  with next_jobs as (
    select o.request_id from purchase_wait.outbox o join purchase_wait.request r on r.id=o.request_id
    where o.state='queued' and o.due_at<=now() and r.state='ready' and r.expires_at>now()
      and not purchase_wait.is_closed(r.mode,now()) and r.day>=purchase_wait.round_at(r.mode,now())
    order by o.due_at limit 10 for update of o skip locked
  ), claimed as (
    update purchase_wait.outbox o set state='sending',changed_at=now(),attempts=o.attempts+1
    from next_jobs j where o.request_id=j.request_id returning o.request_id
  ) select coalesce(jsonb_agg(jsonb_build_object('id',j.request_id,'endpoint',s.endpoint,
      'keys',jsonb_build_object('p256dh',s.p256dh,'auth',s.auth))),'[]') into jobs
    from claimed j join purchase_wait.request r on r.id=j.request_id
    join public.push_subscriptions s on s.id=r.subscription and s.active and not s.is_admin_test;
  return jobs;
end
$$;

create function public.purchase_wait_push_finish(p_id uuid,p_result text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(),'') <> 'service_role' then raise exception 'forbidden' using errcode='42501'; end if;
  if p_result is null or p_result not in ('sent','rejected','retry','delivery_unknown','dry_run')
    then raise exception 'invalid push result'; end if;
  update purchase_wait.outbox set state=case
    when p_result='sent' then 'sent' when p_result='dry_run' then 'skipped'
    when p_result='retry' and attempts<3 then 'queued' else 'failed' end,
    reason=p_result,changed_at=now(),due_at=now()+interval '5 minutes'
  where request_id=p_id and state='sending';
end
$$;

revoke all on all functions in schema purchase_wait from public, anon, authenticated;
revoke all on function public.purchase_wait_status(),public.purchase_wait_save(text,text,jsonb,jsonb,uuid),
  public.purchase_wait_list(text),public.purchase_wait_cancel(text,uuid),public.purchase_wait_publish(jsonb),
  public.purchase_wait_admin(),public.purchase_wait_push_claim(),public.purchase_wait_push_finish(uuid,text)
  from public, anon, authenticated;
grant execute on function public.purchase_wait_status(),public.purchase_wait_save(text,text,jsonb,jsonb,uuid),
  public.purchase_wait_list(text),public.purchase_wait_cancel(text,uuid) to anon, authenticated;
grant execute on function public.purchase_wait_publish(jsonb),public.purchase_wait_admin() to authenticated;
grant execute on function public.purchase_wait_push_claim(),public.purchase_wait_push_finish(uuid,text) to service_role;
