-- 단구점 일반 스치 딸기 3~4번 1kg 판매가만 변경. 재고와 판매 상태는 그대로 둔다.
DO $schi$
DECLARE
  pid constant text := 'strawberry-schi-34-1kg-1208';
  doc jsonb;
  item jsonb;
  rates jsonb;
  stamp bigint;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT rates FROM retail_private.price_catalog
    WHERE singleton AND price_revision='20261129-retail2' FOR UPDATE;
  item := doc->'items'->pid;
  IF item->>'price' IS DISTINCT FROM '9900' OR rates->pid IS DISTINCT FROM '{"price":9900}'::jsonb
     OR item->>'priceRevision' IS DISTINCT FROM '20261129-retail2'
     OR coalesce((item->>'pickup')::int,0) > 0 THEN
    RAISE EXCEPTION 'Check schi 3-4 price before changing it';
  END IF;
  stamp := greatest((doc->>'updatedAt')::bigint+1, (item->>'updatedAt')::bigint+1,
                    floor(extract(epoch from clock_timestamp())*1000)::bigint);
  item := item || jsonb_build_object('price',12800,'priceExplicit',true,'updatedAt',stamp);
  UPDATE public.app_state
    SET value=jsonb_set(doc,ARRAY['items',pid],item,false) || jsonb_build_object('updatedAt',stamp),
        updated_at=clock_timestamp()
    WHERE key='retail_catalog';
  UPDATE retail_private.price_catalog
    SET products=jsonb_set(rates,ARRAY[pid,'price'],'12800'::jsonb,false)
    WHERE singleton AND price_revision='20261129-retail2';
END;
$schi$;
