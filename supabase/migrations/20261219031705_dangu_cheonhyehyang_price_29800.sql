-- 국내산 천혜향 3kg 가격만 29,800원으로 변경. 품절과 재고는 유지한다.
DO $citrus$
DECLARE
  pid constant text := 'cheonhyehyang-3kg-10-1209';
  doc jsonb;
  item jsonb;
  rates jsonb;
  stamp bigint;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT rates FROM retail_private.price_catalog
    WHERE singleton AND price_revision='20261129-retail2' FOR UPDATE;
  item := doc->'items'->pid;
  IF item IS DISTINCT FROM '{"soldout":true}'::jsonb OR rates->pid IS DISTINCT FROM '{"price":22000}'::jsonb THEN
    RAISE EXCEPTION 'Check cheonhyehyang listing before price update';
  END IF;
  stamp := greatest((doc->>'updatedAt')::bigint+1, floor(extract(epoch from clock_timestamp())*1000)::bigint);
  item := item || jsonb_build_object('price',29800,'priceExplicit',true,'priceRevision','20261129-retail2','updatedAt',stamp);
  UPDATE public.app_state
    SET value=jsonb_set(doc,ARRAY['items',pid],item,false) || jsonb_build_object('updatedAt',stamp),
        updated_at=clock_timestamp()
    WHERE key='retail_catalog';
  UPDATE retail_private.price_catalog
    SET products=jsonb_set(rates,ARRAY[pid,'price'],'29800'::jsonb,false)
    WHERE singleton AND price_revision='20261129-retail2';
END;
$citrus$;
