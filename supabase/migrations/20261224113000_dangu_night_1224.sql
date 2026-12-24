-- 단구점 12/24 21:00 KST 카탈로그 · 자정에 두 품목만 정가 복귀
DO $d24$
DECLARE
  include_topmaru constant boolean := true;
  starts constant timestamptz := '2026-12-24 21:00+09';
  stops constant timestamptz := '2026-12-25 00:00+09';
  opens constant text := '2026-12-24 21:00';
  closes constant text := '2026-12-25 00:00';
  rev constant text := '20261129-retail2';
  old_id constant text := 'strawberry-chungju-35-1222';
  leftover_id constant text := 'strawberry-stock-35-1224';
  sc_id constant text := 'strawberry-schi-3-1223';
  t timestamptz; doc jsonb; rates jsonb; spec jsonb; ov jsonb; old_ov jsonb; stamp bigint; x record; channel text;
  patch constant jsonb := '[{"id":"strawberry-stock-35-1224","regular":9900},{"id":"strawberry-chungju-35-fresh-1224","regular":11800},{"id":"strawberry-nonsan-35-fresh-1224","regular":9900},{"id":"strawberry-topmaru-35-fresh-1224","regular":12800},{"id":"strawberry-trendyfarmer-upper-1224","regular":9900,"promo":9000},{"id":"tangerine-seogwipo-b-l-1224","regular":11800},{"id":"tangerine-seogwipo-b-2l-1224","regular":9900}]';
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT rates FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  t:=clock_timestamp(); IF t < starts-interval '1 hour' OR t >= stops THEN RAISE EXCEPTION 'Outside Dec 24 deployment window'; END IF;
  old_ov:=doc->'items'->old_id;
  IF jsonb_typeof(old_ov->'stock') IS DISTINCT FROM 'number' OR (old_ov->>'stock')::int < 0 OR NOT (rates ? old_id) OR NOT (rates ? sc_id) OR rates->old_id ? 'availTo' THEN RAISE EXCEPTION 'Old catalog/stock unexpectedly changed'; END IF;
  FOREACH channel IN ARRAY ARRAY['delivery','pickup'] LOOP
    IF retail_private.line_price(old_id,0,channel,old_ov,starts-interval '1 second') IS DISTINCT FROM 12800 OR retail_private.line_price(sc_id,0,channel,doc->'items'->sc_id,starts-interval '1 second') IS DISTINCT FROM 22000 OR retail_private.line_price('strawberry-trendyfarmer-1223',0,channel,doc->'items'->'strawberry-trendyfarmer-1223',starts) IS DISTINCT FROM 14800 OR retail_private.line_price('tangerine-seogwipo-s',0,channel,doc->'items'->'tangerine-seogwipo-s',starts) IS DISTINCT FROM 16800 THEN RAISE EXCEPTION 'Unexpected existing prices in %', channel; END IF;
  END LOOP;
  stamp:=greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch FROM t)*1000)::bigint);
  rates:=jsonb_set(rates,ARRAY[old_id,'availTo'],to_jsonb(opens),true);
  rates:=jsonb_set(rates,ARRAY[sc_id,'clearance'],jsonb_build_object('from',opens,'to',closes,'price',19800,'pickupOnly',false),true);
  FOR x IN SELECT * FROM jsonb_to_recordset(patch) AS r(id text,regular int,promo int) WHERE include_topmaru OR id<>'strawberry-topmaru-35-fresh-1224' LOOP
    IF rates ? x.id OR doc->'items' ? x.id THEN RAISE EXCEPTION 'SKU already exists: %',x.id; END IF;
    spec:=jsonb_build_object('price',x.regular,'retailAvailableFrom',opens);
    IF x.promo IS NOT NULL THEN spec:=spec||jsonb_build_object('clearance',jsonb_build_object('from',opens,'to',closes,'price',x.promo,'pickupOnly',false)); END IF;
    ov:=jsonb_build_object('price',x.regular,'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp);
    IF x.id=leftover_id THEN
      ov:=ov||jsonb_build_object('stock',old_ov->'stock','stockRevision',rev,'soldout',coalesce((old_ov->>'soldout')::boolean,false));
    END IF;
    rates:=jsonb_set(rates,ARRAY[x.id],spec,true);
    doc:=jsonb_set(doc,ARRAY['items',x.id],ov,true);
  END LOOP;
  UPDATE retail_private.price_catalog SET products=rates WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc||jsonb_build_object('updatedAt',stamp),updated_at=t WHERE key='retail_catalog';
  FOREACH channel IN ARRAY ARRAY['delivery','pickup'] LOOP
    IF retail_private.line_price(old_id,0,channel,old_ov,starts-interval '1 second') IS DISTINCT FROM 12800 OR retail_private.line_price(old_id,0,channel,old_ov,starts) IS NOT NULL OR retail_private.line_price(old_id,0,channel,old_ov,stops) IS NOT NULL THEN RAISE EXCEPTION 'Old SKU cutoff mismatch for %',channel; END IF;
    IF retail_private.line_price(sc_id,0,channel,doc->'items'->sc_id,starts-interval '1 second') IS DISTINCT FROM 22000 OR retail_private.line_price(sc_id,0,channel,doc->'items'->sc_id,starts) IS DISTINCT FROM 19800 OR retail_private.line_price(sc_id,0,channel,doc->'items'->sc_id,stops-interval '1 second') IS DISTINCT FROM 19800 OR retail_private.line_price(sc_id,0,channel,doc->'items'->sc_id,stops) IS DISTINCT FROM 22000 THEN RAISE EXCEPTION 'Existing promo mismatch for %',channel; END IF;
    FOR x IN SELECT * FROM jsonb_to_recordset(patch) AS r(id text,regular int,promo int) WHERE include_topmaru OR id<>'strawberry-topmaru-35-fresh-1224' LOOP
      ov:=doc->'items'->x.id;
      IF retail_private.line_price(x.id,0,channel,ov,starts-interval '1 second') IS NOT NULL OR retail_private.line_price(x.id,0,channel,ov,starts) IS DISTINCT FROM coalesce(x.promo,x.regular) OR retail_private.line_price(x.id,0,channel,ov,stops-interval '1 second') IS DISTINCT FROM coalesce(x.promo,x.regular) OR retail_private.line_price(x.id,0,channel,ov,stops) IS DISTINCT FROM x.regular THEN RAISE EXCEPTION 'New SKU boundary mismatch: % %',x.id,channel; END IF;
    END LOOP;
  END LOOP;
  IF doc->'items'->leftover_id->'stock' IS DISTINCT FROM old_ov->'stock' OR doc->'items'->old_id IS DISTINCT FROM old_ov THEN RAISE EXCEPTION 'Stock transfer guard failed'; END IF;
END $d24$;
