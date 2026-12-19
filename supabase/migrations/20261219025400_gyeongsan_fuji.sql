-- 단구점 경산 부사사과 3kg
DO $gyeongsan$
DECLARE
  doc jsonb;
  rates jsonb;
  item_id constant text := 'gyeongsan-fuji-3kg-1219';
  new_rate constant jsonb := '{"price":12800}'::jsonb;
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT rates FROM retail_private.price_catalog
    WHERE singleton AND price_revision='20261129-retail2' FOR UPDATE;
  IF jsonb_typeof(rates) IS DISTINCT FROM 'object'
    OR jsonb_typeof(doc->'items') IS DISTINCT FROM 'object'
    OR (doc->'items') ? item_id THEN
    RAISE EXCEPTION 'Check retail catalog before adding gyeongsan';
  END IF;
  IF rates ? item_id THEN
    IF rates->item_id IS DISTINCT FROM new_rate THEN
      RAISE EXCEPTION 'Conflicting gyeongsan rate';
    END IF;
  ELSE
    UPDATE retail_private.price_catalog
    SET products=jsonb_set(rates,ARRAY[item_id],new_rate,true)
    WHERE singleton AND price_revision='20261129-retail2';
  END IF;
END;
$gyeongsan$;
SELECT products->'gyeongsan-fuji-3kg-1219' AS rate FROM retail_private.price_catalog WHERE singleton;
