-- 기존 규격 판매 종료, 신규 번호 중복, 주문 시 공용 수량 검사 여부 확인
SELECT clock_timestamp() AT TIME ZONE 'Asia/Seoul' AS local_now, p.price_revision,
  p.products->'strawberry-nonsan-45-1227' AS old_pack,
  a.value->'items'->'strawberry-nonsan-45-1227' AS old_override,
  p.products ? 'strawberry-nonsan-45-limited-1228' OR (a.value->'items') ? 'strawberry-nonsan-45-limited-1228' AS already_added,
  (SELECT jsonb_agg(jsonb_build_object('name',f.proname,'stock',f.prosrc ILIKE '%stock%','lock',f.prosrc ILIKE '%for update%'))
   FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace
   WHERE n.nspname IN ('public','retail_private') AND f.proname LIKE '%order%' AND f.prosrc LIKE '%retail_catalog%' AND f.prosrc LIKE '%stock%') AS checks
FROM retail_private.price_catalog p JOIN public.app_state a ON a.key='retail_catalog' WHERE p.singleton;

-- 단구점 12/28 밤 논산 4×5. 수량은 배달·포장 합산. 재실행해도 수량을 복구하지 않는다.
DO $nonsan20$
DECLARE
  rev constant text := '20261129-retail2';
  pid constant text := 'strawberry-nonsan-45-limited-1228';
  prev constant text := 'strawberry-nonsan-45-1227';
  price constant int := 6900;
  units constant int := 20;
  st constant text := '2026-12-28 21:00';
  en constant text := '2026-12-29 00:00';
  t1 constant timestamptz := st::timestamp AT TIME ZONE 'Asia/Seoul';
  t2 constant timestamptz := en::timestamp AT TIME ZONE 'Asia/Seoul';
  ts timestamptz; stamp bigint; doc jsonb; pr jsonb; ov jsonb; item jsonb;
  m text; t timestamptz; expected int;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  ts := clock_timestamp();
  IF ts<t1-interval '1 hour' OR ts>=t1 THEN RAISE EXCEPTION 'Outside maintenance'; END IF;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object' OR jsonb_typeof(pr) IS DISTINCT FROM 'object'
    OR pr ? pid OR (doc->'items') ? pid OR pr->prev->>'availTo' IS DISTINCT FROM '2026-12-28 20:00'
    OR doc->'items'->prev->>'soldout' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'Duplicate, invalid or prior pack still active'; END IF;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch from ts)*1000)::bigint);
  item := jsonb_build_object('price',price,'retailAvailableFrom',st,'availTo',en);
  ov := jsonb_build_object('price',price,'priceExplicit',true,'priceRevision',rev,
    'stock',units,'soldout',false,'stockRevision',rev,'updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=jsonb_set(pr,ARRAY[pid],item)
    WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=jsonb_set(doc,ARRAY['items',pid],ov)||jsonb_build_object('updatedAt',stamp),
    updated_at=ts WHERE key='retail_catalog';
  SELECT value->'items'->pid INTO STRICT ov FROM public.app_state WHERE key='retail_catalog';
  IF ov->>'soldout' IS DISTINCT FROM 'false' OR ov->'stock' IS DISTINCT FROM to_jsonb(units)
    THEN RAISE EXCEPTION 'Wrong available quantity'; END IF;
  FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
    FOREACH t IN ARRAY ARRAY[t1-interval '1 second',t1,t2-interval '1 second',t2,t2+interval '21 hours'] LOOP
      expected:=CASE WHEN t>=t1 AND t<t2 THEN price ELSE NULL END;
      IF retail_private.line_price(pid,0,m,ov,t) IS DISTINCT FROM expected
        OR retail_private.line_price(prev,0,m,doc->'items'->prev,t) IS NOT NULL THEN
        RAISE EXCEPTION 'Price or expiry mismatch % %',m,t;
      END IF;
    END LOOP;
  END LOOP;
END $nonsan20$;

WITH pack AS (SELECT 'strawberry-nonsan-45-limited-1228'::text AS id,value->'items'->'strawberry-nonsan-45-limited-1228' AS o
  FROM public.app_state WHERE key='retail_catalog')
SELECT mode,o->'stock' AS stock,o->'soldout' AS soldout,
  retail_private.line_price(id,0,mode,o,'2026-12-28 20:59:59+09'::timestamptz) AS before_start,
  retail_private.line_price(id,0,mode,o,'2026-12-28 21:00+09'::timestamptz) AS opening,
  retail_private.line_price(id,0,mode,o,'2026-12-28 23:59:59+09'::timestamptz) AS last_second,
  retail_private.line_price(id,0,mode,o,'2026-12-29 00:00+09'::timestamptz) AS midnight,
  retail_private.line_price(id,0,mode,o,'2026-12-29 21:00+09'::timestamptz) AS tomorrow
FROM pack CROSS JOIN unnest(ARRAY['delivery','pickup']) AS m(mode);
