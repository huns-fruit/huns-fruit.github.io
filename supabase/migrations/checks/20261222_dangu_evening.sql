-- 12/22 단구점 행사 사전·사후 검수. 고객/주문 정보는 조회하지 않는다.
with ids as (select unnest(array[
'strawberry-schi-500-1220','strawberry-nonsan-35-1220','strawberry-chungju-35-1217','strawberry-chungju-35-1222','strawberry-nonsan-34-1220','strawberry-schi-dessert-1220','strawberry-schi-stock-1222','strawberry-papa-1221','tangerine-seogwipo-s','tangerine-seogwipo-m','pear-chuhwang-1218','pear-chuhwang-10-1222','lettuce-case-1204','sangchu-2kg-1202','daepa','tangerine-haetbit-2s-1221']) id),
data as (select id,products->id spec,value->'items'->id it, price_revision rev
from ids cross join retail_private.price_catalog cross join public.app_state where singleton and key='retail_catalog')
select jsonb_build_object(
 'clock',now() at time zone 'Asia/Seoul','gate',public.purchase_wait_status(),
 'settings',(select jsonb_build_array(starts_on,push_enabled,pause_until) from purchase_wait.settings),
 'release',(select count(*) from purchase_wait.release where day=date '2026-12-22'),
 'jobs',(select jsonb_agg(jobname) from cron.job where active and (jobname like 'dangu-%' or jobname ilike '%purchase%')),
 'items',(select jsonb_object_agg(id,jsonb_build_array(spec,it-'comment'-'memo'-'updatedAt',retail_private.line_price(id,0,'delivery',it,now()))) from data),
 'line',pg_get_functiondef('retail_private.line_price(text,integer,text,jsonb,timestamptz)'::regprocedure),
 'guards',(select jsonb_agg(l) from regexp_split_to_table(pg_get_functiondef('public.place_order(jsonb)'::regprocedure),E'\n') l where l ~ 'daepa|2026-12-2|stock|line_price|v_price_at|preorder|unit|hidden|purchase_wait|available|soldout'),
 'catalog_revision',(select max(rev) from data)
) as result;
