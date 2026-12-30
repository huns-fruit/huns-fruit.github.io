-- 단구점 12/30 하루만 샤인머스켓 2kg 4수 12,800원 → 7,900원. 10:10~자정, 배달·포장 모두. 한 번만 실행.
DO $shine$
DECLARE
  rev constant text := '20261129-retail2';
  pid constant text := 'shine-normal-2kg-3-1206';
  st constant text := '2026-12-30 10:10';
  en constant text := '2026-12-31 00:00';
  t1 constant timestamptz := st::timestamp AT TIME ZONE 'Asia/Seoul';
  t2 constant timestamptz := en::timestamp AT TIME ZONE 'Asia/Seoul';
  pr jsonb; ov jsonb; m text;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  SELECT value->'items'->pid INTO STRICT ov FROM public.app_state WHERE key='retail_catalog';
  IF clock_timestamp()>=t2 OR pr->pid IS NULL OR (pr->pid->'clearance'->>'to')::timestamp > (now() AT TIME ZONE 'Asia/Seoul')
    THEN RAISE EXCEPTION 'Unexpected current catalog'; END IF;
  FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
    IF retail_private.line_price(pid,0,m,ov,clock_timestamp()) IS DISTINCT FROM 12800 THEN RAISE EXCEPTION 'Recheck price %',m; END IF;
  END LOOP;
  pr := jsonb_set(pr,ARRAY[pid,'clearance'],jsonb_build_object('from',st,'to',en,'price',7900,'pickupOnly',false));
  UPDATE retail_private.price_catalog SET products=pr WHERE singleton AND price_revision=rev;
  FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
    IF retail_private.line_price(pid,0,m,ov,t1-interval '1 second') IS DISTINCT FROM 12800
      OR retail_private.line_price(pid,0,m,ov,t1) IS DISTINCT FROM 7900
      OR retail_private.line_price(pid,0,m,ov,t2-interval '1 second') IS DISTINCT FROM 7900
      OR retail_private.line_price(pid,0,m,ov,t2) IS DISTINCT FROM 12800 THEN
      RAISE EXCEPTION 'Order price mismatch %',m; END IF;
  END LOOP;
END $shine$;
