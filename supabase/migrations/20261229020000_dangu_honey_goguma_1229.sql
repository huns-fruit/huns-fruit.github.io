-- 단구점 12/29 충주 꿀고구마 5kg 20,000원 → 19,800원, 3kg 15,000원 신규. 한 번만 실행.
DO $honey$
DECLARE
  rev constant text := '20261129-retail2';
  five constant text := 'chungju-honey-5kg-1216';
  three constant text := 'chungju-honey-3kg-1229';
  ts timestamptz; stamp bigint; doc jsonb; pr jsonb; ov jsonb; m text;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  IF (pr->five->>'price')::int IS DISTINCT FROM 20000 OR (doc->'items') ? five
    OR pr ? three OR (doc->'items') ? three THEN RAISE EXCEPTION 'Unexpected current catalog'; END IF;
  ts := clock_timestamp();
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch from ts)*1000)::bigint);
  ov := jsonb_build_object('priceExplicit',true,'priceRevision',rev,'updatedAt',stamp);
  pr := jsonb_set(jsonb_set(pr,ARRAY[five,'price'],'19800'),ARRAY[three],'{"price":15000}');
  doc := jsonb_set(jsonb_set(doc,ARRAY['items',five],ov||'{"price":19800}'),ARRAY['items',three],ov||'{"price":15000}')
    || jsonb_build_object('updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=pr WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc,updated_at=ts WHERE key='retail_catalog';
  FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
    IF retail_private.line_price(five,0,m,doc->'items'->five,ts) IS DISTINCT FROM 19800
      OR retail_private.line_price(three,0,m,doc->'items'->three,ts) IS DISTINCT FROM 15000 THEN
      RAISE EXCEPTION 'Order price mismatch %',m; END IF;
  END LOOP;
END $honey$;
