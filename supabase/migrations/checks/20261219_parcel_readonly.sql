-- 읽기 전용. 주문 및 고객 데이터는 조회하지 않음
select now() at time zone 'Asia/Seoul' as kst, s.enabled,s.nine_enabled,public.retail_parcel_catalog_v2() as catalog,
(select jsonb_object_agg(k,jsonb_build_array(value->'items'->k->'stock',value->'items'->k->'soldout',value->'items'->k->'price')) from public.app_state cross join unnest(array['goldkiwi-local-3kg-1211','goldkiwi-9kg-parcel-1211']) k where key='retail_catalog') as inventory,
(select jsonb_object_agg(proname,md5(replace(prosrc,chr(13),''))) from pg_proc where pronamespace='hoonie_parcel_private'::regnamespace or (pronamespace='public'::regnamespace and proname like 'retail_parcel_%')) as versions
from hoonie_parcel_private.settings s where id;
select now() at time zone 'Asia/Seoul' as kst, s.enabled, s.nine_enabled, hoonie_parcel_private.valid_price_v1(a.value) as price_3kg_ok, a.value->'items'->'goldkiwi-local-3kg-1211'->'soldout' as sold_3kg,hoonie_parcel_private.stock_v1(a.value) as stock_3kg,hoonie_parcel_private.nine_stock_v2(a.value) as stock_9kg from hoonie_parcel_private.settings s cross join public.app_state a where s.id and a.key='retail_catalog';
