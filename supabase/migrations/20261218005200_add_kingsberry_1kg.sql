-- 단구점 킹스베리 1kg (2026-12-18). 기존 규격과 주문 유지.
DO $king$
DECLARE affected integer;
BEGIN
  UPDATE retail_private.price_catalog
  SET products = jsonb_set(products, ARRAY['strawberry-kingsberry-1kg-1218'], '{"price":16800}'::jsonb, true)
  WHERE singleton AND NOT (products ? 'strawberry-kingsberry-1kg-1218');
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Kingsberry 1kg insert guard failed'; END IF;
END $king$;
