-- Optional per-date/zone capacity. No limits are inserted by this migration.
create table purchase_wait.delivery_capacity (
  delivery_day date not null,
  zone text not null check(zone in ('city','outer','business')),
  max_orders integer not null check(max_orders>=0),
  primary key(delivery_day,zone)
);
alter table purchase_wait.delivery_capacity enable row level security;

create function purchase_wait.assert_delivery_capacity(p_order jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
  route text := p_order->>'zone';
  requested_day date;
  slot_limit integer;
  existing integer;
begin
  if p_order->>'mode' is distinct from 'delivery' or route not in ('city','outer','business')
    or coalesce(p_order->>'deliveryDate','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return; end if;
  requested_day := (p_order->>'deliveryDate')::date;
  select max_orders into slot_limit from purchase_wait.delivery_capacity
    where delivery_capacity.delivery_day=requested_day and zone=route for update;
  if not found then return; end if;
  select count(*) into existing from public.retail_orders o
    where o.data->>'mode'='delivery' and o.data->>'zone'=route and o.data->>'deliveryDate'=requested_day::text
      and o.status not in ('canceled','cancelled');
  if existing>=slot_limit then raise exception 'purchase_wait_delivery_capacity'; end if;
end
$$;

create function purchase_wait.delivery_capacity_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if auth.role() in ('anon','authenticated') and coalesce(public.app_role(),'') not in ('admin','staff')
    and exists(select from purchase_wait.settings where starts_on <= (now() at time zone 'Asia/Seoul')::date) then
    perform purchase_wait.assert_delivery_capacity(new.data);
  end if;
  return new;
end
$$;
create trigger purchase_wait_delivery_capacity before insert on public.retail_orders
  for each row execute function purchase_wait.delivery_capacity_guard();

revoke all on function purchase_wait.assert_delivery_capacity(jsonb),purchase_wait.delivery_capacity_guard()
  from public,anon,authenticated;
