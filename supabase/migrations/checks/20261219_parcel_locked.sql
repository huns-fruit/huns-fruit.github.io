select now() at time zone 'Asia/Seoul' as kst, public.retail_parcel_catalog_v3() as catalog,
 public.retail_parcel_catalog_v2()->'enabled' as previous_enabled,
 (select enabled from hoonie_parcel_private.gate_v3 where singleton) as gate,
 (select count(*) from hoonie_parcel_private.orders_v3) as new_orders,
 (select count(*) from hoonie_parcel_private.goods_v3) as new_goods,
 has_function_privilege('anon','public.retail_parcel_staff_v3(text,uuid,jsonb)','execute') as anonymous_admin,
 has_function_privilege('authenticated','public.retail_parcel_staff_v3(text,uuid,jsonb)','execute') as logged_in_rpc,
 (select count(*) from pg_class where relnamespace='hoonie_parcel_private'::regnamespace and relname in ('gate_v3','orders_v3','goods_v3') and relrowsecurity) as rls_count;
