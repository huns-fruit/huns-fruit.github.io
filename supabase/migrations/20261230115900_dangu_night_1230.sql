-- 단구점 12/30 21시~자정. 새 상품 8개, 기존 7개, 단종 6개(혼합 규격 포함).
-- 20시 주문 점검 중 1회 적용. 정산·고객·주문·회원가 설정은 건드리지 않는다.
DO $night1230$
DECLARE
  rev constant text := '20261129-retail2';
  st constant text := '2026-12-30 21:00';
  en constant text := '2026-12-31 00:00';
  t1 constant timestamptz := st::timestamp AT TIME ZONE 'Asia/Seoul';
  t2 constant timestamptz := en::timestamp AT TIME ZONE 'Asia/Seoul';
  plan constant jsonb := '[
    {"id":"strawberry-schi-2-1230","base":22800,"deal":21000},
    {"id":"strawberry-schi-3-1230","base":20000,"deal":19000},
    {"id":"strawberry-schi-45-1223","base":12800,"deal":9900,"prev":15000},
    {"id":"strawberry-event-34-fresh-1227","base":12800,"deal":9900,"prev":9900},
    {"id":"strawberry-event-35-fresh-1227","base":9900,"deal":8500,"prev":7900},
    {"id":"strawberry-yuntaek-35-1230","base":12800,"deal":11800},
    {"id":"strawberry-yuntaek-34-1230","base":14800,"deal":12800},
    {"id":"strawberry-trendy-1230","base":9900,"deal":9000},
    {"id":"strawberry-kings-1230","base":12800,"deal":11800},
    {"id":"strawberry-isak-35-1230","base":13800,"deal":12800},
    {"id":"hallabong-3kg-8-1209","base":22800,"deal":18800,"prev":19800},
    {"id":"cheonhyehyang-3kg-10-1209","base":29800,"deal":20000,"prev":29800},
    {"id":"tangerine-changyong-l-1230","base":13800,"deal":11800},
    {"id":"shine-red-1221","base":18800,"deal":17800,"prev":16800},
    {"id":"cafe-grapefruit-case-1211","base":45000,"deal":39800,"prev":45000},
    {"id":"strawberry-schi-23-1228","prev":19800,"retire":true},
    {"id":"strawberry-shushu-34-1217","prev":14800,"retire":true},
    {"id":"strawberry-hongcheon-35-1227","prev":12800,"retire":true},
    {"id":"tangerine-seogwipo-b-l-1224","prev":9900,"retire":true},
    {"id":"tangerine-event-b-l-1221","prev":9900,"retire":true},
    {"id":"lemon-115","prev":50000,"retire":true}
  ]';
  ts timestamptz; stamp bigint; doc jsonb; pr jsonb; item jsonb; ov jsonb;
  x record; pid text; mode text; t timestamptz; expected int;
