select jsonb_object_agg(id,jsonb_build_array(
 retail_private.line_price(id,0,'delivery',value->'items'->id,'2026-12-20 23:59:59+09'),
 retail_private.line_price(id,0,'delivery',value->'items'->id,'2026-12-21 00:00+09'),
 retail_private.line_price(id,0,'pickup',value->'items'->id,'2026-12-20 23:59:59+09'),
 retail_private.line_price(id,0,'pickup',value->'items'->id,'2026-12-21 00:00+09')
 )) as prices from public.app_state cross join unnest(array['strawberry-nonsan-35-1217','strawberry-schi-1kg','strawberry-nonsan-35-1220','strawberry-schi-dessert-1220']) id where key='retail_catalog';
