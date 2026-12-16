DO $$
DECLARE affected int;
BEGIN
  UPDATE retail_private.price_catalog
     SET products = jsonb_set(products, ARRAY['yanggu-apple-2kg-1216'], '{"price":15000}'::jsonb, true)
   WHERE products ? 'lettuce-event-1216' AND NOT (products ? 'yanggu-apple-2kg-1216');
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Yanggu apple price catalog guard failed'; END IF;
END $$;
