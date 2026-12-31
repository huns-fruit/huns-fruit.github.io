-- 택배 접수에도 차단한 전화번호를 적용한다. (배달·포장은 place_order 가 이미 검사)
-- 새 접수만 거절한다. 이미 받은 택배, 가격, 재고, 차단 명단은 바꾸지 않는다.
-- 22023 은 retail_parcel_checkout_v6 이 {"code":"invalid"} 로 돌려주는 오류라서 화면이 깨지지 않는다.
-- 되돌리기: drop trigger parcel_blocked_phone on hoonie_parcel_private.orders_v3;
--           drop function hoonie_parcel_private.guard_blocked_phone();
begin;
set local lock_timeout = '4s';
create or replace function hoonie_parcel_private.guard_blocked_phone() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.sec_phone_blocked(public.sec_digits(new.phone)) is not null then
    raise exception '접수 정보를 확인해 주세요' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function hoonie_parcel_private.guard_blocked_phone() from public, anon, authenticated;
drop trigger if exists parcel_blocked_phone on hoonie_parcel_private.orders_v3;
create trigger parcel_blocked_phone before insert on hoonie_parcel_private.orders_v3
  for each row execute function hoonie_parcel_private.guard_blocked_phone();
commit;
