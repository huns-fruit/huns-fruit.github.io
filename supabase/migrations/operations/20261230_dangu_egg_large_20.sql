-- 1. 변경 전 점검 (당시 1판). 3. 변경 후 같은 조회로 20판 확인.
SELECT now() AT TIME ZONE 'Asia/Seoul' AS checked_kst, pid,
  products->pid->'stock' AS default_stock, value->'items'->pid AS settings,
  retail_private.line_price(pid,0,'delivery',value->'items'->pid,now()) AS delivery,
  retail_private.line_price(pid,0,'pickup',value->'items'->pid,now()) AS pickup
FROM public.app_state CROSS JOIN retail_private.price_catalog
CROSS JOIN unnest(ARRAY['egg-large-20261125','egg-xl-20261125']) pid
WHERE key='retail_catalog' AND singleton ORDER BY pid;

-- 단구점 대란 30구 한 판, 포장·배달 합산. 일회성 작업이며 주문 후 재실행하지 않는다.
DO $$
DECLARE
  pid constant text := 'egg-large-20261125';
  doc jsonb; item jsonb; saved jsonb; ts timestamptz; stamp bigint;
BEGIN
  PERFORM set_config('lock_timeout','4s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  ts := clock_timestamp();
  item := doc->'items'->pid;
  IF (ts AT TIME ZONE 'Asia/Seoul')::date <> date '2026-12-30'
    OR item->'stock' IS DISTINCT FROM '1'::jsonb
    OR item->>'updatedAt' IS DISTINCT FROM '1798025226251'
    OR item->>'stockRevision' IS DISTINCT FROM '20261129-retail2'
    OR coalesce(item->>'soldout','false') <> 'false'
    OR retail_private.line_price(pid,0,'delivery',item,ts) IS DISTINCT FROM 5000
    OR retail_private.line_price(pid,0,'pickup',item,ts) IS DISTINCT FROM 5000
  THEN RAISE EXCEPTION 'Recheck egg stock before change'; END IF;
  stamp := greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch FROM ts)*1000)::bigint);
  item := item || jsonb_build_object('stock',20,'updatedAt',stamp);
  UPDATE public.app_state SET value=jsonb_set(doc,ARRAY['items',pid],item,false) || jsonb_build_object('updatedAt',stamp),
    updated_at=ts WHERE key='retail_catalog' RETURNING value INTO STRICT saved;
  IF saved->'items'->pid IS DISTINCT FROM item OR
     (saved #- ARRAY['items',pid]) - 'updatedAt' IS DISTINCT FROM (doc #- ARRAY['items',pid]) - 'updatedAt'
  THEN RAISE EXCEPTION 'Unexpected catalog change'; END IF;
END $$;

SELECT now() AT TIME ZONE 'Asia/Seoul' AS checked_kst, pid,
  products->pid->'stock' AS default_stock, value->'items'->pid AS settings,
  retail_private.line_price(pid,0,'delivery',value->'items'->pid,now()) AS delivery,
  retail_private.line_price(pid,0,'pickup',value->'items'->pid,now()) AS pickup
FROM public.app_state CROSS JOIN retail_private.price_catalog
CROSS JOIN unnest(ARRAY['egg-large-20261125','egg-xl-20261125']) pid
WHERE key='retail_catalog' AND singleton ORDER BY pid;
