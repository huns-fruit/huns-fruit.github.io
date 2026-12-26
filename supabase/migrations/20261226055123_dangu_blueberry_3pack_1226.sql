-- 단구점 12/26 14mm 3팩 전용. 재고 숫자는 설정하지 않는다. 1팩과 전날 행사 ID는 유지.
DO $blue$
DECLARE
  pid constant text := 'blueberry-chile-14-3pack-1226';
  rev constant text := '20261129-retail2';
  ts timestamptz := clock_timestamp();
  start_at constant timestamptz := '2026-12-26 14:45+09';
  close_at constant timestamptz := '2026-12-26 20:00+09';
  rule constant jsonb := '{"price":9900,"retailAvailableFrom":"2026-12-26 14:45","availTo":"2026-12-26 20:00","clearance":{"from":"2026-12-26 14:45","to":"2026-12-26 20:00","price":9900,"pickupOnly":false}}';
  doc jsonb; prices jsonb; stamp bigint; m text; ov jsonb;
BEGIN
  IF ts < start_at OR ts >= close_at THEN RAISE EXCEPTION 'Outside Dec 26 sale'; END IF;
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT prices FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  IF prices ? pid OR doc->'items' ? pid THEN RAISE EXCEPTION 'Bundle already exists'; END IF;
  IF doc->'items'->'blueberry-chile-14-1220'->>'soldout' IS DISTINCT FROM 'false'
     OR doc->'items'->'blueberry-chile-14-1220'->>'stock' IS NOT NULL
  THEN RAISE EXCEPTION 'Recheck single pack availability'; END IF;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1, floor(extract(epoch FROM ts)*1000)::bigint);
  ov := jsonb_build_object('soldout',false,'stockRevision',rev,'price',9900,
                          'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=jsonb_set(prices,ARRAY[pid],rule)
    WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=jsonb_set(doc,ARRAY['items',pid],ov) || jsonb_build_object('updatedAt',stamp),
    updated_at=ts WHERE key='retail_catalog';
  FOREACH m IN ARRAY ARRAY['pickup','delivery'] LOOP
    IF retail_private.line_price(pid,0,m,ov,start_at-interval '1 second') IS NOT NULL
       OR retail_private.line_price(pid,0,m,ov,ts) IS DISTINCT FROM 9900
       OR retail_private.line_price(pid,0,m,ov,close_at-interval '1 second') IS DISTINCT FROM 9900
       OR retail_private.line_price(pid,0,m,ov,close_at) IS NOT NULL
       OR retail_private.line_price(pid,0,m,ov,close_at+interval '1 hour') IS NOT NULL
    THEN RAISE EXCEPTION 'Bundle price or time mismatch: %',m; END IF;
  END LOOP;
END $blue$;
