-- 단구점 12/25. 시금치 1단, 국내산 브로콜리 1개, 가정용 신고배 5kg.
-- 기존 상품은 그대로 두고 세 상품의 포장과 배달 가격을 함께 확인한다.
DO $veg_pear$
DECLARE
  rev constant text := '20261129-retail2';
  additions constant jsonb := '{"spinach-1225":2500,"broccoli-kr-1225":1000,"pear-singo-home-5kg-1225":9900}'::jsonb;
  pid text;
  amount integer;
  doc jsonb;
  prices jsonb;
  item jsonb;
  saved jsonb;
  saved_prices jsonb;
  ts timestamptz;
  stamp bigint;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT prices FROM retail_private.price_catalog
    WHERE singleton AND price_revision=rev FOR UPDATE;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object'
    OR jsonb_typeof(prices) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Unexpected retail catalog format';
  END IF;
  ts := clock_timestamp();
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch FROM ts)*1000)::bigint);
  FOR pid, amount IN SELECT key, value::int FROM jsonb_each_text(additions) LOOP
    IF (doc->'items') ? pid OR prices ? pid THEN
      RAISE EXCEPTION 'Product already present %', pid;
    END IF;
    item := jsonb_build_object('price',amount,'priceExplicit',true,'priceRevision',rev,
      'stockRevision',rev,'soldout',false,'updatedAt',stamp);
    prices := jsonb_set(prices,ARRAY[pid],jsonb_build_object('price',amount));
    doc := jsonb_set(doc,ARRAY['items',pid],item);
  END LOOP;
  doc := doc || jsonb_build_object('updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=prices WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc,updated_at=ts WHERE key='retail_catalog';
  SELECT products INTO STRICT saved_prices FROM retail_private.price_catalog
    WHERE singleton AND price_revision=rev;
  SELECT value INTO STRICT saved FROM public.app_state WHERE key='retail_catalog';
  IF saved_prices IS DISTINCT FROM prices OR saved IS DISTINCT FROM doc THEN
    RAISE EXCEPTION 'Unexpected catalog change';
  END IF;
  FOR pid, amount IN SELECT key, value::int FROM jsonb_each_text(additions) LOOP
    item := saved->'items'->pid;
    IF retail_private.line_price(pid,0,'pickup',item,ts) IS DISTINCT FROM amount
      OR retail_private.line_price(pid,0,'delivery',item,ts) IS DISTINCT FROM amount THEN
      RAISE EXCEPTION 'Order price mismatch for %', pid;
    END IF;
  END LOOP;
END $veg_pear$;
