-- 단구점 12/27 새입고 500g 두 규격만 변경한다. 기존 3×5 재고와 수량·품절 설정은 유지한다.
DO $fresh1227$
DECLARE
  rev constant text := '20261129-retail2';
  start_at constant text := '2026-12-27 20:00';
  end_at constant text := '2026-12-28 00:00';
  t0 constant timestamptz := start_at::timestamp at time zone 'Asia/Seoul';
  t1 constant timestamptz := end_at::timestamp at time zone 'Asia/Seoul';
  plan constant jsonb := '[
    {"id":"strawberry-event-35-fresh-1227","deal":8500,"base":9900},
    {"id":"strawberry-event-34-fresh-1227","deal":11800,"base":12800}
  ]';
  doc jsonb; pr jsonb; item jsonb; ov jsonb; ts timestamptz; stamp bigint;
  x record; t timestamptz; m text; expected int;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  ts := clock_timestamp();
  IF ts<t0 OR ts>=t1 THEN RAISE EXCEPTION 'Outside Dec 27 evening'; END IF;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch from ts)*1000)::bigint);
  FOR x IN SELECT * FROM jsonb_to_recordset(plan) AS p(id text,deal int,base int) LOOP
    item := pr->x.id;
    ov := doc->'items'->x.id;
    IF (item->>'price')::int IS DISTINCT FROM x.deal OR (ov->>'price')::int IS DISTINCT FROM x.deal
      OR item->>'retailAvailableFrom' IS DISTINCT FROM start_at OR item ? 'opts' OR item ? 'clearance'
      OR ov->>'priceRevision' IS DISTINCT FROM rev OR ov->>'pickupOnly'='true' OR ov->>'grade'='C'
      OR coalesce((ov->>'pickup')::numeric,0)>0 THEN
      RAISE EXCEPTION 'Recheck current fresh product %',x.id;
    END IF;
    item := item || jsonb_build_object('price',x.base,'clearance',
      jsonb_build_object('from',start_at,'to',end_at,'price',x.deal,'pickupOnly',false));
    pr := jsonb_set(pr,ARRAY[x.id],item);
    ov := ov || jsonb_build_object('price',x.base,'priceExplicit',true,'updatedAt',stamp);
    doc := jsonb_set(doc,ARRAY['items',x.id],ov);
  END LOOP;
  UPDATE retail_private.price_catalog SET products=pr WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc||jsonb_build_object('updatedAt',stamp),updated_at=ts WHERE key='retail_catalog';
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog';
  FOR x IN SELECT * FROM jsonb_to_recordset(plan) AS p(id text,deal int,base int) LOOP
    FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
      FOREACH t IN ARRAY ARRAY[t0,t0+interval '1 hour',t1-interval '1 second',t1,t1+interval '10 hours',t1+interval '21 hours'] LOOP
        expected := CASE WHEN t<t1 THEN x.deal ELSE x.base END;
        IF retail_private.line_price(x.id,0,m,doc->'items'->x.id,t) IS DISTINCT FROM expected THEN
          RAISE EXCEPTION 'Fresh price mismatch % % %',x.id,m,t;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END $fresh1227$;
