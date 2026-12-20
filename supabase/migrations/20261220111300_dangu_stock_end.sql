-- 재고 상품에만 한국시간 종료 시각 지정. 수량, 주문, 새 입고분은 그대로 유지.
do $endstock$
declare rates jsonb; result jsonb; id_old text;
begin
 select products into strict rates from retail_private.price_catalog where singleton for update;
 foreach id_old in array array['strawberry-nonsan-35-1217','strawberry-schi-1kg'] loop
  if not (rates ? id_old) or rates->id_old ? 'availTo' then raise exception 'Check %',id_old; end if;
  rates:=jsonb_set(rates,array[id_old,'availTo'],to_jsonb('2026-12-21 00:00'::text));
 end loop;
 update retail_private.price_catalog set products=rates where singleton;
 select jsonb_object_agg(id,jsonb_build_array(
 retail_private.line_price(id,0,'delivery',value->'items'->id,'2026-12-20 23:59:59+09'),
 retail_private.line_price(id,0,'delivery',value->'items'->id,'2026-12-21 00:00+09'),
 retail_private.line_price(id,0,'pickup',value->'items'->id,'2026-12-20 23:59:59+09'),
 retail_private.line_price(id,0,'pickup',value->'items'->id,'2026-12-21 00:00+09')
 )) into result from public.app_state cross join unnest(array['strawberry-nonsan-35-1217','strawberry-schi-1kg','strawberry-nonsan-35-1220','strawberry-schi-dessert-1220']) id where key='retail_catalog';
 if result is distinct from '{
 "strawberry-nonsan-35-1217":[8900,null,8900,null],
 "strawberry-schi-1kg":[25000,null,25000,null],
 "strawberry-nonsan-35-1220":[9000,9000,9000,9000],
 "strawberry-schi-dessert-1220":[28800,28800,28800,28800]
 }'::jsonb then raise exception 'Check midnight prices %',result; end if;
end $endstock$;
