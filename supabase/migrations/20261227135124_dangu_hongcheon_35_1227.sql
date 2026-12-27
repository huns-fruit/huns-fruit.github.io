-- 단구점 홍천 딸기 3×5 500g 1팩. 재고 수량은 지정하지 않고, 야간 할인과 별도인 단일가로 등록.
-- 등록 전 상품 키 유무와 같은 규격의 설정 형식 확인.
SELECT p.price_revision, p.products ? 'strawberry-hongcheon-35-1227' as price_exists, a.value->'items' ? 'strawberry-hongcheon-35-1227' as public_exists, p.products->'strawberry-event-35-fresh-1227' AS reference_price, a.value->'items'->'strawberry-event-35-fresh-1227' AS reference_item, to_char(now() at time zone 'Asia/Seoul','YYYY-MM-DD HH24:MI') as seoul FROM retail_private.price_catalog p JOIN public.app_state a ON a.key='retail_catalog' WHERE p.singleton;

DO $hongcheon35$
DECLARE
  rev constant text := '20261129-retail2';
  pid constant text := 'strawberry-hongcheon-35-1227';
  base constant int := 12800;
  ts timestamptz; stamp bigint; doc jsonb; pr jsonb; ov jsonb;
  m text; t timestamptz; midnight timestamptz;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object' OR jsonb_typeof(pr) IS DISTINCT FROM 'object'
    OR pr ? pid OR (doc->'items') ? pid THEN RAISE EXCEPTION 'Duplicate or invalid catalog'; END IF;
  ts := clock_timestamp();
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch from ts)*1000)::bigint);
  ov := jsonb_build_object('price',base,'priceExplicit',true,'priceRevision',rev,
    'soldout',false,'stockRevision',rev,'updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=jsonb_set(pr,ARRAY[pid],jsonb_build_object('price',base))
    WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=jsonb_set(doc,ARRAY['items',pid],ov)||jsonb_build_object('updatedAt',stamp),
    updated_at=ts WHERE key='retail_catalog';
  SELECT value->'items'->pid INTO STRICT ov FROM public.app_state WHERE key='retail_catalog';
  IF ov->>'soldout' IS DISTINCT FROM 'false' OR (ov->>'price')::int IS DISTINCT FROM base THEN
    RAISE EXCEPTION 'Hongcheon pack not active'; END IF;
  midnight := ((ts AT TIME ZONE 'Asia/Seoul')::date + 1)::timestamp AT TIME ZONE 'Asia/Seoul';
  FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
    FOREACH t IN ARRAY ARRAY[ts,midnight-interval '1 second',midnight,midnight+interval '10 hours'] LOOP
      IF retail_private.line_price(pid,0,m,ov,t) IS DISTINCT FROM base THEN
        RAISE EXCEPTION 'Hongcheon price mismatch % %',m,t;
      END IF;
    END LOOP;
  END LOOP;
END $hongcheon35$;

-- 등록 후 두 수령 방식의 현재가와 자정 가격 재확인.
SELECT m AS mode, a.value->'items'->q.id->>'soldout' AS soldout,
  (p.products->q.id->>'price')::int AS base,
  retail_private.line_price(q.id,0,m,a.value->'items'->q.id,now()) AS current_price,
  retail_private.line_price(q.id,0,m,a.value->'items'->q.id,timestamptz '2026-12-28 00:00:00+09') AS after_midnight
FROM retail_private.price_catalog p JOIN public.app_state a ON a.key='retail_catalog'
  CROSS JOIN (VALUES ('strawberry-hongcheon-35-1227')) AS q(id)
  CROSS JOIN unnest(ARRAY['delivery','pickup']) AS modes(m)
WHERE p.singleton;
