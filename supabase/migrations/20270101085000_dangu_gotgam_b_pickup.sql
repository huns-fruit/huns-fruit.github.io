-- B급 400g 규격만 종료하고 600g 이상을 픽업 전용으로 교체한다. 기존 주문/결제는 변경하지 않는다.
DO $b600$
DECLARE
  src constant text := 'gotgam-b-400g-1231';
  dest constant text := 'gotgam-b-600g-0101';
  start_at constant text := '2027-01-01 08:50';
  rev constant text := '20261129-retail2';
  doc jsonb; prices jsonb; old_item jsonb; new_item jsonb;
  doc_next jsonb; prices_next jsonb; ts timestamptz; stamp bigint;
BEGIN
  PERFORM set_config('lock_timeout','3s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT prices FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  ts := clock_timestamp();
  old_item := doc->'items'->src;
  IF (ts AT TIME ZONE 'Asia/Seoul') < start_at::timestamp OR
     (ts AT TIME ZONE 'Asia/Seoul')::date <> date '2027-01-01' OR
     prices ? dest OR (doc->'items') ? dest OR
     (prices->src) IS DISTINCT FROM '{"price":8500,"clearance":{"to":"2027-01-01 00:00","from":"2026-12-31 21:00","price":7900,"pickupOnly":false},"retailAvailableFrom":"2026-12-31 21:00"}'::jsonb OR
     (old_item - 'updatedAt') IS DISTINCT FROM
       '{"price":8500,"soldout":false,"priceExplicit":true,"priceRevision":"20261129-retail2","stockRevision":"20261129-retail2","pickupOnly":true}'::jsonb THEN
    RAISE EXCEPTION 'Recheck B grade dried persimmon';
  END IF;
  stamp := greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch FROM ts)*1000)::bigint);
  new_item := old_item || jsonb_build_object('updatedAt',stamp);
  prices_next := jsonb_set(prices,ARRAY[src,'availTo'],to_jsonb(start_at))
    || jsonb_build_object(dest,jsonb_build_object('retailAvailableFrom',start_at,'price',8500,'pickupOnly',true));
  doc_next := jsonb_set(doc,ARRAY['items',src],new_item||jsonb_build_object('soldout',true));
  doc_next := jsonb_set(doc_next,ARRAY['items',dest],new_item)||jsonb_build_object('updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=prices_next WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc_next,updated_at=ts WHERE key='retail_catalog';
  IF (SELECT products FROM retail_private.price_catalog WHERE singleton) IS DISTINCT FROM prices_next
    OR (SELECT value FROM public.app_state WHERE key='retail_catalog') IS DISTINCT FROM doc_next
    OR (prices_next-src-dest) IS DISTINCT FROM (prices-src)
    OR ((doc_next->'items')-src-dest) IS DISTINCT FROM ((doc->'items')-src)
    OR retail_private.line_price(dest,0,'pickup',new_item,ts) IS DISTINCT FROM 8500
    OR retail_private.line_price(dest,0,'delivery',new_item,ts) IS NOT NULL
    OR retail_private.line_price(dest,0,'delivery','{}'::jsonb,ts) IS NOT NULL
    OR retail_private.line_price(src,0,'delivery','{}'::jsonb,ts) IS NOT NULL
    OR retail_private.line_price(src,0,'pickup',old_item,ts) IS NOT NULL THEN
    RAISE EXCEPTION 'Pickup-only, price, expiry or unrelated SKU mismatch';
  END IF;
END $b600$;
