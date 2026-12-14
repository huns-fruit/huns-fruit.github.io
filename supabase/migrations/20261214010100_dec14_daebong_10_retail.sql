-- Preserve existing 4kg and historical products. Register exactly one new order SKU.
DO $daebong$
DECLARE
  base jsonb;
  offer CONSTANT jsonb := '{"price":7900}'::jsonb;
BEGIN
  SELECT products INTO STRICT base FROM retail_private.price_catalog WHERE singleton FOR UPDATE;
  IF base ? 'daebong-10-1214' AND base->'daebong-10-1214' IS DISTINCT FROM offer THEN
    RAISE EXCEPTION 'The new SKU already has different terms';
  END IF;
  UPDATE retail_private.price_catalog
  SET products=jsonb_set(base, '{daebong-10-1214}', offer, true)
  WHERE singleton AND NOT (base ? 'daebong-10-1214');
END
$daebong$;
