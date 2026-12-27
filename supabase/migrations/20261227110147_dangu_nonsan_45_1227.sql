-- 논산 4×5 1팩. 12/27 점검 중 등록하고 밤 9시~자정에만 두 수령 방식 모두 할인한다.
DO $nonsan45$
DECLARE
  rev constant text := '20261129-retail2';
  pid constant text := 'strawberry-nonsan-45-1227';
  opened constant text := '2026-12-27 20:00';
  st constant text := '2026-12-27 21:00';
  en constant text := '2026-12-28 00:00';
  t0 constant timestamptz := opened::timestamp at time zone 'Asia/Seoul';
  t1 constant timestamptz := st::timestamp at time zone 'Asia/Seoul';
  t2 constant timestamptz := en::timestamp at time zone 'Asia/Seoul';
  base constant int := 7900;
  deal constant int := 6900;
  ts timestamptz; stamp bigint; doc jsonb; pr jsonb; ov jsonb; item jsonb;
  m text; t timestamptz; expected int;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  ts := clock_timestamp();
  IF ts<t0 OR ts>=t1 THEN RAISE EXCEPTION 'Outside maintenance window'; END IF;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object' OR jsonb_typeof(pr) IS DISTINCT FROM 'object'
    OR pr ? pid OR (doc->'items') ? pid THEN RAISE EXCEPTION 'Check duplicate or invalid catalog'; END IF;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch from ts)*1000)::bigint);
  item := jsonb_build_object('price',base,'retailAvailableFrom',opened,
    'clearance',jsonb_build_object('from',st,'to',en,'price',deal,'pickupOnly',false));
  ov := jsonb_build_object('price',base,'priceExplicit',true,'priceRevision',rev,
    'soldout',false,'stockRevision',rev,'updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=jsonb_set(pr,ARRAY[pid],item)
    WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=jsonb_set(doc,ARRAY['items',pid],ov)||jsonb_build_object('updatedAt',stamp),
    updated_at=ts WHERE key='retail_catalog';
  SELECT value->'items'->pid INTO STRICT ov FROM public.app_state WHERE key='retail_catalog';
  IF ov->>'soldout' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Missing pack'; END IF;
  FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
    FOREACH t IN ARRAY ARRAY[t0-interval '1 second',t0,t1-interval '1 second',t1,t2-interval '1 second',t2,t1+interval '1 day'] LOOP
      expected := CASE WHEN t<t0 THEN NULL WHEN t>=t1 AND t<t2 THEN deal ELSE base END;
      IF retail_private.line_price(pid,0,m,ov,t) IS DISTINCT FROM expected THEN
        RAISE EXCEPTION 'Nonsan 4x5 price mismatch % %',m,t;
      END IF;
    END LOOP;
  END LOOP;
END $nonsan45$;
