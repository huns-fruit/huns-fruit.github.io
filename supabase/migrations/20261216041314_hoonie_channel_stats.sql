-- Channel measurement only. No changes to checkout, prices or orders.
create table public.hoonie_channel_events (
  logged_at timestamptz not null default clock_timestamp(),
  business_day date not null default (timezone('Asia/Seoul',now())::date),
  channel text not null check(channel in ('threads','soso','daangn')),
  visit uuid not null,
  order_digest text not null default '' check(order_digest='' or order_digest ~ '^[a-f0-9]{64}$'),
  primary key(business_day,channel,visit,order_digest)
);
create unique index hoonie_single_source on public.hoonie_channel_events(business_day,order_digest) where order_digest<>'';
alter table public.hoonie_channel_events enable row level security;
revoke all on public.hoonie_channel_events from public,anon,authenticated;
grant insert(channel,visit,order_digest) on public.hoonie_channel_events to anon,authenticated;
grant select,delete on public.hoonie_channel_events to service_role;
create policy channel_write on public.hoonie_channel_events for insert to anon,authenticated
with check (business_day=timezone('Asia/Seoul',now())::date);
create function public.hoonie_channel_log(p_channel text,p_visit uuid,p_digest text)
returns void language sql volatile security invoker set search_path='' as $$
 insert into public.hoonie_channel_events(channel,visit,order_digest)
 values(p_channel,p_visit,p_digest) on conflict do nothing;
$$;
revoke all on function public.hoonie_channel_log(text,uuid,text) from public;
grant execute on function public.hoonie_channel_log(text,uuid,text) to anon,authenticated;
create function public.hoonie_channel_day(p_day date)
returns table(channel text,visits bigint,buyers bigint,orders bigint,amount numeric)
language sql stable security invoker set search_path='' as $$
 with e as (select * from public.hoonie_channel_events where business_day=p_day),
 o as (select encode(sha256(convert_to('hunine-v1:'||id::text,'UTF8')),'hex') digest,
 created_at,case when data->>'total' ~ '^[0-9]+$' then (data->>'total')::numeric end total
 from public.retail_orders where created_at>=p_day::timestamp at time zone 'Asia/Seoul'
 and created_at<(p_day+1)::timestamp at time zone 'Asia/Seoul' and status not in ('canceled','cancelled')),
 attributed as (
 select e.channel,e.visit,o.digest,o.total from e join o on e.order_digest=o.digest
 and e.logged_at between o.created_at-interval '30 seconds' and o.created_at+interval '15 minutes'
 where exists(select 1 from e v where v.channel=e.channel and v.visit=e.visit and v.order_digest='' and v.logged_at<=e.logged_at))
 select v.channel,count(distinct v.visit),count(distinct a.visit),count(a.digest),
 case when count(a.total)=count(a.digest) then coalesce(sum(a.total),0) end
 from e v left join attributed a on a.channel=v.channel and a.visit=v.visit
 where v.order_digest='' group by v.channel;
$$;
revoke all on function public.hoonie_channel_day(date) from public,anon,authenticated;
grant execute on function public.hoonie_channel_day(date) to service_role;
