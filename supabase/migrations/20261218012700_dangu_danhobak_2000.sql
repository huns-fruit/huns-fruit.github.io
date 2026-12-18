-- 단구점 국내산 단호박 1통 2,000원. 기존 품목 ID와 주문 기록 보존.
DO $squash$
DECLARE
  doc jsonb; row_to_change jsonb; rates jsonb; item_price jsonb; stamp bigint;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT rates FROM retail_private.price_catalog WHERE singleton FOR UPDATE;
  row_to_change := doc->'items'->'danhobak';
  item_price := rates->'danhobak';
  IF (row_to_change->>'price')::int IS DISTINCT FROM 1000
    OR (row_to_change->>'soldout')::boolean IS DISTINCT FROM true
    OR (item_price->>'price')::int IS DISTINCT FROM 1000
    OR coalesce((row_to_change->>'stock')::int,-1) = 0
    OR coalesce((row_to_change->>'pickup')::int,0) > 0
  THEN RAISE EXCEPTION 'Danhobak listing changed since review'; END IF;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1, floor(extract(epoch from clock_timestamp())*1000)::bigint);
  row_to_change := row_to_change || jsonb_build_object('price',2000,'soldout',false,'priceExplicit',true,'updatedAt',stamp);
  UPDATE public.app_state SET value=jsonb_set(doc,ARRAY['items','danhobak'],row_to_change,false)
    || jsonb_build_object('updatedAt',stamp), updated_at=clock_timestamp()
    WHERE key='retail_catalog';
  UPDATE retail_private.price_catalog
    SET products=jsonb_set(rates,ARRAY['danhobak','price'],'2000'::jsonb,false)
    WHERE singleton;
END;
$squash$;
