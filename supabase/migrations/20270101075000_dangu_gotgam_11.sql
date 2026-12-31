-- 단구점 2027-01-01. 주문과 결제 내역은 건드리지 않고, A급 큰 알 곶감만 교체.
DO $gotgam11$
DECLARE
  before_id constant text := 'gotgam-a-big-8-1231';
  after_id constant text := 'gotgam-a-big-11-0101';
  rev constant text := '20261129-retail2';
  starts constant text := '2027-01-01 07:50';
  stamp bigint; ts timestamptz; doc jsonb; products0 jsonb;
  newdoc jsonb; newproducts jsonb; old_ov jsonb; m text;
BEGIN
  PERFORM set_config('lock_timeout','3s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT products0 FROM retail_private.price_catalog
    WHERE singleton AND price_revision=rev FOR UPDATE;
  ts := clock_timestamp();
  old_ov := doc->'items'->before_id;
  IF (ts AT TIME ZONE 'Asia/Seoul') < starts::timestamp OR
     (ts AT TIME ZONE 'Asia/Seoul')::date <> date '2027-01-01' OR
     products0 ? after_id OR (doc->'items') ? after_id OR
     (products0->before_id) IS DISTINCT FROM
        '{"price":9900,"clearance":{"to":"2027-01-01 00:00","from":"2026-12-31 21:00","price":8900,"pickupOnly":false},"retailAvailableFrom":"2026-12-31 21:00"}'::jsonb OR
     (old_ov - 'updatedAt') IS DISTINCT FROM
        '{"price":9900,"soldout":false,"priceExplicit":true,"priceRevision":"20261129-retail2","stockRevision":"20261129-retail2"}'::jsonb THEN
     RAISE EXCEPTION 'Recheck large dried persimmon before changing';
  END IF;
  stamp:=greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch FROM ts)*1000)::bigint);
  newproducts:=jsonb_set(products0,ARRAY[before_id,'availTo'],to_jsonb(starts))
      || jsonb_build_object(after_id,jsonb_build_object('price',12800,'retailAvailableFrom',starts));
  newdoc:=jsonb_set(doc,ARRAY['items',before_id],old_ov||jsonb_build_object('soldout',true,'updatedAt',stamp));
  newdoc:=jsonb_set(newdoc,ARRAY['items',after_id],old_ov||jsonb_build_object('price',12800,'updatedAt',stamp))
      || jsonb_build_object('updatedAt',stamp);
  UPDATE retail_private.price_catalog SET products=newproducts WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=newdoc, updated_at=ts WHERE key='retail_catalog';
  IF (SELECT products FROM retail_private.price_catalog WHERE singleton) IS DISTINCT FROM newproducts OR
     (SELECT value FROM public.app_state WHERE key='retail_catalog') IS DISTINCT FROM newdoc OR
     (newproducts - before_id - after_id) IS DISTINCT FROM (products0 - before_id) OR
     ((newdoc->'items') - before_id - after_id) IS DISTINCT FROM ((doc->'items') - before_id) THEN
    RAISE EXCEPTION 'Catalog integrity check failed';
  END IF;
  FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
    IF retail_private.line_price(after_id,0,m,newdoc->'items'->after_id,ts) IS DISTINCT FROM 12800 OR
       retail_private.line_price(before_id,0,m,old_ov,ts) IS NOT NULL THEN
      RAISE EXCEPTION 'Price check failed %',m;
    END IF;
  END LOOP;
END $gotgam11$;
