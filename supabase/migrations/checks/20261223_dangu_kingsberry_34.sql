WITH berries AS (
  SELECT id, c.products->id AS spec, a.value->'items'->id AS item
  FROM retail_private.price_catalog c
  JOIN public.app_state a ON a.key='retail_catalog'
  CROSS JOIN unnest(ARRAY['strawberry-kingsberry-34-1223','strawberry-trendyfarmer-1223',
    'strawberry-chiaksan-34-1223','strawberry-kings','strawberry-kingsberry-500-1210',
    'strawberry-kingsberry-stock-1218','strawberry-kingsberry-1kg-1218']) id
  WHERE c.singleton AND c.price_revision='20261129-retail2'
)
SELECT id, spec->>'price' AS base, item->>'stock' AS stock, item->>'soldout' AS soldout,
       CASE WHEN spec IS NOT NULL AND id LIKE '%-1223'
            THEN retail_private.line_price(id,0,'pickup',item,now()) END AS pickup,
       CASE WHEN spec IS NOT NULL AND id LIKE '%-1223'
            THEN retail_private.line_price(id,0,'delivery',item,now()) END AS delivery
FROM berries ORDER BY id;
