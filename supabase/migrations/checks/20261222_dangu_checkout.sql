-- 판매 상품 데이터만 읽어 결제 기준과 화면을 비교한다. 미판매 상품도 품절 상태는 대조한다.
with p as (
 select k id, value->'items'->k o, spec, key
 from retail_private.price_catalog cross join public.app_state
 cross join lateral jsonb_each(products) as j(k,spec)
 where singleton and key='retail_catalog'
), visible as (
 select id, jsonb_strip_nulls(jsonb_build_object(
 'price',o->'price','priceExplicit',o->'priceExplicit','priceRevision',o->'priceRevision',
 'stock',o->'stock','stockRevision',o->'stockRevision','soldout',o->'soldout',
 'pickup',o->'pickup','pickupOnly',o->'pickupOnly','opts',o->'opts','pickupOpts',o->'pickupOpts')) item,
 coalesce(o->'soldout'='true'::jsonb,false) or coalesce((o->>'stock')::numeric<=0,false) unavailable,
 o,spec from p
), expanded as (
 select id,item,unavailable,
 case when not unavailable then (select jsonb_agg(retail_private.line_price(id,0,mode,o,ts) order by ts,mode)
  from unnest(array['delivery','pickup']) mode cross join unnest(array[timestamptz '2026-12-22 20:59:59+09',
  timestamptz '2026-12-22 21:00+09',timestamptz '2026-12-22 23:59:59+09',
  timestamptz '2026-12-23 00:00+09']) ts) end prices
 from visible
 where unavailable or retail_private.available(spec, timestamp '2026-12-22 21:00',(select sale_date from retail_private.price_catalog where singleton))
 or retail_private.available(spec, timestamp '2026-12-23 00:00',(select sale_date from retail_private.price_catalog where singleton))
)
select jsonb_build_object(
 'items',(select jsonb_object_agg(id,case when unavailable then jsonb_build_object('soldout',true) else item end) from expanded),
 'rates',(select jsonb_object_agg(id,prices) from expanded where not unavailable),
 'lettuce_preorder',(select coalesce(o->>'comment','') like '%선주문%' from p where id='lettuce-case-1204'),
 'now_kst',now() at time zone 'Asia/Seoul',
 'today',public.purchase_wait_status(),
 'gate',(select pg_get_functiondef('purchase_wait.is_closed(text,timestamptz)'::regprocedure)),
 'rounds',(select jsonb_agg(jsonb_build_array(mode,purchase_wait.round_at(mode,ts),purchase_wait.is_closed(mode,ts))) from unnest(array['delivery','pickup']) mode cross join unnest(array[timestamptz '2026-12-22 21:00+09',timestamptz '2026-12-22 23:59:59+09']) ts)
) result;
