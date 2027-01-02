-- 제주산 흙당근 1kg 2,000원 판매 재개. 2027-01-02 사장님 지시. 가격은 그대로 두고 품절만 푼다. 1회 적용.
DO $carrot0102$
DECLARE
  pid constant text := 'carrot-1kg-1202';
  doc jsonb; old_item jsonb; new_item jsonb; written jsonb; ts timestamptz; stamp bigint;
BEGIN
  PERFORM set_config('lock_timeout','3s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  ts := clock_timestamp();
  old_item := doc->'items'->pid;
  IF old_item->>'price' IS DISTINCT FROM '2000' OR old_item->>'soldout' IS DISTINCT FROM 'true'
    OR (SELECT products->pid FROM retail_private.price_catalog WHERE singleton) IS DISTINCT FROM '{"price":2000}'::jsonb
    THEN RAISE EXCEPTION 'Recheck carrot'; END IF;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch FROM ts)*1000)::bigint);
  new_item := old_item||jsonb_build_object('soldout',false,'updatedAt',stamp);
  UPDATE public.app_state SET value=jsonb_set(doc,ARRAY['items',pid],new_item)||jsonb_build_object('updatedAt',stamp),updated_at=ts
    WHERE key='retail_catalog' RETURNING value INTO STRICT written;
  IF written->'items'->pid IS DISTINCT FROM new_item
    OR ((written->'items')-pid) IS DISTINCT FROM ((doc->'items')-pid)
    OR retail_private.line_price(pid,0,'delivery',new_item,ts) IS DISTINCT FROM 2000
    OR retail_private.line_price(pid,0,'pickup',new_item,ts) IS DISTINCT FROM 2000
    THEN RAISE EXCEPTION 'Carrot price or unrelated item mismatch'; END IF;
END $carrot0102$;
