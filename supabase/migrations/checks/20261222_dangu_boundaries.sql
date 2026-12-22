-- 22일 행사 가격 검증용. 고객 정보 및 주문 조회 없음
select jsonb_build_object(
 'availability',pg_get_functiondef('retail_private.available(jsonb,timestamp,date)'::regprocedure),
 'sale', (select sale_date from retail_private.price_catalog where singleton),
 'wait',(select pg_get_functiondef('public.purchase_wait_status()'::regprocedure)),
 'quote',(select jsonb_agg(l) from pg_proc p cross join lateral regexp_split_to_table(p.prosrc,E'\n') l where p.pronamespace='purchase_wait'::regnamespace and p.proname='quote' and l ~ 'price|available|qty|stock'),
 'hooks',(select jsonb_agg(tgname) from pg_trigger where tgrelid='public.retail_orders'::regclass and not tgisinternal),
 'other_products',(select count(*) from retail_private.price_catalog c cross join public.app_state a cross join lateral jsonb_each(c.products) p where a.key='retail_catalog' and c.singleton and p.key not like 'strawberry%' and p.key not like 'pear-chuhwang%' and not coalesce((a.value->'items'->p.key->>'soldout')::boolean,false) and retail_private.line_price(p.key,0,'pickup',a.value->'items'->p.key,timestamptz '2026-12-22 21:00+09') is not null)
) as result;
