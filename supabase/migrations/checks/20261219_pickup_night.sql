-- 단구점 12/19 판매 전후. 고객 정보는 읽지 않고 가격과 상태만 확인한다.
with items as (
  select k as id, p, a.value->'items'->k as o, c.sale_date
  from retail_private.price_catalog c
  cross join public.app_state a
  cross join lateral jsonb_each(c.products) v(k,p)
  where c.singleton and a.key='retail_catalog' and (k like 'strawberry%' or k like '%berry%')
), prices as (
  select *, retail_private.line_price(id,0,'pickup',o,'2026-12-19 21:30+09') as evening,
    retail_private.line_price(id,0,'pickup',o,'2026-12-20 00:00+09') as midnight
  from items
)
select now() at time zone 'Asia/Seoul' kst, public.purchase_wait_status() as status,
(select jsonb_agg(jsonb_build_array(day,published_at at time zone 'Asia/Seoul')) from purchase_wait.release where day>='2026-12-18') as releases,
(select jsonb_agg(jsonb_build_array(mode,state,n)) from (select mode,state,count(*) n from purchase_wait.request where day='2026-12-19' group by 1,2) r) as waits,
(select to_jsonb(s) from purchase_wait.settings s) settings,
(select jsonb_agg(jobname) from cron.job where active and command ~ 'purchase_wait[.]release|purchase_wait_publish') as schedules,
(select prosrc from pg_proc where oid='retail_private.available(jsonb,timestamp,date)'::regprocedure) as availability,
(select jsonb_agg(jsonb_build_array(id,evening,midnight,o->'stock',o->'soldout') order by id) from prices where evening is not null or midnight is not null) as prices,
(select jsonb_object_agg(id,jsonb_build_array(p,o)) from prices where id in ('strawberry-event-35-stock-1218','strawberry-3x5','strawberry-schi-1kg')) as target;
