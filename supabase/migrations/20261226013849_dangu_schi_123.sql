-- 단구점 12/26 스치딸기 1kg 1번 28,000원, 2번 27,000원, 3번 24,000원 추가 (사장님 요청)
DO $p$
DECLARE
  rev constant text := '20261129-retail2';
  additions constant jsonb := '{"strawberry-schi-1-1226":28000,"strawberry-schi-2-1226":27000,"strawberry-schi-3-1226":24000}';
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
END $p$;
