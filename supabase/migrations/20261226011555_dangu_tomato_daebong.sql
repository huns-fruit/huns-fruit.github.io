-- 단구점 12/26 국내산 토마토 1봉 추가, 기존 대봉감 10개 판매 재개.
-- 다른 규격과 별도 상품이다. 이미 등록된 상품이나 이후 변경된 재고를 덮어쓰지 않는다.
DO $sale$
DECLARE
  tomato constant text := 'tomato-bag-1226';
  persimmon constant text := 'daebong-10-1214';
  rev constant text := '20261129-retail2';
  ts timestamptz := clock_timestamp();
  doc jsonb; prices jsonb; stamp bigint; m text;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT prices FROM retail_private.price_catalog
    WHERE singleton AND price_revision=rev FOR UPDATE;
  IF prices ? tomato OR (doc->'items') ? tomato THEN
    RAISE EXCEPTION 'Tomato already present';
  END IF;
  IF prices->persimmon IS DISTINCT FROM '{"price":7900}'::jsonb
     OR doc->'items'->persimmon IS DISTINCT FROM jsonb_build_object('soldout',true,'stockRevision',rev) THEN
    RAISE EXCEPTION 'Recheck daebong 10 before reopening';
  END IF;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1, floor(extract(epoch FROM ts)*1000)::bigint);
  prices := jsonb_set(prices, ARRAY[tomato], '{"price":4000}'::jsonb);
  doc := jsonb_set(doc, ARRAY['items',tomato], jsonb_build_object(
    'soldout',false,'stockRevision',rev,'price',4000,'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp));
  doc := jsonb_set(doc, ARRAY['items',persimmon], (doc->'items'->persimmon)
    || jsonb_build_object('soldout',false,'updatedAt',stamp));
  doc := doc || jsonb_build_object('updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=prices WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc, updated_at=ts WHERE key='retail_catalog';
  FOREACH m IN ARRAY ARRAY['pickup','delivery'] LOOP
    IF retail_private.line_price(tomato,0,m,doc->'items'->tomato,ts) IS DISTINCT FROM 4000
       OR retail_private.line_price(persimmon,0,m,doc->'items'->persimmon,ts) IS DISTINCT FROM 7900 THEN
      RAISE EXCEPTION 'Unexpected checkout price for %', m;
    END IF;
  END LOOP;
END $sale$;
