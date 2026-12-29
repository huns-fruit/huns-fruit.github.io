-- 단구점 12/29 저녁, 변경 대상 26개 규격의 기존 표시 설정과 주문 가격 대조용.
SELECT e.key AS pid, e.value AS pr, a.value->'items'->e.key AS ov,
 retail_private.line_price(e.key,0,'delivery',a.value->'items'->e.key,'2026-12-29 19:32+09') AS d,
 retail_private.line_price(e.key,0,'pickup',a.value->'items'->e.key,'2026-12-29 19:32+09') AS p,
 p.price_revision AS rev, clock_timestamp() AT TIME ZONE 'Asia/Seoul' AS kst
FROM retail_private.price_catalog p JOIN public.app_state a ON a.key='retail_catalog'
CROSS JOIN LATERAL jsonb_each(p.products) e
WHERE p.singleton AND e.key IN (
  'strawberry-schi-1-1226',
  'strawberry-schi-23-1228',
  'strawberry-schi-45-1223',
  'strawberry-shushu-34-1217',
  'strawberry-hongcheon-35-1227',
  'strawberry-event-34-fresh-1227',
  'strawberry-event-35-fresh-1227',
  'tangerine-ozbe-s-1228',
  'tangerine-ozbe-m-1228',
  'tangerine-haetbit-s-5kg-1215',
  'tangerine-high-brix-m-1207',
  'tangerine-seogwipo-s',
  'tangerine-gyullo-m-1225',
  'tangerine-good-2l-1227',
  'daebong-10-1214',
  'yanggu-apple-2kg-1216',
  'apple-home-15-1228',
  'pear-chuhwang-1218',
  'pear-singo-bag-1218',
  'apple-20-deal-1228',
  'shine-normal-2kg-3-1206',
  'greenkiwi',
  'pineapple',
  'perilla',
  'chungju-honey-3kg-1229',
  'chungju-honey-sweet-potato-upper-10kg-1211')
ORDER BY e.key;

