WITH berries AS (
  SELECT id, c.products->id AS spec, a.value->'items'->id AS item,
         c.price_revision AS rev
  FROM retail_private.price_catalog c
  JOIN public.app_state a ON a.key='retail_catalog'
  CROSS JOIN unnest(ARRAY['strawberry-trendyfarmer-1223','strawberry-chiaksan-34-1223','strawberry-chiaksan-1214']) id
  WHERE c.singleton
)
SELECT id, rev, spec->>'price' AS base, item->>'price' AS listed,
       item->>'stock' AS stock, item->>'soldout' AS soldout,
       CASE WHEN spec IS NOT NULL AND id <> 'strawberry-chiaksan-1214'
            THEN retail_private.line_price(id,0,'pickup',item,now()) END AS pickup,
       CASE WHEN spec IS NOT NULL AND id <> 'strawberry-chiaksan-1214'
            THEN retail_private.line_price(id,0,'delivery',item,now()) END AS delivery
FROM berries ORDER BY id;
