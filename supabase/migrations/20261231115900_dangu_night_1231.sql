-- 단구점 12/31 21시~자정 특가 11개, 새 상품 8개(그중 특가 7개), 규격 바뀐 3개 종료, 품절 10개, 이길호 토마토 20,000원.
-- 20시 주문 점검 중 1회 적용. 재실행하면 번호 중복 검사에서 멈춘다. 주문·고객·정산은 건드리지 않는다.
DO $night1231$
DECLARE
  rev constant text := '20261129-retail2';
  st constant text := '2026-12-31 21:00';
  en constant text := '2027-01-01 00:00';
  t1 constant timestamptz := st::timestamp AT TIME ZONE 'Asia/Seoul';
  t2 constant timestamptz := en::timestamp AT TIME ZONE 'Asia/Seoul';
  plan constant jsonb := '[
    {"id":"strawberry-schi-23-1231","base":22800,"deal":20000},
    {"id":"hallabong-3kg-8-1209","base":22800,"deal":17800,"prev":22800},
    {"id":"cheonhyehyang-3kg-10-1209","base":29800,"deal":22000,"prev":29800},
    {"id":"tangerine-high-brix-m-1207","base":22800,"deal":20000,"prev":22800},
    {"id":"tangerine-seogwipo-s","base":16800,"deal":15000,"prev":16800},
    {"id":"tangerine-seogwipo-m-1231","base":13800,"deal":12000},
    {"id":"apple-home-15-1231","base":9900,"deal":8900},
    {"id":"gotgam-b-400g-1231","base":8500,"deal":7900},
    {"id":"gotgam-a-big-8-1231","base":9900,"deal":8900},
    {"id":"gotgam-a-small-20-1231","base":9900,"deal":8900},
    {"id":"bangeonsi-a-big-1231","base":9900,"deal":8500},
    {"id":"hobak-goguma-10kg-1231","base":28800},
    {"id":"tomato-lee-5kg-1204","base":20000,"prev":16800},
    {"id":"strawberry-schi-2-1230","prev":22800,"retire":true},
    {"id":"strawberry-schi-3-1230","prev":20000,"retire":true},
    {"id":"apple-home-15-1228","prev":9900,"retire":true},
    {"id":"strawberry-yuntaek-34-1230","prev":14800,"soldout":true},
    {"id":"strawberry-isak-35-1230","prev":13800,"soldout":true},
    {"id":"strawberry-kings-1230","prev":12800,"soldout":true},
    {"id":"strawberry-yuntaek-35-1230","prev":12800,"soldout":true},
    {"id":"lettuce-case-1204","prev":45000,"soldout":true},
    {"id":"sangchu-2kg-1202","prev":48000,"soldout":true},
    {"id":"cheongyang-1kg-1204","prev":12000,"soldout":true},
    {"id":"green-bell-pepper-1kg-1204","prev":12000,"soldout":true},
    {"id":"paprika-red-case-1204","prev":45000,"soldout":true},
    {"id":"paprika-yellow-case-1204","prev":42000,"soldout":true}
  ]';
  ts timestamptz; stamp bigint; doc jsonb; pr jsonb; doc0 jsonb; pr0 jsonb; item jsonb; ov jsonb;
  x record; mode text; t timestamptz; expected int; n int;
