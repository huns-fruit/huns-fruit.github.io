-- 단구점 12/26 블루베리 묶음 반영 전후 점검. 주문·고객 데이터는 읽지 않는다.
WITH items AS (
  SELECT id, pc.products->id AS rule, s.value->'items'->id AS ov
  FROM retail_private.price_catalog pc CROSS JOIN public.app_state s
  CROSS JOIN unnest(ARRAY['blueberry-chile-14-1220','blueberry-chile-19-1220',
    'blueberry-chile-14-3pack-1225','blueberry-chile-14-3pack-1226']) AS p(id)
  WHERE pc.singleton AND pc.price_revision='20261129-retail2' AND s.key='retail_catalog'
)
SELECT id, rule, ov->'stock' AS stock, ov->'soldout' AS soldout,
  retail_private.line_price(id,0,'pickup',ov,now()) AS pickup,
  retail_private.line_price(id,0,'delivery',ov,now()) AS delivery,
  retail_private.line_price(id,0,'pickup',ov,'2026-12-26 19:59:59+09') AS before_close,
  retail_private.line_price(id,0,'delivery',ov,'2026-12-26 20:00+09') AS at_close,
  retail_private.line_price(id,0,'pickup',ov,'2026-12-27 00:00+09') AS next_day
FROM items ORDER BY id;
