-- 12/27 사장님: 행사 딸기 3×5 [재고]는 밤에도 자정 뒤에도 7,900원. 사장님이 화면에서 정한 가격과 재고는 건드리지 않는다.
DO $stock35$
DECLARE
  rev constant text := '20261129-retail2';
  pid constant text := 'strawberry-3x5';
  price constant int := 7900;
  pr jsonb; ov jsonb; m text; t timestamptz;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  IF (pr->pid->'clearance'->>'price')::int IS DISTINCT FROM 8500
    OR pr->pid->'clearance'->>'from' IS DISTINCT FROM '2026-12-27 21:00' THEN RAISE EXCEPTION 'Recheck current sale'; END IF;
  pr := jsonb_set(jsonb_set(pr,ARRAY[pid,'price'],to_jsonb(price)),ARRAY[pid,'clearance','price'],to_jsonb(price));
  UPDATE retail_private.price_catalog SET products=pr WHERE singleton AND price_revision=rev;
  SELECT value->'items'->pid INTO STRICT ov FROM public.app_state WHERE key='retail_catalog';
  FOREACH m IN ARRAY ARRAY['delivery','pickup'] LOOP
    FOREACH t IN ARRAY ARRAY['2026-12-27 20:59+09','2026-12-27 21:00+09','2026-12-27 23:59+09','2026-12-28 00:00+09','2026-12-28 10:00+09']::timestamptz[] LOOP
      IF retail_private.line_price(pid,0,m,ov,t) IS DISTINCT FROM price THEN RAISE EXCEPTION 'Price mismatch % %',m,t; END IF;
    END LOOP;
  END LOOP;
END $stock35$;
