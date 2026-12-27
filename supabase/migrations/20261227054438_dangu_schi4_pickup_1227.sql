-- 단구점 12/27 스치딸기 4번 1kg. 포장만 허용하고 오후 8시에 판매를 종료한다.
DO $schi4$
DECLARE
  pid constant text := 'strawberry-schi-4-1227';
  rev constant text := '20261129-retail2';
  st constant text := '2026-12-27 14:45';
  en constant text := '2026-12-27 20:00';
  sale_start constant timestamptz := st::timestamp at time zone 'Asia/Seoul';
  sale_end constant timestamptz := en::timestamp at time zone 'Asia/Seoul';
  ts timestamptz := clock_timestamp();
  doc jsonb; pr jsonb; ov jsonb; detail jsonb; stamp bigint;
  m text; check_time timestamptz; expected int;
BEGIN
  IF ts < sale_start OR ts >= sale_end THEN RAISE EXCEPTION 'Sale closed'; END IF;
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  IF jsonb_typeof(pr) IS DISTINCT FROM 'object' OR jsonb_typeof(doc->'items') IS DISTINCT FROM 'object'
    OR pr ? pid OR (doc->'items') ? pid THEN RAISE EXCEPTION 'Check catalog and existing item'; END IF;

  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1, floor(extract(epoch FROM ts)*1000)::bigint);
  detail := jsonb_build_object('price',15000,'retailAvailableFrom',st,'availTo',en,
    'clearance',jsonb_build_object('from',st,'to',en,'price',15000,'pickupOnly',true));
  ov := jsonb_build_object('price',15000,'priceExplicit',true,'priceRevision',rev,
    'soldout',false,'stockRevision',rev,'updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=jsonb_set(pr,ARRAY[pid],detail)
    WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=jsonb_set(doc,ARRAY['items',pid],ov) || jsonb_build_object('updatedAt',stamp),
    updated_at=ts WHERE key='retail_catalog';

  -- 고정 단가뿐 아니라 기존 주문 검증 함수가 받는 실제 시각과 수령 방식도 확인한다.
  FOREACH m IN ARRAY ARRAY['pickup','delivery'] LOOP
    FOREACH check_time IN ARRAY ARRAY[sale_start-interval '1 second',sale_start,ts,sale_end-interval '1 second',sale_end,sale_end+interval '1 day'] LOOP
      expected := CASE WHEN m='pickup' AND check_time>=sale_start AND check_time<sale_end THEN 15000 END;
      IF retail_private.line_price(pid,0,m,ov,check_time) IS DISTINCT FROM expected THEN
        RAISE EXCEPTION 'Price guard failed for % at %',m,check_time;
      END IF;
    END LOOP;
  END LOOP;
END $schi4$;
