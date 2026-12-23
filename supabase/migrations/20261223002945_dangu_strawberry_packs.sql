-- 단구점 소매 딸기 두 규격만 신규 등록. 재실행으로 판매분이 복구되지 않게 한다.
-- 사전 검증은 동일 블록을 BEGIN; 과 ROLLBACK; 사이에 넣는다.
DO $berries$
DECLARE
  rev constant text := '20261129-retail2';
  added constant jsonb := '[
    {"id":"strawberry-trendyfarmer-1223","price":14800,"qty":30},
    {"id":"strawberry-chiaksan-34-1223","price":13800,"qty":15}
  ]';
  doc jsonb;
  prices jsonb;
  product record;
  item jsonb;
  ts timestamptz;
  stamp bigint;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT prices FROM retail_private.price_catalog
    WHERE singleton AND price_revision=rev FOR UPDATE;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object'
     OR jsonb_typeof(prices) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Unexpected catalog structure';
  END IF;
  ts := clock_timestamp();
  stamp := greatest((doc->>'updatedAt')::bigint+1, floor(extract(epoch FROM ts)*1000)::bigint);
  FOR product IN SELECT * FROM jsonb_to_recordset(added) AS a(id text,price int,qty int) LOOP
    IF prices ? product.id OR (doc->'items') ? product.id THEN
      RAISE EXCEPTION 'Existing product % - do not reset stock', product.id;
    END IF;
    prices := jsonb_set(prices,ARRAY[product.id],jsonb_build_object('price',product.price));
    item := jsonb_build_object('price',product.price,'priceExplicit',true,'priceRevision',rev,
      'stock',product.qty,'stockRevision',rev,'soldout',false,'updatedAt',stamp);
    doc := jsonb_set(doc,ARRAY['items',product.id],item);
  END LOOP;
  UPDATE retail_private.price_catalog SET products=prices WHERE singleton;
  UPDATE public.app_state SET value=doc||jsonb_build_object('updatedAt',stamp),updated_at=ts
    WHERE key='retail_catalog';
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog';
  FOR product IN SELECT * FROM jsonb_to_recordset(added) AS a(id text,price int,qty int) LOOP
    item := doc->'items'->product.id;
    IF (item->>'stock')::int IS DISTINCT FROM product.qty
       OR (item->>'soldout')::boolean IS DISTINCT FROM false
       OR (item->>'price')::int IS DISTINCT FROM product.price
       OR retail_private.line_price(product.id,0,'delivery',item,ts) IS DISTINCT FROM product.price
       OR retail_private.line_price(product.id,0,'pickup',item,ts) IS DISTINCT FROM product.price THEN
      RAISE EXCEPTION 'Stock or checkout mismatch for %', product.id;
    END IF;
  END LOOP;
END $berries$;
