-- 단구점 대란 30구 한 판 판매 재개. 계란의 배달 최소금액 제외 규칙과 기존 재고 설정은 유지한다.
DO $large_egg$
DECLARE
  pid constant text := 'egg-large-20261125';
  doc jsonb;
  item jsonb;
  t timestamptz;
  stamp bigint;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key = 'retail_catalog' FOR UPDATE;
  item := doc->'items'->pid;
  IF item->'soldout' IS DISTINCT FROM 'true'::jsonb
     OR item->'price' IS DISTINCT FROM '5000'::jsonb
     OR item->>'priceRevision' IS DISTINCT FROM '20261129-retail2'
     OR item ? 'stock' THEN
    RAISE EXCEPTION 'Recheck large egg sale status, price or inventory';
  END IF;

  t := clock_timestamp();
  stamp := greatest((doc->>'updatedAt')::bigint + 1, (item->>'updatedAt')::bigint + 1,
                    floor(extract(epoch FROM t) * 1000)::bigint);
  item := (item - 'soldout') || jsonb_build_object('stockRevision','20261129-retail2','updatedAt',stamp);
  IF retail_private.line_price(pid,0,'pickup',item,t) IS DISTINCT FROM 5000
     OR retail_private.line_price(pid,0,'delivery',item,t) IS DISTINCT FROM 5000 THEN
    RAISE EXCEPTION 'Recheck large egg checkout price';
  END IF;

  UPDATE public.app_state
  SET value = jsonb_set(doc, ARRAY['items',pid], item, false) || jsonb_build_object('updatedAt',stamp),
      updated_at = t
  WHERE key = 'retail_catalog';
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing retail catalog'; END IF;
END $large_egg$;
