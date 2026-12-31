-- 주문 폭탄·이상한 주문 막기 (2026-12-31 준비). 정상 주문, place_order 본문, 가격, 재고, 기존 주문은 바꾸지 않는다.
--  1) 소매몰: 상품 이름·옵션·단위가 글자가 아니거나 10만 바이트가 넘는 새 주문은 저장하지 않는다 (지금까지 가장 긴 주문이 2,488바이트)
--  2) 소매몰: 같은 인터넷에서 10분에 30건까지 받는다. 전에는 5건부터 '의심' 표시만 하고 끝없이 받았다 (최근 14일 최대 2건). 카드 주문은 결제 서버 주소로 적히므로 카드 준비 한도(30)보다 낮추지 않는다
--  3) 식자재 접수(bulk_orders): 비회원 새 접수만 20만 바이트, 가게 전체 10분 40건까지 (지금까지 모두 11건)
-- 되돌리기: db/security/003_order_guards_rollback.sql
begin;
create or replace function retail_private.order_shape_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if octet_length(new.data::text) > 100000 then raise exception '주문 내용이 너무 길어요'; end if;
  if jsonb_typeof(new.data->'items') = 'array' and exists (
    select from jsonb_array_elements(new.data->'items') i
    where jsonb_typeof(i) <> 'object'
       or coalesce(jsonb_typeof(i->'name'),'null') not in ('string','null')
       or coalesce(jsonb_typeof(i->'opt'),'null')  not in ('string','null')
       or coalesce(jsonb_typeof(i->'unit'),'null') not in ('string','null')
  ) then raise exception '주문 상품 형식 오류'; end if;
  return new;
end $$;
revoke all on function retail_private.order_shape_guard() from public;
drop trigger if exists aa_order_shape on public.retail_orders;
create trigger aa_order_shape before insert on public.retail_orders
  for each row execute function retail_private.order_shape_guard();

create or replace function retail_private.bulk_order_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if coalesce(auth.role(),'') <> 'anon' then return new; end if;   -- 사장님·직원 화면은 그대로
  if octet_length(new.data::text) > 200000 then raise exception '주문 내용이 너무 길어요'; end if;
  new.created_at := now();                                          -- 접수 시각을 속여 횟수 제한을 피하지 못하게
  perform pg_catalog.pg_advisory_xact_lock(20261231, 1);
  if (select count(*) from public.bulk_orders where created_at > now() - interval '10 minutes') >= 40 then
    raise exception '주문이 몰리고 있어요. 잠시 뒤 다시 눌러 주세요';
  end if;
  return new;
end $$;
revoke all on function retail_private.bulk_order_guard() from public;
drop trigger if exists aa_bulk_order_guard on public.bulk_orders;
create trigger aa_bulk_order_guard before insert on public.bulk_orders
  for each row execute function retail_private.bulk_order_guard();

update public.sec_settings set ip_mode='block', ip_max=30, ip_window_min=10, updated_at=now(), updated_by='security-1231' where id=1;
commit;
