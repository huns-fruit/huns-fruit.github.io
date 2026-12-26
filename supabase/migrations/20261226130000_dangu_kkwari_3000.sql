-- 단구점 12/26 꽈리고추 1팩 2,000원 → 3,000원 (사장님 요청)
DO $p$
DECLARE
  rev constant text := '20261129-retail2';
  pid constant text := 'kkwari';
  amount constant int := 3000;
  doc jsonb; prices jsonb; ts timestamptz := clock_timestamp(); stamp bigint; m text;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT prices FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  IF (prices->pid->>'price')::int IS DISTINCT FROM 2000 OR (doc->'items'->pid->>'price')::int IS DISTINCT FROM 2000 THEN
    RAISE EXCEPTION 'Unexpected current price for %', pid;
  END IF;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1, floor(extract(epoch FROM ts)*1000)::bigint);
  prices := jsonb_set(prices, ARRAY[pid,'price'], to_jsonb(amount));
  doc := jsonb_set(doc, ARRAY['items',pid], (doc->'items'->pid) || jsonb_build_object(
    'price',amount,'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp));
  doc := doc || jsonb_build_object('updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=prices WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc, updated_at=ts WHERE key='retail_catalog';
  FOREACH m IN ARRAY ARRAY['pickup','delivery'] LOOP
    IF retail_private.line_price(pid,0,m,doc->'items'->pid,ts) IS DISTINCT FROM amount THEN
      RAISE EXCEPTION 'Order price mismatch for % %', pid, m;
    END IF;
  END LOOP;
END $p$;