-- 12/29 단구점. 20시 점검 중에만 적용. 상품 번호를 보존하고 3개 규격만 판매 종료.
-- 행사 딸기 3×4는 서버 11,800원에서 정상가 9,900원으로 정정 후 21시~자정 9,000원.
DO $night1229$
DECLARE
  rev constant text := '20261129-retail2';
  opened constant text := '2026-12-29 20:00';
  st constant text := '2026-12-29 21:00';
  en constant text := '2026-12-30 00:00';
  t0 constant timestamptz := opened::timestamp AT TIME ZONE 'Asia/Seoul';
  t1 constant timestamptz := st::timestamp AT TIME ZONE 'Asia/Seoul';
  t2 constant timestamptz := en::timestamp AT TIME ZONE 'Asia/Seoul';
  plan constant jsonb := '[
    {"id":"strawberry-schi-1-1226","prev":19800,"retire":true},
    {"id":"strawberry-schi-23-1228","prev":19800,"base":19800,"deal":17000},
    {"id":"strawberry-schi-45-1223","prev":15000,"base":15000,"deal":12800},
    {"id":"strawberry-shushu-34-1217","prev":14800,"base":14800,"deal":13800},
    {"id":"strawberry-hongcheon-35-1227","prev":12800,"base":12800,"deal":9900},
    {"id":"strawberry-event-34-fresh-1227","prev":11800,"base":9900,"deal":9000},
    {"id":"strawberry-event-35-fresh-1227","prev":7900,"base":7900,"deal":6900},
    {"id":"tangerine-ozbe-s-1228","prev":35000,"base":35000,"deal":29800},
    {"id":"tangerine-ozbe-m-1228","prev":29800,"base":29800,"deal":28000},
    {"id":"tangerine-haetbit-s-5kg-1215","prev":25000,"base":25000,"deal":23000},
    {"id":"tangerine-high-brix-m-1207","prev":22800,"base":22800,"deal":19800},
    {"id":"tangerine-seogwipo-s","prev":16800,"base":16800,"deal":14800},
    {"id":"tangerine-gyullo-m-1225","prev":16800,"base":16800,"deal":13800},
    {"id":"tangerine-good-2l-1227","prev":7900,"base":7900,"deal":7500},
    {"id":"daebong-10-1214","prev":6900,"retire":true},
    {"id":"yanggu-apple-2kg-1216","prev":15000,"base":15000,"deal":13800},
    {"id":"apple-home-15-1228","prev":9900,"base":9900,"deal":7900},
    {"id":"pear-chuhwang-1218","prev":9900,"retire":true},
    {"id":"pear-singo-bag-1218","prev":9900,"base":9900,"deal":7900},
    {"id":"apple-20-deal-1228","prev":7900,"base":7900,"deal":6900},
    {"id":"shine-normal-2kg-3-1206","prev":12800,"base":12800,"deal":7900},
    {"id":"greenkiwi","prev":6900,"base":6900,"deal":5000},
    {"id":"pineapple","prev":7000,"base":7000,"deal":6000},
    {"id":"perilla","prev":2000,"base":3000},
    {"id":"chungju-honey-3kg-1229","prev":15000,"base":15000,"deal":13800},
    {"id":"chungju-honey-sweet-potato-upper-10kg-1211","prev":38000,"base":38000,"deal":35000}
  ]';
  ts timestamptz; stamp bigint; doc jsonb; pr jsonb; ov jsonb; item jsonb;
  x record; pid text; m text; t timestamptz; expected int;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  ts := clock_timestamp();
  IF ts<t0 OR ts>=t1 THEN RAISE EXCEPTION 'Not in Dec 29 maintenance window'; END IF;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object' OR jsonb_typeof(pr) IS DISTINCT FROM 'object'
    OR jsonb_array_length(plan)<>26 OR (SELECT count(DISTINCT r->>'id') FROM jsonb_array_elements(plan) r)<>26
    OR (SELECT count(*) FROM jsonb_array_elements(plan) r WHERE r ? 'deal')<>22
    OR (SELECT count(*) FROM jsonb_array_elements(plan) r WHERE r ? 'retire')<>3
    THEN RAISE EXCEPTION 'Check catalog format and sale count'; END IF;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch from ts)*1000)::bigint);
  FOR x IN SELECT * FROM jsonb_to_recordset(plan) AS p(id text,prev int,base int,deal int,retire boolean) LOOP
    pid := x.id;
    item := pr->pid;
    ov := coalesce(doc->'items'->pid,'{}'::jsonb);
    IF item IS NULL OR item ? 'opts' OR item ? 'availTo'
      OR (item->'clearance'->>'to')::timestamp > opened::timestamp
      OR retail_private.line_price(pid,0,'delivery',ov,t0) IS DISTINCT FROM x.prev
      OR retail_private.line_price(pid,0,'pickup',ov,t0) IS DISTINCT FROM x.prev
      OR (x.deal IS NOT NULL AND (x.deal<=0 OR x.deal>=x.base))
      THEN RAISE EXCEPTION 'Recheck price or conditions %',pid; END IF;
    IF x.retire THEN
      item := item||jsonb_build_object('availTo',opened);
      ov := ov||jsonb_build_object('soldout',true,'stockRevision',rev,'updatedAt',stamp);
    ELSE
      IF x.deal IS NOT NULL THEN
        item := item||jsonb_build_object('clearance',jsonb_build_object('from',st,'to',en,'price',x.deal,'pickupOnly',false));
      END IF;
      item := item||jsonb_build_object('price',x.base);
      IF x.prev<>x.base THEN
        ov := ov||jsonb_build_object('price',x.base,'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp);
      END IF;
    END IF;
    pr := jsonb_set(pr,ARRAY[pid],item);
    IF x.retire OR x.prev<>x.base THEN doc:=jsonb_set(doc,ARRAY['items',pid],ov); END IF;
  END LOOP;
  UPDATE retail_private.price_catalog SET products=pr WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc||jsonb_build_object('updatedAt',stamp),updated_at=ts WHERE key='retail_catalog';

  -- 시간대별 주문 계산에 하나라도 차이가 있으면 두 가격표 모두 원상 복귀한다.
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog';
  FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
    FOREACH t IN ARRAY ARRAY[t0,t1-interval '1 second',t1,t2-interval '1 second',t2,t2+interval '21 hours'] LOOP
      FOR x IN SELECT * FROM jsonb_to_recordset(plan) AS p(id text,base int,deal int,retire boolean) LOOP
        ov:=doc->'items'->x.id;
        expected:=CASE WHEN t>=t1 AND t<t2 THEN coalesce(x.deal,x.base) ELSE x.base END;
        IF retail_private.line_price(x.id,0,m,ov,t) IS DISTINCT FROM expected
           OR (x.retire AND ov->>'soldout' IS DISTINCT FROM 'true') THEN
          RAISE EXCEPTION 'Price mismatch % % %',x.id,m,t;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END $night1229$;

-- 배달·포장 26개 규격 × 6개 시각을 다시 확인한다. 실제 주문은 만들지 않는다.
WITH plan(id,base,deal) AS (VALUES
  ('strawberry-schi-1-1226',NULL,NULL),
  ('strawberry-schi-23-1228',19800,17000),
  ('strawberry-schi-45-1223',15000,12800),
  ('strawberry-shushu-34-1217',14800,13800),
  ('strawberry-hongcheon-35-1227',12800,9900),
  ('strawberry-event-34-fresh-1227',9900,9000),
  ('strawberry-event-35-fresh-1227',7900,6900),
  ('tangerine-ozbe-s-1228',35000,29800),
  ('tangerine-ozbe-m-1228',29800,28000),
  ('tangerine-haetbit-s-5kg-1215',25000,23000),
  ('tangerine-high-brix-m-1207',22800,19800),
  ('tangerine-seogwipo-s',16800,14800),
  ('tangerine-gyullo-m-1225',16800,13800),
  ('tangerine-good-2l-1227',7900,7500),
  ('daebong-10-1214',NULL,NULL),
  ('yanggu-apple-2kg-1216',15000,13800),
  ('apple-home-15-1228',9900,7900),
  ('pear-chuhwang-1218',NULL,NULL),
  ('pear-singo-bag-1218',9900,7900),
  ('apple-20-deal-1228',7900,6900),
  ('shine-normal-2kg-3-1206',12800,7900),
  ('greenkiwi',6900,5000),
  ('pineapple',7000,6000),
  ('perilla',3000,NULL),
  ('chungju-honey-3kg-1229',15000,13800),
  ('chungju-honey-sweet-potato-upper-10kg-1211',38000,35000)
), checks AS (
  SELECT id,mode,ts,CASE WHEN ts >= '2026-12-29 21:00+09' AND ts < '2026-12-30 00:00+09'
    THEN coalesce(deal,base) ELSE base END AS expected,
    retail_private.line_price(id,0,mode,value->'items'->id,ts) AS actual,
    (value->'items'->id->>'soldout')::boolean AS soldout
  FROM public.app_state CROSS JOIN plan
  CROSS JOIN unnest(ARRAY['delivery','pickup']) AS m(mode)
  CROSS JOIN unnest(ARRAY['2026-12-29 20:00+09','2026-12-29 20:59:59+09','2026-12-29 21:00+09',
    '2026-12-29 23:59:59+09','2026-12-30 00:00+09','2026-12-30 21:00+09']::timestamptz[]) AS t(ts)
  WHERE key='retail_catalog'
)
SELECT clock_timestamp() AT TIME ZONE 'Asia/Seoul' AS local_now,count(*) AS n,
  count(*) FILTER (WHERE expected IS DISTINCT FROM actual) AS mismatches,
  count(DISTINCT id) FILTER (WHERE expected IS NULL AND soldout) AS retired,
  array_agg(DISTINCT id) FILTER (WHERE expected IS NOT NULL AND soldout) AS check_stock,
  jsonb_object_agg(id,actual) FILTER (WHERE ts='2026-12-29 21:00+09' AND mode='delivery' AND expected IS NOT NULL) AS tonight,
  jsonb_object_agg(id,actual) FILTER (WHERE ts='2026-12-30 00:00+09' AND mode='pickup' AND expected IS NOT NULL) AS midnight
FROM checks;
