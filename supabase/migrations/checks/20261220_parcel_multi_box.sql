-- 적용 전후 읽기 전용 대조. 고객·주문·방문 데이터나 함수 본문을 반환하지 않는다.
with bodies as (
 select p.proname as name,md5(regexp_replace(p.prosrc,'[[:space:]]+','','g')) as fingerprint
 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
 where (n.nspname='public' and p.proname in
 ('retail_parcel_request_v3','retail_parcel_request_v4','retail_parcel_staff_v3','retail_parcel_staff_v4',
 'retail_parcel_checkout_v6','retail_parcel_owner_v6','parcel_payment_server_v4','retail_parcel_track_v4'))
 or (n.nspname='hoonie_parcel_private' and p.proname in ('expire_cards','order_boxes7','pay_boxes7','labels7'))
)
select (select jsonb_object_agg(name,fingerprint) from bodies) as bodies,
 exists(select from information_schema.columns where table_schema='hoonie_parcel_private' and table_name='orders_v3'
  and column_name='qty' and is_nullable='NO') as qty,
 to_regclass('hoonie_parcel_private.box_labels7') is not null as labels,
 not has_function_privilege('anon','public.retail_parcel_staff_v4(text,uuid,jsonb)','execute') as staff_private,
 has_function_privilege('anon','public.retail_parcel_checkout_v6(text,jsonb)','execute') as checkout_public,
 exists(select from cron.job where jobname='dangu-parcel-fuji-20261223' and active and command like '%freight=3500%') as shipping_scheduled,
 (select jsonb_agg(jsonb_build_object('price',price,'freight',freight,'stock',stock,'enabled',enabled))
 from hoonie_parcel_private.goods_v3 where not archived) as offers;
