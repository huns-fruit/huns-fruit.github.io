-- 저녁 8시~9시에는 서버도 손님 주문을 받지 않는다 (2026-12-25 사장님 결정). 화면 점검과 같은 시간.
-- 8시 전에 카드 결제를 시작한 손님(service_role)과 사장님·직원 입력은 막지 않는다.
begin;
create or replace function retail_private.evening_pause(p_at timestamptz) returns boolean
language sql immutable set search_path to '' as $$
  select (p_at at time zone 'Asia/Seoul')::time >= time '20:00' and (p_at at time zone 'Asia/Seoul')::time < time '21:00'
$$;
create or replace function retail_private.evening_pause_guard() returns trigger
language plpgsql set search_path to '' as $$
begin
  if coalesce(auth.jwt()->>'role','') in ('anon','authenticated') and coalesce(public.app_role(),'') not in ('admin','staff')
     and retail_private.evening_pause(clock_timestamp()) then
    raise exception 'evening_pause' using errcode='P0001';
  end if;
  return new;
end $$;
revoke all on function retail_private.evening_pause(timestamptz), retail_private.evening_pause_guard() from public, anon, authenticated;
create or replace trigger ab_evening_pause before insert on public.retail_orders
  for each row execute function retail_private.evening_pause_guard();
commit;
