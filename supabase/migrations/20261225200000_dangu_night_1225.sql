-- 단구점 12/25: 20시 새 상품·수량·품절·상추 2kg 가격, 21시~자정 할인. 하나라도 다르면 전부 취소된다.
DO $d25$
DECLARE
  dry constant boolean := false;
  rev constant text := '20261129-retail2';
  opens constant text := '2026-12-25 20:00'; deal_from constant text := '2026-12-25 21:00'; deal_to constant text := '2026-12-26 00:00';
  o constant timestamptz := '2026-12-25 20:00+09'; s constant timestamptz := '2026-12-25 21:00+09'; e constant timestamptz := '2026-12-26 00:00+09';
  promos constant jsonb := '[{"id":"strawberry-chungju-35-fresh-1224","r":11800,"p":9900},{"id":"strawberry-schi-3-1223","r":22000,"p":19800},{"id":"tangerine-seogwipo-s","r":16800,"p":14800},{"id":"tangerine-seogwipo-m","r":15000,"p":13800},{"id":"tangerine-seogwipo-b-l-1224","r":11800,"p":9900},{"id":"tangerine-high-brix-m-1207","r":22800,"p":18800},{"id":"tangerine-haetbit-s-5kg-1215","r":25000,"p":19800}]';
  stocks constant jsonb := '{"strawberry-topmaru-35-fresh-1224":20,"tangerine-seogwipo-b-l-1224":8,"tangerine-sanhahong-1221":6}';
  soldouts constant text[] := ARRAY['hongmaehyang-pack','tangerine-haetbit-2s-1221','bokchoy-bag-1217'];
  t timestamptz := clock_timestamp(); doc jsonb; rates jsonb; stamp bigint; x record; pid text; n int; m text; ov jsonb;
BEGIN
  IF NOT dry AND (t < o OR t >= e) THEN RAISE EXCEPTION 'Outside Dec 25 deployment window'; END IF;
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT rates FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1, floor(extract(epoch FROM t)*1000)::bigint);
  -- 21시~자정 할인
  FOR x IN SELECT * FROM jsonb_to_recordset(promos) AS q(id text,r int,p int) LOOP
    IF NOT rates ? x.id THEN RAISE EXCEPTION 'Missing product %',x.id; END IF;
    rates := jsonb_set(rates,ARRAY[x.id,'clearance'],jsonb_build_object('from',deal_from,'to',deal_to,'price',x.p,'pickupOnly',false),true);
  END LOOP;
  -- 새 상품
  FOR x IN SELECT * FROM (VALUES ('strawberry-nonsan-34-fresh-1225',14800,NULL::int,opens,NULL::text),('tangerine-gyullo-m-1225',16800,15000,opens,NULL),('blueberry-chile-14-3pack-1225',9900,NULL,deal_from,deal_to)) AS q(id,r,p,a,z) LOOP
    IF rates ? x.id OR doc->'items' ? x.id THEN RAISE EXCEPTION 'SKU already exists: %',x.id; END IF;
    rates := jsonb_set(rates,ARRAY[x.id],jsonb_strip_nulls(jsonb_build_object('price',x.r,'retailAvailableFrom',x.a,'availTo',x.z))
      || CASE WHEN x.p IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('clearance',jsonb_build_object('from',deal_from,'to',deal_to,'price',x.p,'pickupOnly',false)) END,true);
    doc := jsonb_set(doc,ARRAY['items',x.id],jsonb_build_object('price',x.r,'soldout',false,'priceExplicit',true,'priceRevision',rev,'stockRevision',rev,'updatedAt',stamp),true);
  END LOOP;
  -- 수량 · 품절 · 상추 2kg · 반시 판매 종료
  FOR pid,n IN SELECT key,value::int FROM jsonb_each_text(stocks) LOOP
    IF NOT doc->'items' ? pid THEN RAISE EXCEPTION 'Missing item %',pid; END IF;
    doc := jsonb_set(doc,ARRAY['items',pid],(doc->'items'->pid)||jsonb_build_object('stock',n,'soldout',false,'stockRevision',rev,'updatedAt',stamp));
  END LOOP;
  FOREACH pid IN ARRAY soldouts LOOP
    IF NOT rates ? pid THEN RAISE EXCEPTION 'Missing product %',pid; END IF;
    doc := jsonb_set(doc,ARRAY['items',pid],coalesce(doc->'items'->pid,'{}'::jsonb)||jsonb_build_object('soldout',true,'stockRevision',rev,'updatedAt',stamp),true);
  END LOOP;
  IF NOT rates ? 'sangchu-2kg-1202' OR NOT rates ? 'bansee-25-sm-1207' THEN RAISE EXCEPTION 'Missing sangchu/bansee'; END IF;
  rates := jsonb_set(rates,'{sangchu-2kg-1202,price}','48000');
  doc := jsonb_set(doc,'{items,sangchu-2kg-1202}',(doc->'items'->'sangchu-2kg-1202')||jsonb_build_object('price',48000,'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp));
  rates := jsonb_set(rates,'{bansee-25-sm-1207,availTo}',to_jsonb(opens),true);
  UPDATE retail_private.price_catalog SET products=rates WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc||jsonb_build_object('updatedAt',stamp),updated_at=t WHERE key='retail_catalog';
  -- 시간대별 주문 가격 확인
  FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
    FOR x IN SELECT * FROM jsonb_to_recordset(promos||'[{"id":"tangerine-gyullo-m-1225","r":16800,"p":15000},{"id":"strawberry-nonsan-34-fresh-1225","r":14800,"p":14800},{"id":"strawberry-topmaru-35-fresh-1224","r":12800,"p":12800},{"id":"blueberry-chile-14-1220","r":5000,"p":5000},{"id":"sangchu-2kg-1202","r":48000,"p":48000}]') AS q(id text,r int,p int) LOOP
      ov := doc->'items'->x.id;
      IF retail_private.line_price(x.id,0,m,ov,o) IS DISTINCT FROM x.r OR retail_private.line_price(x.id,0,m,ov,s-interval '1 second') IS DISTINCT FROM x.r
        OR retail_private.line_price(x.id,0,m,ov,s) IS DISTINCT FROM x.p OR retail_private.line_price(x.id,0,m,ov,e-interval '1 second') IS DISTINCT FROM x.p
        OR retail_private.line_price(x.id,0,m,ov,e) IS DISTINCT FROM x.r THEN RAISE EXCEPTION 'Price mismatch % %',x.id,m; END IF;
    END LOOP;
    ov := doc->'items'->'blueberry-chile-14-3pack-1225';
    IF retail_private.line_price('blueberry-chile-14-3pack-1225',0,m,ov,s-interval '1 second') IS NOT NULL OR retail_private.line_price('blueberry-chile-14-3pack-1225',0,m,ov,s) IS DISTINCT FROM 9900
      OR retail_private.line_price('blueberry-chile-14-3pack-1225',0,m,ov,e) IS NOT NULL OR retail_private.line_price('bansee-25-sm-1207',0,m,doc->'items'->'bansee-25-sm-1207',o) IS NOT NULL
      THEN RAISE EXCEPTION 'Window mismatch %',m; END IF;
  END LOOP;
  IF dry THEN RAISE EXCEPTION 'DRYRUN_OK all checks passed, nothing saved'; END IF;
END $d25$;
