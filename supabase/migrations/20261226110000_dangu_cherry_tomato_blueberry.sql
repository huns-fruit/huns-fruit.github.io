-- 단구점 12/26 대추방울토마토 1팩 4,500원 추가, 블루베리 14mm 는 12/26 하루만 4,000원 (사장님 요청)
DO $p$
DECLARE
  rev constant text := '20261129-retail2';
  additions constant jsonb := '{"cherry-tomato-1pack-1226":4500}';
  blue constant text := 'blueberry-chile-14-1220'; e constant timestamptz := '2026-12-27 00:00+09';
  pid text; amount int; doc jsonb; prices jsonb; ts timestamptz := clock_timestamp(); stamp bigint; m text;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT prices FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1, floor(extract(epoch FROM ts)*1000)::bigint);
  FOR pid, amount IN SELECT key, value::int FROM jsonb_each_text(additions) LOOP
    IF prices ? pid OR (doc->'items') ? pid THEN RAISE EXCEPTION 'Product already present %', pid; END IF;
    prices := jsonb_set(prices, ARRAY[pid], jsonb_build_object('price',amount));
    doc := jsonb_set(doc, ARRAY['items',pid], jsonb_build_object('soldout',false,'stockRevision',rev,
      'price',amount,'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp));
  END LOOP;
  IF NOT prices ? blue THEN RAISE EXCEPTION 'Missing blueberry'; END IF;
  prices := jsonb_set(prices, ARRAY[blue,'clearance'], '{"from":"2026-12-26 00:00","to":"2026-12-27 00:00","price":4000,"pickupOnly":false}', true);
  doc := doc || jsonb_build_object('updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=prices WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc, updated_at=ts WHERE key='retail_catalog';
  FOR pid, amount IN SELECT key, value::int FROM jsonb_each_text(additions) LOOP
    FOREACH m IN ARRAY ARRAY['pickup','delivery'] LOOP
      IF retail_private.line_price(pid,0,m,doc->'items'->pid,ts) IS DISTINCT FROM amount THEN
        RAISE EXCEPTION 'Order price mismatch for % %', pid, m;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH m IN ARRAY ARRAY['pickup','delivery'] LOOP
    IF retail_private.line_price(blue,0,m,doc->'items'->blue,ts) IS DISTINCT FROM 4000
      OR retail_private.line_price(blue,0,m,doc->'items'->blue,e-interval '1 second') IS DISTINCT FROM 4000
      OR retail_private.line_price(blue,0,m,doc->'items'->blue,e) IS DISTINCT FROM 5000 THEN
      RAISE EXCEPTION 'Blueberry price mismatch %', m;
    END IF;
  END LOOP;
END $p$;
