-- 단구점 12/25 가격 수정: 깻잎 2,000 · 상추 4,000 · 백오이 4,500 · 봄동 1kg 3,000 · 시나노골드 1봉 9,900.
-- 시금치 1단 2,500원과 가정용 신고배 5kg 9,900원은 그대로라 확인만 한다.
DO $p$
DECLARE
  rev constant text := '20261129-retail2';
  changes constant jsonb := '{"perilla":2000,"sangchu":4000,"cucumber-2-1217":4500}';
  additions constant jsonb := '{"bomdong-1kg-1225":3000,"apple-sinano-gold-1225":9900}';
  pid text; amount int; doc jsonb; prices jsonb; item jsonb; ts timestamptz := clock_timestamp(); stamp bigint; m text;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT prices FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1, floor(extract(epoch FROM ts)*1000)::bigint);
  FOR pid, amount IN SELECT key, value::int FROM jsonb_each_text(changes||additions) LOOP
    IF changes ? pid AND NOT prices ? pid THEN RAISE EXCEPTION 'Missing product %', pid; END IF;
    IF additions ? pid AND (prices ? pid OR (doc->'items') ? pid) THEN RAISE EXCEPTION 'Product already present %', pid; END IF;
    item := coalesce(doc->'items'->pid, jsonb_build_object('soldout',false,'stockRevision',rev))
      || jsonb_build_object('price',amount,'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp);
    prices := jsonb_set(prices, ARRAY[pid], coalesce(prices->pid,'{}'::jsonb) || jsonb_build_object('price',amount));
    doc := jsonb_set(doc, ARRAY['items',pid], item);
  END LOOP;
  doc := doc || jsonb_build_object('updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=prices WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc, updated_at=ts WHERE key='retail_catalog';
  FOR pid, amount IN SELECT key, value::int FROM jsonb_each_text(changes||additions||'{"spinach-1225":2500,"pear-singo-home-5kg-1225":9900}') LOOP
    FOREACH m IN ARRAY ARRAY['pickup','delivery'] LOOP
      IF retail_private.line_price(pid,0,m,doc->'items'->pid,ts) IS DISTINCT FROM amount THEN
        RAISE EXCEPTION 'Order price mismatch for % %', pid, m;
      END IF;
    END LOOP;
  END LOOP;
END $p$;
