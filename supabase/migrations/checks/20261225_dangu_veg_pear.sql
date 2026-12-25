-- 단구점 12/25. 기존 상품과 새 규격의 판매 상태 및 두 수령 방식의 계산 가격만 대조한다.
WITH targets AS (
  SELECT sku, c.products -> sku AS spec, a.value -> 'items' -> sku AS item
  FROM retail_private.price_catalog c
  JOIN public.app_state a ON a.key = 'retail_catalog'
  CROSS JOIN unnest(ARRAY['spinach','broccoli-local','pear-singo-bag-1218',
    'spinach-1225','broccoli-kr-1225','pear-singo-home-5kg-1225']) AS ids(sku)
  WHERE c.singleton AND c.price_revision = '20261129-retail2'
)
SELECT sku, spec ->> 'price' AS base, item ->> 'price' AS override_price,
       item ->> 'stock' AS stock, item ->> 'soldout' AS soldout,
       CASE WHEN spec IS NOT NULL THEN retail_private.line_price(sku,0,'pickup',item,now()) END AS pickup,
       CASE WHEN spec IS NOT NULL THEN retail_private.line_price(sku,0,'delivery',item,now()) END AS delivery
FROM targets ORDER BY sku;
