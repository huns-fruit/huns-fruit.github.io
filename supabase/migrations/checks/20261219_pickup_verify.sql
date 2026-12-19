-- 세 행사품의 결제 단가와 종료 경계를 주문을 만들지 않고 확인.
with berries as (
  select key_id, a.value->'items'->key_id as o
  from retail_private.price_catalog c, public.app_state a, lateral jsonb_object_keys(c.products) as key_id
  where a.key='retail_catalog' and c.singleton and key_id like '%strawberry%'
), timed as (
  select key_id, o->'stock' as stock,
    retail_private.line_price(key_id,0,'pickup',o,now()) now_price,
    retail_private.line_price(key_id,0,'pickup',o,timestamptz '2026-12-19 23:59:59+09') last_price,
    retail_private.line_price(key_id,0,'delivery',o,timestamptz '2026-12-19 23:59:59+09') delivery_price,
    retail_private.line_price(key_id,0,'pickup',o,timestamptz '2026-12-20 00:00:00+09') normal_price
  from berries where o->'soldout' is distinct from 'true'::jsonb and coalesce((o->>'stock')::int,1)>0
)
select now() at time zone 'Asia/Seoul' checked,
(select published_at at time zone 'Asia/Seoul' from purchase_wait.release where day=date '2026-12-19') confirmed,
public.purchase_wait_status() wait_status,
(select jsonb_object_agg(zone,max_orders) from purchase_wait.delivery_capacity where delivery_day=date '2026-12-20') delivery_caps,
jsonb_agg(jsonb_build_array(key_id,stock,now_price,last_price,delivery_price,normal_price) order by key_id)
  filter(where last_price is not null) night_items,
jsonb_object_agg(key_id,normal_price) filter(where normal_price is not null) after_midnight,
(select count(*) from purchase_wait.request where day=date '2026-12-19' and state='pending') pending
from timed;
