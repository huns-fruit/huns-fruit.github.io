-- 단구점 12/27 저녁. 20~21시 점검 중 한 번 적용한다. 상품/주문 기록, 검증 함수는 삭제·교체하지 않는다.
DO $night1227$
DECLARE
  rev constant text := '20261129-retail2';
  opened constant text := '2026-12-27 20:00';
  st constant text := '2026-12-27 21:00';
  en constant text := '2026-12-28 00:00';
  t0 constant timestamptz := opened::timestamp at time zone 'Asia/Seoul';
  t1 constant timestamptz := st::timestamp at time zone 'Asia/Seoul';
  t2 constant timestamptz := en::timestamp at time zone 'Asia/Seoul';
  -- prev는 기존 일반가. 없는 건 새 상품이며 deal만 자정에 해제된다.
  plan constant jsonb := '[
    {"id":"strawberry-schi-1-1226","base":25000,"deal":22000,"prev":25000},
    {"id":"strawberry-schi-2-1226","base":22000,"deal":20000,"prev":22000},
    {"id":"strawberry-schi-3-1226","base":19800,"deal":18800,"prev":19800},
    {"id":"strawberry-schi-45-1223","base":15000,"deal":13800,"prev":18800},
    {"id":"strawberry-chungju-yuntaek-seokyeong-1210","base":11800,"deal":7900,"prev":11800},
    {"id":"strawberry-3x5","base":9900,"deal":8500,"prev":9900},
    {"id":"strawberry-event-35-fresh-1227","base":8500},
    {"id":"strawberry-event-34-fresh-1227","base":11800},
    {"id":"tangerine-seogwipo-s","base":16800,"prev":16800},
    {"id":"tangerine-seogwipo-m","base":14800,"prev":15000},
    {"id":"tangerine-seogwipo-b-l-1224","base":9900,"prev":11800},
    {"id":"tangerine-good-2l-1227","base":7900,"deal":6900},
    {"id":"tangerine-gyullo-m-1225","base":16800,"deal":13800,"prev":16800},
    {"id":"redhyang-3kg-11-1209","base":28800,"prev":25000},
    {"id":"pear-chuhwang-1218","base":9900,"prev":9900},
    {"id":"pear-singo-bag-1218","base":9900,"prev":9900},
    {"id":"daebong-10-1214","base":6900,"prev":7900},
    {"id":"blueberry-chile-14-3pack-1227","base":9900,"prev":9900},
    {"id":"shine-normal-4kg-6-1206","base":28000,"prev":29800},
    {"id":"egg-xl-20261125","base":6000,"prev":6000}
  ]';
  retired constant text[] := ARRAY['tangerine-sanhahong-1221','jeju-12brix-5kg-1217','blueberry-chile-14-1220'];
  sold constant text := 'tangerine-seogwipo-b-2l-1224';
  bundle constant text := 'blueberry-chile-14-3pack-1227';
  four_boxes constant text := 'tangerine-seogwipo-b-l-1224';
  ts timestamptz; stamp bigint; doc jsonb; pr jsonb; ov jsonb; item jsonb;
  x record; pid text; m text; t timestamptz; expected int;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  ts := clock_timestamp();
  IF ts<t0 OR ts>=t1 THEN RAISE EXCEPTION 'Not in Dec 27 maintenance window'; END IF;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object' OR jsonb_typeof(pr) IS DISTINCT FROM 'object'
    OR jsonb_array_length(plan)<>20 OR (SELECT count(*) FROM jsonb_array_elements(plan) r WHERE r ? 'deal')<>8
    THEN RAISE EXCEPTION 'Check catalog format and sale count'; END IF;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch from ts)*1000)::bigint);
  FOR x IN SELECT * FROM jsonb_to_recordset(plan) AS p(id text,base int,deal int,prev int) LOOP
    pid := x.id;
    item := pr->pid;
    ov := coalesce(doc->'items'->pid,'{}'::jsonb);
    IF x.prev IS NULL THEN
      IF item IS NOT NULL OR (doc->'items') ? pid THEN RAISE EXCEPTION 'Already present %',pid; END IF;
      item := jsonb_build_object('retailAvailableFrom',opened);
      ov := jsonb_build_object('soldout',false,'stockRevision',rev);
    ELSE
      IF item IS NULL OR item ? 'opts' OR coalesce((ov->>'price')::int,(item->>'price')::int) IS DISTINCT FROM x.prev
        OR (item->'clearance'->>'to')::timestamp > opened::timestamp OR ov->>'pickupOnly'='true' OR ov->>'grade'='C'
        THEN RAISE EXCEPTION 'Recheck price or conditions %',pid; END IF;
      IF pid=bundle THEN item:=item-'availTo'; END IF;
      IF pid='strawberry-3x5' THEN item:=item-'supersede'; END IF;
      -- 재입고가 명시된 규격만 품절을 푼다. 기존 두 딸기 팩 재고 수량은 덮어쓰지 않는다.
      IF pid IN ('egg-xl-20261125','shine-normal-4kg-6-1206','strawberry-schi-45-1223') THEN
        IF coalesce((ov->>'stock')::int,0)=0 THEN ov:=ov-'stock'; END IF;
        ov:=ov||jsonb_build_object('soldout',false,'stockRevision',rev);
      ELSIF pid=four_boxes THEN
        IF (ov->>'stock')::int IS DISTINCT FROM 8 THEN RAISE EXCEPTION 'Recheck remaining L boxes'; END IF;
        ov:=ov||jsonb_build_object('soldout',false,'stock',4,'stockRevision',rev);
      END IF;
    END IF;
    IF x.deal IS NOT NULL THEN
      item:=item||jsonb_build_object('clearance',jsonb_build_object('from',st,'to',en,'price',x.deal,'pickupOnly',false));
    END IF;
    IF x.prev IS NULL OR x.prev<>x.base OR x.deal IS NOT NULL OR pid IN (bundle,four_boxes,'egg-xl-20261125') THEN
      item:=item||jsonb_build_object('price',x.base);
      ov:=ov||jsonb_build_object('price',x.base,'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp);
      pr:=jsonb_set(pr,ARRAY[pid],item);
      doc:=jsonb_set(doc,ARRAY['items',pid],ov);
    END IF;
  END LOOP;
  FOREACH pid IN ARRAY array_append(retired,sold) LOOP
    IF NOT pr ? pid THEN RAISE EXCEPTION 'Missing product %',pid; END IF;
    IF pid<>sold THEN pr:=jsonb_set(pr,ARRAY[pid,'availTo'],to_jsonb(opened)); END IF;
    ov:=coalesce(doc->'items'->pid,'{}'::jsonb)||jsonb_build_object('soldout',true,'stockRevision',rev,'updatedAt',stamp);
    doc:=jsonb_set(doc,ARRAY['items',pid],ov);
  END LOOP;
  UPDATE retail_private.price_catalog SET products=pr WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc||jsonb_build_object('updatedAt',stamp),updated_at=ts WHERE key='retail_catalog';

  -- 같은 트랜잭션에서 저장된 금액을 다시 읽고 경계 시각을 검사한다. 하나라도 다르면 전부 취소한다.
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog';
  IF (doc->'items'->four_boxes->>'stock')::int IS DISTINCT FROM 4 OR doc->'items'->sold->'soldout' IS DISTINCT FROM 'true'::jsonb
    THEN RAISE EXCEPTION 'Check L and 2L stock'; END IF;
  FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
    FOREACH t IN ARRAY ARRAY[t0,t1-interval '1 second',t1,t2-interval '1 second',t2,t2+interval '10 hours'] LOOP
      FOR x IN SELECT * FROM jsonb_to_recordset(plan) AS p(id text,base int,deal int) LOOP
        ov:=doc->'items'->x.id;
        expected:=CASE WHEN t>=t1 AND t<t2 THEN coalesce(x.deal,x.base) ELSE x.base END;
        IF retail_private.line_price(x.id,0,m,ov,t) IS DISTINCT FROM expected THEN
          RAISE EXCEPTION 'Price mismatch % % %',x.id,m,t;
        END IF;
        IF (x.id IN ('egg-xl-20261125','shine-normal-4kg-6-1206','strawberry-schi-45-1223',four_boxes) AND
            (ov->>'soldout' IS DISTINCT FROM 'false' OR coalesce((ov->>'stock')::int,1)<1)) THEN
          RAISE EXCEPTION 'Stock mismatch %',x.id;
        END IF;
      END LOOP;
      FOREACH pid IN ARRAY array_append(retired,'strawberry-schi-4-1227') LOOP
        IF retail_private.line_price(pid,0,m,doc->'items'->pid,t) IS NOT NULL THEN
          RAISE EXCEPTION 'Expired item available %',pid;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END $night1227$;
