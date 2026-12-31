-- 12/31 국내산 건대추 1kg 두 등급만 추가. 밤 특가 없이 21시부터 같은 가격.
DO $dried$
DECLARE
  rev constant text := '20261129-retail2';
  st constant text := '2026-12-31 21:00';
  starts constant timestamptz := st::timestamp AT TIME ZONE 'Asia/Seoul';
  ids constant text[] := ARRAY['jujube-b-1kg-1231','jujube-a-1kg-1231'];
  prices constant int[] := ARRAY[3500,7900];
  doc jsonb; pr jsonb; original_doc jsonb; original_pr jsonb;
  ts timestamptz; stamp bigint; id1 text; ov jsonb; m text; at_time timestamptz;
BEGIN
  PERFORM set_config('lock_timeout','4s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object' OR jsonb_typeof(pr) IS DISTINCT FROM 'object'
      OR pr ?| ids OR (doc->'items') ?| ids THEN RAISE EXCEPTION 'Unexpected catalog or duplicate ID'; END IF;
  original_doc:=doc; original_pr:=pr; ts:=clock_timestamp();
  stamp:=greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch FROM ts)*1000)::bigint);
  FOR i IN 1..2 LOOP
    id1:=ids[i];
    pr:=jsonb_set(pr,ARRAY[id1],jsonb_build_object('retailAvailableFrom',st,'price',prices[i]));
    ov:=jsonb_build_object('soldout',false,'stockRevision',rev,'price',prices[i],'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp);
    doc:=jsonb_set(doc,ARRAY['items',id1],ov);
  END LOOP;
  UPDATE retail_private.price_catalog SET products=pr WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc||jsonb_build_object('updatedAt',stamp),updated_at=ts WHERE key='retail_catalog';
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog';
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev;
  IF (pr - ids) IS DISTINCT FROM original_pr
    OR jsonb_set(doc-'updatedAt','{items}',(doc->'items')-ids) IS DISTINCT FROM (original_doc-'updatedAt') THEN
    RAISE EXCEPTION 'Other item changed';
  END IF;
  FOR i IN 1..2 LOOP
    id1:=ids[i]; ov:=doc->'items'->id1;
    IF ov->>'soldout' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Missing item'; END IF;
    FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
      IF retail_private.line_price(id1,0,m,ov,starts-interval '1 second') IS NOT NULL THEN RAISE EXCEPTION 'Early availability'; END IF;
      FOREACH at_time IN ARRAY ARRAY[starts,starts+interval '3 hours',starts+interval '13 hours'] LOOP
        IF retail_private.line_price(id1,0,m,ov,at_time) IS DISTINCT FROM prices[i] THEN RAISE EXCEPTION 'Price mismatch % %',id1,m; END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END $dried$;
