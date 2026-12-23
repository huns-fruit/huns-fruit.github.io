-- 단구점 일반 왕란 30구. 품절만 지정하고 재고 수량·가격은 유지한다.
DO $king$
DECLARE
  pid constant text := 'egg-king-30';
  rev constant text := '20261129-retail2';
  doc jsonb;
  item jsonb;
  saved jsonb;
  ts timestamptz;
  stamp bigint;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  item := doc->'items'->pid;
  IF item->'soldout' = 'true'::jsonb THEN RETURN; END IF;
  IF item->>'stockRevision' IS DISTINCT FROM rev OR (item->>'stock')::int IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'Check king egg stock before marking sold out';
  END IF;
  ts := clock_timestamp();
  stamp := greatest((doc->>'updatedAt')::bigint+1, floor(extract(epoch FROM ts)*1000)::bigint);
  item := item || jsonb_build_object('soldout',true,'updatedAt',stamp);
  UPDATE public.app_state
    SET value=jsonb_set(doc,ARRAY['items',pid],item)||jsonb_build_object('updatedAt',stamp),
        updated_at=ts
    WHERE key='retail_catalog';
  SELECT value INTO STRICT saved FROM public.app_state WHERE key='retail_catalog';
  IF saved->'items'->pid IS DISTINCT FROM item
     OR ((saved->'items') - pid) IS DISTINCT FROM ((doc->'items') - pid) THEN
    RAISE EXCEPTION 'Unexpected catalog change';
  END IF;
END $king$;