BEGIN
  PERFORM set_config('lock_timeout','4s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  doc0:=doc; pr0:=pr; ts:=clock_timestamp();
  IF ts<t1-interval '1 hour' OR ts>=t1 THEN RAISE EXCEPTION 'Outside maintenance'; END IF;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object' OR jsonb_typeof(pr) IS DISTINCT FROM 'object'
    OR (SELECT count(DISTINCT r->>'id') FROM jsonb_array_elements(plan) r)<>26 THEN RAISE EXCEPTION 'Invalid plan'; END IF;
  stamp:=greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch FROM ts)*1000)::bigint);
  FOR x IN SELECT * FROM jsonb_to_recordset(plan) AS z(id text,prev int,base int,deal int,retire boolean,soldout boolean) LOOP
    item:=pr->x.id;
    ov:=coalesce(doc->'items'->x.id,'{}'::jsonb);
    IF x.prev IS NULL THEN
      IF item IS NOT NULL OR (doc->'items') ? x.id THEN RAISE EXCEPTION 'ID collision %',x.id; END IF;
      item:=jsonb_build_object('retailAvailableFrom',st);
      ov:=jsonb_build_object('soldout',false,'stockRevision',rev);
    ELSIF item IS NULL OR item ? 'opts' OR item ? 'availTo' OR ov->>'pickupOnly'='true'
      OR retail_private.line_price(x.id,0,'delivery',ov,t1) IS DISTINCT FROM x.prev THEN
      RAISE EXCEPTION 'Recheck catalog %',x.id;
    END IF;
    IF x.retire THEN
      item:=item||jsonb_build_object('availTo',st);
      ov:=ov||jsonb_build_object('soldout',true,'stockRevision',rev);
    ELSIF x.soldout THEN
      ov:=ov||jsonb_build_object('soldout',true,'stockRevision',rev);
    ELSE
      IF x.base IS NULL OR x.deal<=0 OR x.deal>=x.base THEN RAISE EXCEPTION 'Invalid price %',x.id; END IF;
      item:=item||jsonb_build_object('price',x.base);
      IF x.deal IS NOT NULL THEN
        item:=item||jsonb_build_object('clearance',jsonb_build_object('from',st,'to',en,'price',x.deal,'pickupOnly',false));
      END IF;
      IF x.base IS DISTINCT FROM x.prev THEN
        ov:=ov||jsonb_build_object('price',x.base,'priceExplicit',true,'priceRevision',rev);
      END IF;
    END IF;
    pr:=jsonb_set(pr,ARRAY[x.id],item);
    IF x.retire OR x.soldout OR x.base IS DISTINCT FROM x.prev THEN
      doc:=jsonb_set(doc,ARRAY['items',x.id],ov||jsonb_build_object('updatedAt',stamp));
    END IF;
  END LOOP;
  UPDATE retail_private.price_catalog SET products=pr WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc||jsonb_build_object('updatedAt',stamp),updated_at=ts WHERE key='retail_catalog';

  -- 실제 서버 함수로 21시·자정 직전·자정·다음날을 확인한다. 하나라도 다르면 전체를 취소한다.
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog';
  FOREACH mode IN ARRAY ARRAY['delivery','pickup'] LOOP
    FOREACH t IN ARRAY ARRAY[t1,t2-interval '1 second',t2,t2+interval '10 hours'] LOOP
      FOR x IN SELECT * FROM jsonb_to_recordset(plan) AS z(id text,prev int,base int,deal int,retire boolean,soldout boolean) LOOP
        ov:=doc->'items'->x.id;
        IF x.soldout OR x.retire THEN
          IF ov->>'soldout' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Not soldout %',x.id; END IF;
          IF x.soldout THEN CONTINUE; END IF;
        END IF;
        expected:=CASE WHEN t<t2 THEN coalesce(x.deal,x.base) ELSE x.base END;
        IF retail_private.line_price(x.id,0,mode,ov,t) IS DISTINCT FROM expected
          OR (x.prev IS NULL AND retail_private.line_price(x.id,0,mode,ov,t1-interval '1 second') IS NOT NULL)
          THEN RAISE EXCEPTION 'Price mismatch % % %',x.id,mode,t; END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  -- 표에 없는 상품은 한 글자도 바뀌지 않아야 한다.
  SELECT count(*) INTO n FROM jsonb_object_keys(pr||pr0) k WHERE pr->k IS DISTINCT FROM pr0->k AND NOT plan @> jsonb_build_array(jsonb_build_object('id',k));
  IF n<>0 THEN RAISE EXCEPTION 'Other products changed'; END IF;
  SELECT count(*) INTO n FROM jsonb_object_keys((doc->'items')||(doc0->'items')) k WHERE doc->'items'->k IS DISTINCT FROM doc0->'items'->k AND NOT plan @> jsonb_build_array(jsonb_build_object('id',k));
  IF n<>0 THEN RAISE EXCEPTION 'Other overrides changed'; END IF;
END $night1231$;
