-- B급 곶감 판매가·재고를 유지하고 배달만 즉시 중단한다.
DO $pickup$
DECLARE
  pid constant text := 'gotgam-b-400g-1231';
  doc jsonb; old_item jsonb; new_item jsonb; ts timestamptz; stamp bigint; written jsonb;
BEGIN
  PERFORM set_config('lock_timeout','3s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  ts := clock_timestamp();
  old_item := doc->'items'->pid;
  IF old_item IS DISTINCT FROM '{"price":8500,"soldout":false,"updatedAt":1798716646062,"priceExplicit":true,"priceRevision":"20261129-retail2","stockRevision":"20261129-retail2"}'::jsonb
    OR retail_private.line_price(pid,0,'pickup',old_item,ts) IS DISTINCT FROM 8500
    THEN RAISE EXCEPTION 'B catalog changed'; END IF;
  stamp := greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch FROM ts)*1000)::bigint);
  new_item := old_item||jsonb_build_object('updatedAt',stamp,'pickupOnly',true);
  UPDATE public.app_state SET value=jsonb_set(doc,ARRAY['items',pid],new_item)||jsonb_build_object('updatedAt',stamp),updated_at=ts
    WHERE key='retail_catalog' RETURNING value INTO STRICT written;
  IF written->'items'->pid IS DISTINCT FROM new_item OR ((written->'items')-pid) IS DISTINCT FROM ((doc->'items')-pid)
    OR retail_private.line_price(pid,0,'delivery',new_item,ts) IS NOT NULL
    OR retail_private.line_price(pid,0,'pickup',new_item,ts) IS DISTINCT FROM 8500
    THEN RAISE EXCEPTION 'Pickup guard mismatch'; END IF;
END $pickup$;
