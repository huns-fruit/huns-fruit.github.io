-- 등록 전 키위 가격과 중복 여부 확인
SELECT c.price_revision,
       (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(c.products) e WHERE e.key LIKE '%kiwi%') AS kiwi_prices,
       (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(a.value->'items') e WHERE e.key LIKE '%kiwi%') AS kiwi_overrides
FROM retail_private.price_catalog c CROSS JOIN public.app_state a
WHERE c.singleton AND a.key = 'retail_catalog';

-- 단구점 왕골드키위 8개 묶음. 다른 키위의 기존 가격과 품절 상태는 그대로 둔다.
DO $king_kiwi$
DECLARE
  pid constant text := 'king-goldkiwi-8-1221';
  revision constant text := '20261129-retail2';
  doc jsonb;
  rates jsonb;
  item jsonb;
  t timestamptz;
  stamp bigint;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key = 'retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT rates FROM retail_private.price_catalog
    WHERE singleton AND price_revision = revision FOR UPDATE;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object'
     OR jsonb_typeof(rates) IS DISTINCT FROM 'object'
     OR (doc->'items') ? pid OR rates ? pid THEN
    RAISE EXCEPTION 'Check retail catalog or duplicate SKU %', pid;
  END IF;

  t := clock_timestamp();
  stamp := greatest((doc->>'updatedAt')::bigint + 1, floor(extract(epoch FROM t)*1000)::bigint);
  item := jsonb_build_object('price',9900, 'priceExplicit',true, 'priceRevision',revision,
                             'soldout',false, 'stockRevision',revision, 'updatedAt',stamp);
  UPDATE retail_private.price_catalog
    SET products = jsonb_set(rates, ARRAY[pid], '{"price":9900}'::jsonb)
    WHERE singleton AND price_revision = revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing retail price table'; END IF;
  UPDATE public.app_state
    SET value = jsonb_set(doc, ARRAY['items',pid], item) || jsonb_build_object('updatedAt',stamp),
        updated_at = t
    WHERE key = 'retail_catalog'
    RETURNING value->'items'->pid INTO STRICT item;
  IF item IS NULL OR item->'soldout' IS DISTINCT FROM 'false'::jsonb
     OR retail_private.line_price(pid,0,'pickup',item,t) IS DISTINCT FROM 9900
     OR retail_private.line_price(pid,0,'delivery',item,t) IS DISTINCT FROM 9900 THEN
    RAISE EXCEPTION 'Check king gold kiwifruit price and availability';
  END IF;
END $king_kiwi$;

-- 주문을 생성하지 않고 실제 포장·배달 검증가 확인
WITH kiwi AS (
  SELECT 'king-goldkiwi-8-1221'::text AS pid,
         value->'items'->'king-goldkiwi-8-1221' AS item
  FROM public.app_state WHERE key = 'retail_catalog'
)
SELECT k.pid, c.products->k.pid->>'price' AS base, k.item->>'price' AS visible,
       k.item->>'soldout' AS soldout,
       retail_private.line_price(k.pid,0,'pickup',k.item,now()) AS pickup,
       retail_private.line_price(k.pid,0,'delivery',k.item,now()) AS delivery
FROM kiwi k CROSS JOIN retail_private.price_catalog c WHERE c.singleton;
