-- 단구점 12/28 사전 확인
select clock_timestamp() at time zone 'Asia/Seoul' as local_now,p.price_revision, (select count(*) from jsonb_object_keys(p.products)) as product_count,
  (select count(*) from jsonb_object_keys(a.value->'items')) as item_count,
  (select jsonb_agg(k order by k) from jsonb_object_keys(p.products) k where k~'(apple-20|apple-15|kiwi|ozbe|schi-23|gyullo-m|seogwipo-[ms]$|green-10kg)') as ids,
  (select jsonb_agg(proname||':'||pg_get_function_identity_arguments(f.oid)) from pg_proc f join pg_namespace n on f.pronamespace=n.oid where n.nspname='retail_private' and proname like 'line_price%') as pricing
from retail_private.price_catalog p join public.app_state a on a.key='retail_catalog' where p.singleton;

SELECT e.key AS pid, e.value AS pr, a.value->'items'->e.key AS ov
FROM retail_private.price_catalog p JOIN public.app_state a ON a.key='retail_catalog'
CROSS JOIN LATERAL jsonb_each(p.products) e
WHERE p.singleton AND e.key IN ('strawberry-schi-1-1226','strawberry-schi-2-1226','strawberry-schi-3-1226','strawberry-schi-45-1223','strawberry-event-34-fresh-1227','strawberry-hongcheon-35-1227','strawberry-event-35-fresh-1227','strawberry-3x5','strawberry-nonsan-45-1227','strawberry-chungju-yuntaek-seokyeong-1210','tangerine-seogwipo-s','tangerine-gyullo-m-1225','tangerine-seogwipo-m','tangerine-haesol-ozbe-s','apple-15-1218','apple-20-deal-1228','kiwi-green-premium-1218') ORDER BY e.key;

SELECT e.key AS pid, e.value AS pr, a.value->'items'->e.key AS ov
FROM retail_private.price_catalog p JOIN public.app_state a ON a.key='retail_catalog'
CROSS JOIN LATERAL jsonb_each(p.products) e
WHERE p.singleton AND e.key IN ('strawberry-schi-500-1220','strawberry-nonsan-35-1220','strawberry-stock-35-1224',
'strawberry-chungju-35-fresh-1224','strawberry-topmaru-35-fresh-1224','strawberry-nonsan-34-fresh-1225',
'strawberry-chungju-stock-3x4-1214','strawberry-schi-dessert-1220') ORDER BY e.key;

