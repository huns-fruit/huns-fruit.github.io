-- Night catalog: exact owner edits only. Do not delete past SKUs or change order rows.
DO $evening$
DECLARE
  base jsonb;
  doc jsonb;
  items jsonb;
  v_now timestamptz := clock_timestamp();
  overrides CONSTANT jsonb := '{
    "strawberry-3x5":7500, "strawberry-3x4-2dan":8500,
    "tangerine-high-brix-m-1207":22800, "cabbage-yang-1":8500,
    "daepa-gwan-1130":9900, "buchu":6000, "tangerine-dalgona":19800
  }';
  new_offers CONSTANT jsonb := '{
    "strawberry-chungju-stock-3x4-1214":{"price":6000},
    "strawberry-chiaksan-1214":{"price":9900},
    "apple-andong-10-1214":{"price":5900},
    "pear-singo-7-1214":{"price":9900}
  }';
  retiring CONSTANT text[] := ARRAY['strawberry-leftover-500-1214','strawberry-chungju-500-1211','apple-15'];
  key_name text;
  entry record;
  val jsonb;
BEGIN
  -- Checkout locks the catalog state before separately reading the server price catalog.
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT base FROM retail_private.price_catalog WHERE singleton FOR UPDATE;
  items := coalesce(doc->'items','{}'::jsonb);
  FOR entry IN SELECT * FROM jsonb_each(overrides) LOOP
    IF NOT base ? entry.key THEN RAISE EXCEPTION 'Expected product missing: %',entry.key; END IF;
    base := jsonb_set(base, ARRAY[entry.key,'price'], entry.value);
    val := coalesce(items->entry.key,'{}'::jsonb)
      || jsonb_build_object('price',entry.value,'priceExplicit',true,'priceRevision','20261129-retail2');
    IF entry.key = 'tangerine-dalgona' THEN
      IF coalesce((val->>'stock')::numeric,1) <= 0 THEN
        RAISE EXCEPTION 'Cannot reopen Dalgona; the catalog has a finite zero stock.';
      END IF;
      val := (val - 'pickup') || '{"soldout":false}'::jsonb;
    END IF;
    items := jsonb_set(items, ARRAY[entry.key], val, true);
  END LOOP;
  FOREACH key_name IN ARRAY retiring LOOP
    IF NOT base ? key_name THEN RAISE EXCEPTION 'Expected retiring product missing: %',key_name; END IF;
    base := jsonb_set(base,ARRAY[key_name,'endsOnSale'],'true'::jsonb,true);
    items := jsonb_set(items,ARRAY[key_name],coalesce(items->key_name,'{}'::jsonb)||'{"soldout":true}'::jsonb,true);
  END LOOP;
  FOR entry IN SELECT * FROM jsonb_each(new_offers) LOOP
    IF base ? entry.key AND base->entry.key IS DISTINCT FROM entry.value THEN
      RAISE EXCEPTION 'New product code already has different terms: %',entry.key;
    END IF;
  END LOOP;
  base := base || new_offers;
  UPDATE retail_private.price_catalog SET products=base WHERE singleton;
  UPDATE public.app_state SET value=jsonb_set(jsonb_set(doc,'{items}',items,true),'{updatedAt}',
    to_jsonb(greatest((extract(epoch FROM v_now)*1000)::bigint,coalesce((doc->>'updatedAt')::bigint,0)+1)),true),
    updated_at=v_now WHERE key='retail_catalog';
  FOR entry IN SELECT * FROM jsonb_each(overrides || jsonb_build_object(
    'strawberry-chungju-stock-3x4-1214',6000,'strawberry-chiaksan-1214',9900,
    'apple-andong-10-1214',5900,'pear-singo-7-1214',9900)) LOOP
    IF retail_private.line_price(entry.key,0,'pickup',items->entry.key,v_now) IS DISTINCT FROM entry.value::numeric
       OR retail_private.line_price(entry.key,0,'delivery',items->entry.key,v_now) IS DISTINCT FROM entry.value::numeric THEN
      RAISE EXCEPTION 'Price or channel mismatched before commit: %',entry.key;
    END IF;
  END LOOP;
  FOREACH key_name IN ARRAY retiring LOOP
    IF retail_private.line_price(key_name,0,'pickup',items->key_name,v_now) IS NOT NULL
       OR retail_private.line_price(key_name,0,'delivery',items->key_name,v_now) IS NOT NULL THEN
      RAISE EXCEPTION 'Old product still orderable: %',key_name;
    END IF;
  END LOOP;
END
$evening$;

-- Enforce the storefront's two-pack limit at insert as well; only this product is checked.
CREATE OR REPLACE FUNCTION retail_private.evening_1214_check_chungju()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $guard$
DECLARE pack_count numeric;
BEGIN
  SELECT coalesce(sum(CASE
    WHEN line->>'qty' ~ '^[1-9][0-9]{0,8}$' THEN (line->>'qty')::numeric
    ELSE 3 END),0)
  INTO pack_count
  FROM jsonb_array_elements(NEW.data->'items') AS x(line)
  WHERE line->>'pid'='strawberry-chungju-stock-3x4-1214';
  IF pack_count > 2 THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='충주 재고 딸기는 주문당 2팩까지 가능해요.';
  END IF;
  RETURN NEW;
END
$guard$;

-- Exercise the trigger in a temporary table, never submitting an order or touching retail_orders data.
CREATE TEMP TABLE evening_1214_cap_check (data jsonb) ON COMMIT DROP;
CREATE TRIGGER evening_1214_cap_check BEFORE INSERT ON evening_1214_cap_check
  FOR EACH ROW
  WHEN (NEW.data->'items' @> '[{"pid":"strawberry-chungju-stock-3x4-1214"}]'::jsonb)
  EXECUTE FUNCTION retail_private.evening_1214_check_chungju();
INSERT INTO evening_1214_cap_check VALUES
  ('{"items":[{"pid":"strawberry-chungju-stock-3x4-1214","qty":2}]}'),
  ('{"items":[{"pid":"unrelated-fixture","qty":100}]}');
DO $assert_quantity$
BEGIN
  BEGIN
    INSERT INTO pg_temp.evening_1214_cap_check VALUES
      ('{"items":[{"pid":"strawberry-chungju-stock-3x4-1214","qty":2},{"pid":"strawberry-chungju-stock-3x4-1214","qty":1}]}');
    RAISE EXCEPTION 'Quantity rule regression';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END
$assert_quantity$;

CREATE TRIGGER evening_1214_chungju_limit BEFORE INSERT ON public.retail_orders
  FOR EACH ROW
  WHEN (NEW.data->'items' @> '[{"pid":"strawberry-chungju-stock-3x4-1214"}]'::jsonb)
  EXECUTE FUNCTION retail_private.evening_1214_check_chungju();
