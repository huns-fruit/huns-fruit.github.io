-- 단구점 기존 상품, 중복 ID, 판매 시작 조건 확인
select price_revision,
 (select jsonb_object_agg(k,products->k) from jsonb_object_keys(products) k where k ~ 'jujube|daechu|gotgam|bangeonsi') as fruit,
 (select array_agg(k) from jsonb_object_keys(value->'items') k where k ~ 'jujube|daechu') as existing
 from retail_private.price_catalog,public.app_state where singleton and key='retail_catalog';

-- 21시 행사, 자정 복귀 뒤 배달·포장 단가를 읽기 전용으로 대조한다.
select k as id, mode,
 retail_private.line_price(k,0,mode,value->'items'->k,'2026-12-31 21:00:00+09'::timestamptz) as night,
 retail_private.line_price(k,0,mode,value->'items'->k,'2027-01-01 00:00:00+09'::timestamptz) as after_midnight
from public.app_state cross join unnest(array['jujube-b-1kg-1231','jujube-a-1kg-1231','gotgam-b-400g-1231','gotgam-a-big-8-1231','gotgam-a-small-20-1231']) k
cross join unnest(array['delivery','pickup']) mode where key='retail_catalog'
order by k,mode;