BEGIN
  PERFORM set_config('lock_timeout','4s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  ts:=clock_timestamp();
  IF ts<t1-interval '1 hour' OR ts>=t1 THEN RAISE EXCEPTION 'Outside maintenance'; END IF;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object' OR jsonb_typeof(pr) IS DISTINCT FROM 'object'
    OR jsonb_array_length(plan)<>21 OR (SELECT count(DISTINCT r->>'id') FROM jsonb_array_elements(plan) r)<>21
    OR (SELECT count(*) FROM jsonb_array_elements(plan) r WHERE r ? 'deal')<>15
    OR (SELECT count(*) FROM jsonb_array_elements(plan) r WHERE r ? 'retire')<>6
    THEN RAISE EXCEPTION 'Invalid plan'; END IF;
  stamp:=greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch FROM ts)*1000)::bigint);
  FOR x IN SELECT * FROM jsonb_to_recordset(plan) AS z(id text,prev int,base int,deal int,retire boolean) LOOP
    pid:=x.id;
    item:=pr->pid;
    ov:=coalesce(doc->'items'->pid,'{}'::jsonb);
    IF x.prev IS NULL THEN
      IF item IS NOT NULL OR (doc->'items') ? pid THEN RAISE EXCEPTION 'ID collision %',pid; END IF;
      item:=jsonb_build_object('retailAvailableFrom',st);
      ov:=jsonb_build_object('soldout',false,'stockRevision',rev);
    ELSIF item IS NULL OR item ? 'opts' OR item ? 'availTo' OR ov->>'pickupOnly'='true'
      OR (item->'clearance'->>'to')::timestamp > st::timestamp
      OR retail_private.line_price(pid,0,'delivery',ov,t1) IS DISTINCT FROM x.prev
      OR retail_private.line_price(pid,0,'pickup',ov,t1) IS DISTINCT FROM x.prev THEN
      RAISE EXCEPTION 'Recheck catalog %',pid;
    END IF;
    IF x.retire THEN
      item:=item||jsonb_build_object('availTo',st);
      ov:=ov||jsonb_build_object('soldout',true,'stockRevision',rev);
    ELSE
      IF x.deal IS NULL OR x.base IS NULL OR x.deal<=0 OR x.deal>=x.base THEN RAISE EXCEPTION 'Invalid price %',pid; END IF;
      item:=item||jsonb_build_object('price',x.base,'clearance',
        jsonb_build_object('from',st,'to',en,'price',x.deal,'pickupOnly',false));
      IF pid='shine-red-1221' THEN ov:=ov||jsonb_build_object('soldout',false,'stockRevision',rev); END IF;
      IF x.base IS DISTINCT FROM x.prev THEN
        ov:=ov||jsonb_build_object('price',x.base,'priceExplicit',true,'priceRevision',rev);
      END IF;
    END IF;
    pr:=jsonb_set(pr,ARRAY[pid],item);
    IF x.retire OR x.base IS DISTINCT FROM x.prev THEN
      doc:=jsonb_set(doc,ARRAY['items',pid],ov||jsonb_build_object('updatedAt',stamp));
    END IF;
  END LOOP;
  UPDATE retail_private.price_catalog SET products=pr WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc||jsonb_build_object('updatedAt',stamp),updated_at=ts WHERE key='retail_catalog';

  -- 판매 창 경계·자정·다음날·다음날 밤 모두 실제 서버 함수로 검증. 하나라도 다르면 업데이트 전체를 취소.
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog';
  FOREACH mode IN ARRAY ARRAY['delivery','pickup'] LOOP
    FOREACH t IN ARRAY ARRAY[t1,t2-interval '1 second',t2,t2+interval '10 hours',t2+interval '21 hours'] LOOP
      FOR x IN SELECT * FROM jsonb_to_recordset(plan) AS z(id text,prev int,base int,deal int,retire boolean) LOOP
        ov:=doc->'items'->x.id;
        expected:=CASE WHEN t<t2 THEN x.deal ELSE x.base END;
        IF retail_private.line_price(x.id,0,mode,ov,t) IS DISTINCT FROM expected
          OR (x.retire AND ov->>'soldout' IS DISTINCT FROM 'true')
          OR (x.id='shine-red-1221' AND ov->>'soldout' IS DISTINCT FROM 'false')
          OR (x.prev IS NULL AND retail_private.line_price(x.id,0,mode,ov,t1-interval '1 second') IS NOT NULL)
          THEN RAISE EXCEPTION 'Price mismatch % % %',x.id,mode,t; END IF;
      END LOOP;
      pid:='shine-normal-2kg-3-1206';
      IF retail_private.line_price(pid,0,mode,doc->'items'->pid,t) IS DISTINCT FROM
        (CASE WHEN t<t2 THEN 7900 ELSE 12800 END) THEN RAISE EXCEPTION 'Existing shine deal changed'; END IF;
    END LOOP;
  END LOOP;
END $night1230$;
