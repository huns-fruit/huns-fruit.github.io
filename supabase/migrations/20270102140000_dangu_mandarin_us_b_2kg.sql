-- 단구점 2027-01-02 미국산 B급 만다린 2kg 7,900원 신규 등록. 재고 수량은 지정하지 않는다. 한 번만 실행.
DO $mandarin$
DECLARE
  rev constant text := '20261129-retail2';
  pid constant text := 'mandarin-us-b-2kg-0102';
  base constant int := 7900;
  ts timestamptz; stamp bigint; doc jsonb; pr jsonb; ov jsonb; m text;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object' OR jsonb_typeof(pr) IS DISTINCT FROM 'object'
    OR pr ? pid OR (doc->'items') ? pid THEN RAISE EXCEPTION 'Duplicate or invalid catalog'; END IF;
  ts := clock_timestamp();
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch from ts)*1000)::bigint);
  ov := jsonb_build_object('price',base,'priceExplicit',true,'priceRevision',rev,
    'soldout',false,'stockRevision',rev,'updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=jsonb_set(pr,ARRAY[pid],jsonb_build_object('price',base))
    WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=jsonb_set(doc,ARRAY['items',pid],ov)||jsonb_build_object('updatedAt',stamp),
    updated_at=ts WHERE key='retail_catalog';
  FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
    IF retail_private.line_price(pid,0,m,ov,ts) IS DISTINCT FROM base THEN
      RAISE EXCEPTION 'Order price mismatch %',m; END IF;
  END LOOP;
  IF (SELECT products-pid FROM retail_private.price_catalog WHERE singleton) IS DISTINCT FROM pr
    OR (SELECT (value->'items')-pid FROM public.app_state WHERE key='retail_catalog') IS DISTINCT FROM (doc->'items')
    THEN RAISE EXCEPTION 'Other item changed'; END IF;
END $mandarin$;
