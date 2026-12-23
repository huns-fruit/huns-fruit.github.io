-- 단구점 킹스베리 딸기 3×4 한 팩. 옛 상품과 다른 재고로 등록한다.
-- 시험은 BEGIN; 및 ROLLBACK;으로 감싼 같은 블록으로 한다.
DO $kings$
DECLARE
  pid constant text := 'strawberry-kingsberry-34-1223';
  rev constant text := '20261129-retail2';
  price_each constant int := 14800;
  qty constant int := NULL;
  doc jsonb;
  prices jsonb;
  item jsonb;
  saved jsonb;
  ts timestamptz;
  stamp bigint;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT prices FROM retail_private.price_catalog
    WHERE singleton AND price_revision=rev FOR UPDATE;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object'
    OR jsonb_typeof(prices) IS DISTINCT FROM 'object'
    OR (doc->'items') ? pid OR prices ? pid THEN
    RAISE EXCEPTION 'Verify catalog or duplicate product %',pid;
  END IF;
  ts := clock_timestamp();
  stamp := greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch FROM ts)*1000)::bigint);
  item := jsonb_strip_nulls(jsonb_build_object('price',price_each,'priceExplicit',true,
    'priceRevision',rev,'stock',qty,'stockRevision',rev,'soldout',false,'updatedAt',stamp));
  UPDATE retail_private.price_catalog
    SET products=jsonb_set(prices,ARRAY[pid],jsonb_build_object('price',price_each)) WHERE singleton;
  UPDATE public.app_state
    SET value=jsonb_set(doc,ARRAY['items',pid],item)||jsonb_build_object('updatedAt',stamp),updated_at=ts
    WHERE key='retail_catalog';
  SELECT value INTO STRICT saved FROM public.app_state WHERE key='retail_catalog';
  IF saved->'items'->pid IS DISTINCT FROM item
    OR ((saved->'items') - pid) IS DISTINCT FROM (doc->'items')
    OR retail_private.line_price(pid,0,'pickup',item,ts) IS DISTINCT FROM price_each
    OR retail_private.line_price(pid,0,'delivery',item,ts) IS DISTINCT FROM price_each THEN
    RAISE EXCEPTION 'Check new Kingsberry stock and checkout prices';
  END IF;
END $kings$;
