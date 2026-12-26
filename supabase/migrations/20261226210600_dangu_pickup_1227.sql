-- 12/27(일) 포장 주문. 회원가 함수와 재고 수량은 변경하지 않는다.
DO $pickup$
DECLARE
  rev constant text := '20261129-retail2';
  ts timestamptz := clock_timestamp();
  st constant timestamptz := '2026-12-27 00:00+09';
  en constant timestamptz := '2026-12-27 20:00+09';
  berries constant jsonb := '{"strawberry-schi-1-1226":[28000,25000],"strawberry-schi-2-1226":[27000,22000],"strawberry-schi-3-1226":[24000,19800]}';
  stop_ids constant text[] := array['strawberry-schi-3-1223','strawberry-nonsan-35-fresh-1224'];
  discounts constant jsonb := '{"tangerine-seogwipo-s":[16800,14800],"tangerine-seogwipo-m":[15000,12800],"tangerine-seogwipo-b-l-1224":[11800,9900],"tangerine-seogwipo-b-2l-1224":[9900,7900],"pear-chuhwang-1218":[9900,7900],"pear-singo-bag-1218":[9900,7900],"daebong-10-1214":[7900,6900]}';
  bundle constant text := 'blueberry-chile-14-3pack-1227';
  single_id constant text := 'blueberry-chile-14-1220';
  doc jsonb; pr jsonb; stamp bigint; pid text; pair jsonb; amt integer; ov jsonb;
  mode_name text; rule jsonb; detail jsonb;
BEGIN
  IF ts < '2026-12-26 21:05+09' OR ts >= en THEN RAISE EXCEPTION 'Recheck campaign period'; END IF;
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  IF pr ? bundle OR (doc->'items') ? bundle OR (doc->'items'->single_id->>'soldout') IS DISTINCT FROM 'false'
    OR doc->'items'->single_id->>'stock' IS NOT NULL THEN RAISE EXCEPTION 'Check bundle and single stock'; END IF;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1, floor(extract(epoch FROM ts)*1000)::bigint);
  FOR pid,pair IN SELECT key,value FROM jsonb_each(berries || discounts) LOOP
    ov := doc->'items'->pid;
    IF retail_private.line_price(pid,0,'pickup',ov,st-interval '1 second') IS DISTINCT FROM (pair->>0)::int
       OR (pr->pid->>'price')::int IS DISTINCT FROM (pair->>0)::int
       OR (pr->pid->'clearance'->>'to')::timestamp > timestamp '2026-12-27 00:00'
       OR ov->>'pickupOnly'='true' THEN RAISE EXCEPTION 'Check previous price and overrides %',pid; END IF;
    amt := (pair->>1)::int;
    IF berries ? pid THEN
      IF ov IS NULL THEN RAISE EXCEPTION 'Missing catalog item %',pid; END IF;
      pr := jsonb_set(pr,array[pid,'price'],to_jsonb(amt));
      doc := jsonb_set(doc,array['items',pid],ov || jsonb_build_object('price',amt,'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp));
    END IF;
  END LOOP;
  FOREACH pid IN ARRAY stop_ids LOOP
    IF NOT pr ? pid THEN RAISE EXCEPTION 'Missing product %',pid; END IF;
    pr := jsonb_set(pr,array[pid,'availTo'],to_jsonb('2026-12-26 21:05'::text));
    ov := coalesce(doc->'items'->pid,'{}'::jsonb);
    doc := jsonb_set(doc,array['items',pid],ov || jsonb_build_object('soldout',true,'stockRevision',rev,'updatedAt',stamp));
  END LOOP;
  rule := '{"from":"2026-12-27 00:00","to":"2026-12-27 20:00","pickupOnly":true}';
  FOR pid,pair IN SELECT key,value FROM jsonb_each(discounts) LOOP
    pr := jsonb_set(pr,array[pid,'clearance'],rule || jsonb_build_object('price',(pair->>1)::int));
  END LOOP;
  detail := jsonb_build_object('price',9900,'retailAvailableFrom',rule->>'from','availTo',rule->>'to',
                               'clearance',rule || '{"price":9900}'::jsonb);
  pr := jsonb_set(pr,array[bundle],detail);
  doc := jsonb_set(doc,array['items',bundle],jsonb_build_object('soldout',false,'stockRevision',rev,
    'price',9900,'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp));
  UPDATE retail_private.price_catalog SET products=pr WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc || jsonb_build_object('updatedAt',stamp), updated_at=ts WHERE key='retail_catalog';

  -- 검증도 같은 트랜잭션 안에서 실행해 불일치 시 전부 취소한다.
  FOREACH mode_name IN ARRAY ARRAY['pickup','delivery'] LOOP
    FOR pid,pair IN SELECT key,value FROM jsonb_each(berries) LOOP
      IF retail_private.line_price(pid,0,mode_name,doc->'items'->pid,ts) IS DISTINCT FROM (pair->>1)::int
      THEN RAISE EXCEPTION 'Base price mismatch %',pid; END IF;
    END LOOP;
    FOREACH pid IN ARRAY stop_ids LOOP
      IF retail_private.line_price(pid,0,mode_name,doc->'items'->pid,ts) IS NOT NULL
      THEN RAISE EXCEPTION 'Retired item %',pid; END IF;
    END LOOP;
    FOR pid,pair IN SELECT key,value FROM jsonb_each(discounts || jsonb_build_object(bundle,jsonb_build_array(NULL::integer,9900))) LOOP
      ov := doc->'items'->pid;
      amt := CASE WHEN mode_name='pickup' THEN (pair->>1)::int END;
      IF retail_private.line_price(pid,0,mode_name,ov,st-interval '1 second') IS DISTINCT FROM (pair->>0)::int
        OR retail_private.line_price(pid,0,mode_name,ov,st) IS DISTINCT FROM amt
        OR retail_private.line_price(pid,0,mode_name,ov,en-interval '1 second') IS DISTINCT FROM amt
        OR retail_private.line_price(pid,0,mode_name,ov,en) IS DISTINCT FROM (pair->>0)::int
        OR retail_private.line_price(pid,0,mode_name,ov,en+interval '1 hour') IS DISTINCT FROM (pair->>0)::int
      THEN RAISE EXCEPTION 'Sale boundary mismatch % %',pid,mode_name; END IF;
    END LOOP;
  END LOOP;
  IF retail_private.line_price(single_id,0,'pickup',doc->'items'->single_id,st) IS DISTINCT FROM 5000
    OR retail_private.line_price('pear-singo-home-5kg-1225',0,'pickup',doc->'items'->'pear-singo-home-5kg-1225',st) IS DISTINCT FROM 9900
  THEN RAISE EXCEPTION 'Unrelated pack price'; END IF;
END $pickup$;
