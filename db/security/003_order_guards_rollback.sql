-- 20261231223000_order_guards.sql 되돌리기. 주문 기록은 건드리지 않는다.
begin;
drop trigger if exists aa_order_shape on public.retail_orders;
drop trigger if exists aa_bulk_order_guard on public.bulk_orders;
drop function if exists retail_private.order_shape_guard();
drop function if exists retail_private.bulk_order_guard();
update public.sec_settings set ip_mode='log', ip_max=5, ip_window_min=10, updated_at=now(), updated_by='security-1231-rollback' where id=1;
commit;
