-- 단구점 일반 소매몰 픽업 가격과 자정 전후, 기존 딸기 행사 확인
with catalog as (
  select 'gyeongsan-fuji-3kg-1219' as pid,c.products,a.value->'items' as items
  from retail_private.price_catalog c cross join public.app_state a
  where c.singleton and a.key='retail_catalog'
)
select now() at time zone 'Asia/Seoul' as kst,products->pid as rule,items->pid as current_override,
 public.purchase_wait_status() as wait, retail_private.line_price(pid,0,'pickup',items->pid,now()) as live_price,
 (select jsonb_object_agg(t,retail_private.line_price(pid,0,'pickup',items->pid,t::timestamptz))
 from unnest(array['2026-12-19 21:59:59+09','2026-12-19 22:00+09','2026-12-19 23:59:59+09','2026-12-20 00:00+09']) t) as prices,
 (select jsonb_agg(retail_private.line_price(k,0,'pickup',items->k,timestamptz '2026-12-19 22:00+09'))
 from unnest(array['strawberry-event-35-stock-1219','strawberry-3x5','strawberry-schi-1kg']) k) as berries,
 (select jsonb_object_agg(zone,max_orders) from purchase_wait.delivery_capacity where delivery_day=date '2026-12-20') as sunday
from catalog;
