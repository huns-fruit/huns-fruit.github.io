-- 수동 검수용 쿼리 원문. 아래 블록은 배포 이력 보관용으로 자동 실행하지 않는다.
-- 배포 전 가격·예약·시간 조건 및 가격 함수 / 배포 전후 카탈로그 / 배포 후 가격 검산
/*
SELECT e.key AS pid, e.value AS pr, a.value->'items'->e.key AS ov, retail_private.line_price(e.key,0,'delivery',a.value->'items'->e.key,'2026-12-30 21:00+09') AS d, retail_private.line_price(e.key,0,'pickup',a.value->'items'->e.key,'2026-12-30 21:00+09') AS p, p.price_revision AS rev, clock_timestamp() AT TIME ZONE 'Asia/Seoul' AS kst
FROM retail_private.price_catalog p JOIN public.app_state a ON a.key='retail_catalog'
CROSS JOIN LATERAL jsonb_each(p.products) e
WHERE p.singleton AND (e.key IN ('strawberry-schi-23-1228','strawberry-schi-45-1223','strawberry-shushu-34-1217','strawberry-hongcheon-35-1227','strawberry-event-34-fresh-1227','strawberry-event-35-fresh-1227','tangerine-seogwipo-b-l-1224','tangerine-event-b-l-1221','shine-red-1221','shine-normal-2kg-3-1206') OR e.key ~ '(hallabong|hanrabong|cheon|grapefruit|lemon|1230)') ORDER BY e.key;

SELECT p.proname, regexp_split_to_array(p.prosrc,E'\n') AS deflines FROM pg_proc p join pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='retail_private' AND p.proname IN ('line_price','line_price_regular');

SELECT p.proname, regexp_split_to_array(p.prosrc,E'\n') AS deflines FROM pg_proc p join pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='retail_private' AND p.proname='available';

SELECT e.key AS pid,e.value->'price' AS price,e.value->'priceRevision' AS "priceRevision",
  e.value->'priceExplicit' AS "priceExplicit",e.value->'stockRevision' AS "stockRevision",
  e.value->'soldout' AS soldout,e.value->'stock' AS stock, e.value->'pickupOnly' AS "pickupOnly"
FROM public.app_state CROSS JOIN LATERAL jsonb_each(app_state.value->'items') e
WHERE app_state.key='retail_catalog' AND e.key IN ('strawberry-schi-2-1230','strawberry-schi-3-1230','strawberry-schi-45-1223','strawberry-event-34-fresh-1227','strawberry-event-35-fresh-1227','strawberry-yuntaek-35-1230','strawberry-yuntaek-34-1230','strawberry-trendy-1230','strawberry-kings-1230','strawberry-isak-35-1230','hallabong-3kg-8-1209','cheonhyehyang-3kg-10-1209','tangerine-changyong-l-1230','shine-red-1221','cafe-grapefruit-case-1211','strawberry-schi-23-1228','strawberry-shushu-34-1217','strawberry-hongcheon-35-1227','tangerine-seogwipo-b-l-1224','tangerine-event-b-l-1221','lemon-115','shine-normal-2kg-3-1206') ORDER BY e.key;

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
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog';
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev;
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
      IF x.base IS DISTINCT FROM x.prev THEN
        ov:=ov||jsonb_build_object('price',x.base,'priceExplicit',true,'priceRevision',rev);
      END IF;
    END IF;
    pr:=jsonb_set(pr,ARRAY[pid],item);
    IF x.retire OR x.base IS DISTINCT FROM x.prev THEN
      doc:=jsonb_set(doc,ARRAY['items',pid],ov||jsonb_build_object('updatedAt',stamp));
    END IF;
  END LOOP;
END $night1230$;

WITH plan(id,base,deal) AS (VALUES
  ('strawberry-schi-2-1230',22800,21000),
  ('strawberry-schi-3-1230',20000,19000),
  ('strawberry-schi-45-1223',12800,9900),
  ('strawberry-event-34-fresh-1227',12800,9900),
  ('strawberry-event-35-fresh-1227',9900,8500),
  ('strawberry-yuntaek-35-1230',12800,11800),
  ('strawberry-yuntaek-34-1230',14800,12800),
  ('strawberry-trendy-1230',9900,9000),
  ('strawberry-kings-1230',12800,11800),
  ('strawberry-isak-35-1230',13800,12800),
  ('hallabong-3kg-8-1209',22800,18800),
  ('cheonhyehyang-3kg-10-1209',29800,20000),
  ('tangerine-changyong-l-1230',13800,11800),
  ('shine-red-1221',18800,17800),
  ('cafe-grapefruit-case-1211',45000,39800),
  ('strawberry-schi-23-1228',NULL,NULL),
  ('strawberry-shushu-34-1217',NULL,NULL),
  ('strawberry-hongcheon-35-1227',NULL,NULL),
  ('tangerine-seogwipo-b-l-1224',NULL,NULL),
  ('tangerine-event-b-l-1221',NULL,NULL),
  ('lemon-115',NULL,NULL),
  ('shine-normal-2kg-3-1206',12800,7900)
), checks AS (
  SELECT id,base,mode,ts,
    retail_private.line_price(id,0,mode,value->'items'->id,ts) AS actual,
    CASE WHEN ts < '2026-12-31 00:00+09'::timestamptz THEN deal ELSE base END AS expected,
    coalesce((value->'items'->id->>'soldout')::boolean,false) AS soldout
  FROM public.app_state CROSS JOIN plan CROSS JOIN unnest(ARRAY['pickup','delivery']) AS m(mode)
  CROSS JOIN unnest(ARRAY['2026-12-30 21:00+09'::timestamptz, '2026-12-30 23:59:59+09',
    '2026-12-31 00:00+09','2026-12-31 10:00+09','2026-12-31 21:00+09']) AS times(ts)
  WHERE key='retail_catalog'
)
SELECT count(*) AS total, count(*) FILTER (WHERE actual IS DISTINCT FROM expected) AS mismatches,
  array_agg(DISTINCT id) FILTER (WHERE soldout AND base IS NOT NULL) AS soldout,
  clock_timestamp() AT TIME ZONE 'Asia/Seoul' AS kst FROM checks;
*/
