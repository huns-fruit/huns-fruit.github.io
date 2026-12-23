-- 단구점 일반 추황배의 포장·배달 단가를 확인한다. 주문과 재고를 변경하지 않는다.
WITH pear AS (
  SELECT 'pear-chuhwang-1218'::text AS id,
         value->'items'->'pear-chuhwang-1218' AS item
  FROM public.app_state WHERE key='retail_catalog'
)
SELECT id, item->>'stock' AS stock, item->>'soldout' AS soldout,
       item->>'unit' AS unit_override, item->>'price' AS listed,
       retail_private.line_price(id,0,'pickup',item,now()) AS pickup,
       retail_private.line_price(id,0,'delivery',item,now()) AS delivery
FROM pear;