-- 12/28 단구점 점검 중 한 번만 실행. 밤 행사는 한국 시각 21시 이상, 다음날 0시 미만.
-- 15개 안동 부사는 화면에서 이미 만료된 규격이다. 기존 거래의 상품번호는 보존한다.
DO $night1228$
DECLARE
  rev constant text := '20261129-retail2';
  opened constant text := '2026-12-28 20:00';
  st constant text := '2026-12-28 21:00';
  en constant text := '2026-12-29 00:00';
  t0 constant timestamptz := opened::timestamp AT TIME ZONE 'Asia/Seoul';
  t1 constant timestamptz := st::timestamp AT TIME ZONE 'Asia/Seoul';
  t2 constant timestamptz := en::timestamp AT TIME ZONE 'Asia/Seoul';
  plan constant jsonb := '[
    {"id":"strawberry-schi-1-1226","base":19800,"prev":25000},
    {"id":"strawberry-schi-23-1228","base":19800,"deal":18800},
    {"id":"strawberry-schi-45-1223","base":15000,"deal":12800,"prev":15000},
    {"id":"strawberry-event-34-fresh-1227","base":11800,"deal":9900,"prev":11800},
    {"id":"strawberry-hongcheon-35-1227","base":12800,"deal":11800,"prev":12800},
    {"id":"strawberry-event-35-fresh-1227","base":7900,"deal":7500,"prev":9000},
    {"id":"tangerine-seogwipo-s","base":16800,"deal":14800,"prev":16800},
    {"id":"tangerine-gyullo-m-1225","base":16800,"deal":13800,"prev":16800},
    {"id":"tangerine-ozbe-s-1228","base":35000,"deal":32000},
    {"id":"tangerine-ozbe-m-1228","base":29800,"deal":28800},
    {"id":"apple-20-deal-1228","base":7900,"deal":6900,"prev":6900},
    {"id":"apple-home-15-1228","base":7900},
    {"id":"greenkiwi-125-1228","base":35000,"deal":25000}
  ]';
  retired constant text[] := ARRAY['strawberry-schi-2-1226','strawberry-schi-3-1226','strawberry-3x5','strawberry-nonsan-45-1227','tangerine-seogwipo-m','apple-15-1218'];
  ts timestamptz; stamp bigint; doc jsonb; pr jsonb; ov jsonb; item jsonb;
  x record; pid text; m text; t timestamptz; expected int;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  ts := clock_timestamp();
  IF ts<t0 OR ts>=t1 THEN RAISE EXCEPTION 'Not in Dec 28 maintenance window'; END IF;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object' OR jsonb_typeof(pr) IS DISTINCT FROM 'object'
    OR jsonb_array_length(plan)<>13 OR (SELECT count(*) FROM jsonb_array_elements(plan) r WHERE r ? 'deal')<>11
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
    END IF;
    IF x.deal IS NOT NULL THEN
      item:=item||jsonb_build_object('clearance',jsonb_build_object('from',st,'to',en,'price',x.deal,'pickupOnly',false));
    END IF;
    item:=item||jsonb_build_object('price',x.base);
    ov:=ov||jsonb_build_object('price',x.base,'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp);
    pr:=jsonb_set(pr,ARRAY[pid],item);
    doc:=jsonb_set(doc,ARRAY['items',pid],ov);
  END LOOP;
  FOREACH pid IN ARRAY retired LOOP
    IF NOT pr ? pid OR (pr->pid->'clearance'->>'to')::timestamp > opened::timestamp
      THEN RAISE EXCEPTION 'Recheck retirement %',pid; END IF;
    pr:=jsonb_set(pr,ARRAY[pid,'availTo'],to_jsonb(opened));
    ov:=coalesce(doc->'items'->pid,'{}'::jsonb)||jsonb_build_object('soldout',true,'stockRevision',rev,'updatedAt',stamp);
    doc:=jsonb_set(doc,ARRAY['items',pid],ov);
  END LOOP;
  UPDATE retail_private.price_catalog SET products=pr WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc||jsonb_build_object('updatedAt',stamp),updated_at=ts WHERE key='retail_catalog';

  -- 모든 경계 시각에서 실제 가격 함수로 확인하고 차이가 있으면 전체 취소한다.
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog';
  FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
    FOREACH t IN ARRAY ARRAY[t0,t1-interval '1 second',t1,t2-interval '1 second',t2,t2+interval '21 hours'] LOOP
      FOR x IN SELECT * FROM jsonb_to_recordset(plan) AS p(id text,base int,deal int) LOOP
        ov:=doc->'items'->x.id;
        expected:=CASE WHEN t>=t1 AND t<t2 THEN coalesce(x.deal,x.base) ELSE x.base END;
        IF retail_private.line_price(x.id,0,m,ov,t) IS DISTINCT FROM expected THEN
          RAISE EXCEPTION 'Price mismatch % % %',x.id,m,t;
        END IF;
      END LOOP;
      FOREACH pid IN ARRAY retired LOOP
        IF retail_private.line_price(pid,0,m,doc->'items'->pid,t) IS NOT NULL
          OR doc->'items'->pid->>'soldout' IS DISTINCT FROM 'true' THEN
          RAISE EXCEPTION 'Expired item available %',pid;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END $night1228$;

-- 적용 직후 재검증. 실제 주문·고객 자료는 조회하지 않는다.
WITH plan AS (SELECT * FROM jsonb_to_recordset('[
    {"id":"strawberry-schi-1-1226","base":19800,"prev":25000},
    {"id":"strawberry-schi-23-1228","base":19800,"deal":18800},
    {"id":"strawberry-schi-45-1223","base":15000,"deal":12800,"prev":15000},
    {"id":"strawberry-event-34-fresh-1227","base":11800,"deal":9900,"prev":11800},
    {"id":"strawberry-hongcheon-35-1227","base":12800,"deal":11800,"prev":12800},
    {"id":"strawberry-event-35-fresh-1227","base":7900,"deal":7500,"prev":9000},
    {"id":"tangerine-seogwipo-s","base":16800,"deal":14800,"prev":16800},
    {"id":"tangerine-gyullo-m-1225","base":16800,"deal":13800,"prev":16800},
    {"id":"tangerine-ozbe-s-1228","base":35000,"deal":32000},
    {"id":"tangerine-ozbe-m-1228","base":29800,"deal":28800},
    {"id":"apple-20-deal-1228","base":7900,"deal":6900,"prev":6900},
    {"id":"apple-home-15-1228","base":7900},
    {"id":"greenkiwi-125-1228","base":35000,"deal":25000}
  ]'::jsonb) AS p(id text,base int,deal int)
  UNION ALL SELECT unnest(ARRAY['strawberry-schi-2-1226','strawberry-schi-3-1226','strawberry-3x5','strawberry-nonsan-45-1227','tangerine-seogwipo-m','apple-15-1218']),NULL::int,NULL::int),
checks AS (
  SELECT id,mode,ts,CASE WHEN ts >= '2026-12-28 21:00+09' AND ts < '2026-12-29 00:00+09'
    THEN coalesce(deal,base) ELSE base END AS expected,
    retail_private.line_price(id,0,mode,value->'items'->id,ts) AS actual,
    (value->'items'->id->>'soldout')::boolean AS soldout
  FROM public.app_state CROSS JOIN plan
  CROSS JOIN unnest(ARRAY['delivery','pickup']) AS m(mode)
  CROSS JOIN unnest(ARRAY['2026-12-28 20:00+09','2026-12-28 20:59:59+09','2026-12-28 21:00+09',
    '2026-12-28 23:59:59+09','2026-12-29 00:00+09','2026-12-29 21:00+09']::timestamptz[]) AS t(ts)
  WHERE key='retail_catalog'
)
SELECT clock_timestamp() AT TIME ZONE 'Asia/Seoul' AS local_now,count(*) AS n,
  count(*) FILTER (WHERE expected IS DISTINCT FROM actual) AS mismatches,
  count(DISTINCT id) FILTER (WHERE expected IS NULL AND soldout) AS retired,
  array_agg(DISTINCT id) FILTER (WHERE expected IS NOT NULL AND soldout) AS check_stock,
  jsonb_object_agg(id,actual) FILTER (WHERE ts='2026-12-28 21:00+09' AND mode='delivery' AND expected IS NOT NULL) AS tonight,
  jsonb_object_agg(id,actual) FILTER (WHERE ts='2026-12-29 00:00+09' AND mode='pickup' AND expected IS NOT NULL) AS midnight
FROM checks;
