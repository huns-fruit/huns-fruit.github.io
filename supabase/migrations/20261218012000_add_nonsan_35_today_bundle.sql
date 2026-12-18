-- 단구점 12/18 논산 딸기 3×5 묶음. 다른 상품·기존 주문은 변경하지 않는다.
CREATE FUNCTION retail_private.nonsan_1218_today_allowed(o jsonb, kst timestamp)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = ''
AS $check$
  SELECT coalesce(
    kst::date = DATE '2026-12-18'
    AND o->>'fulfillmentDate' = '2026-12-18'
    AND (nullif(o->>'deliveryDate','') IS NULL OR o->>'deliveryDate' = '2026-12-18')
    AND (
      (o->>'mode' = 'pickup' AND o->>'slot' IN ('today_am','today_pm','soon30','today_close')
        AND kst::time < TIME '20:00')
      OR (o->>'mode' = 'delivery' AND o->>'zone' IN ('city','outer')
        AND o->>'slot' = 'today_pm' AND kst::time < TIME '12:00')
      OR (o->>'mode' = 'delivery' AND o->>'zone' = 'business'
        AND o->>'slot' = 'business_today_pm' AND kst::time < TIME '07:00')
    ), false
  );
$check$;

CREATE FUNCTION retail_private.nonsan_1218_today_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $guard$
BEGIN
  IF NOT retail_private.nonsan_1218_today_allowed(NEW.data, clock_timestamp() AT TIME ZONE 'Asia/Seoul') THEN
    RAISE EXCEPTION USING ERRCODE='23514',
      MESSAGE='논산 딸기 묶음은 12/18 당일 픽업 또는 가능한 당일 배달만 주문할 수 있어요.';
  END IF;
  RETURN NEW;
END;
$guard$;
REVOKE ALL ON FUNCTION retail_private.nonsan_1218_today_allowed(jsonb,timestamp) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION retail_private.nonsan_1218_today_guard() FROM PUBLIC, anon, authenticated;

-- 주문 저장·알림·재고 차감 없이, 실제 운영과 같은 규칙만 가상 날짜로 검증한다.
DO $assert$
DECLARE sample record;
BEGIN
  FOR sample IN SELECT * FROM (VALUES
    ('city before cutoff', '{"mode":"delivery","zone":"city","slot":"today_pm","fulfillmentDate":"2026-12-18"}', '2026-12-18 11:59:59', true),
    ('outer before cutoff', '{"mode":"delivery","zone":"outer","slot":"today_pm","fulfillmentDate":"2026-12-18"}', '2026-12-18 10:30', true),
    ('city at cutoff', '{"mode":"delivery","zone":"city","slot":"today_pm","fulfillmentDate":"2026-12-18"}', '2026-12-18 12:00', false),
    ('tomorrow delivery', '{"mode":"delivery","zone":"city","slot":"tomorrow_am","fulfillmentDate":"2026-12-18"}', '2026-12-18 10:30', false),
    ('tomorrow explicit date', '{"mode":"delivery","zone":"city","slot":"today_pm","deliveryDate":"2026-12-19","fulfillmentDate":"2026-12-18"}', '2026-12-18 10:30', false),
    ('same day pickup', '{"mode":"pickup","slot":"soon30","fulfillmentDate":"2026-12-18"}', '2026-12-18 10:30', true),
    ('today pickup close', '{"mode":"pickup","slot":"today_close","fulfillmentDate":"2026-12-18"}', '2026-12-18 19:59', true),
    ('pickup at cutoff', '{"mode":"pickup","slot":"today_close","fulfillmentDate":"2026-12-18"}', '2026-12-18 20:00', false),
    ('tomorrow pickup', '{"mode":"pickup","slot":"tomorrow_am","fulfillmentDate":"2026-12-18"}', '2026-12-18 10:30', false),
    ('day after', '{"mode":"delivery","zone":"outer","slot":"dayafter_am","fulfillmentDate":"2026-12-18"}', '2026-12-18 10:30', false),
    ('business before cutoff', '{"mode":"delivery","zone":"business","slot":"business_today_pm","deliveryDate":"2026-12-18","fulfillmentDate":"2026-12-18"}', '2026-12-18 06:59:59', true),
    ('business tomorrow', '{"mode":"delivery","zone":"business","slot":"business_next_pm","deliveryDate":"2026-12-19","fulfillmentDate":"2026-12-18"}', '2026-12-18 10:30', false),
    ('business after cutoff', '{"mode":"delivery","zone":"business","slot":"business_today_pm","fulfillmentDate":"2026-12-18"}', '2026-12-18 07:00', false),
    ('next calendar day', '{"mode":"pickup","slot":"today_pm","fulfillmentDate":"2026-12-19"}', '2026-12-19 10:30', false),
    ('missing date', '{"mode":"pickup","slot":"today_pm"}', '2026-12-18 10:30', false)
  ) AS x(label,payload,stamp,expected)
  LOOP
    IF retail_private.nonsan_1218_today_allowed(sample.payload::jsonb,sample.stamp::timestamp) IS DISTINCT FROM sample.expected
      THEN RAISE EXCEPTION 'Same-day bundle validation failed: %', sample.label; END IF;
  END LOOP;
END;
$assert$;

CREATE TRIGGER nonsan_1218_today_only BEFORE INSERT ON public.retail_orders
  FOR EACH ROW
  WHEN (NEW.data->'items' @> '[{"pid":"strawberry-nonsan-35-bulk-1218"}]'::jsonb)
  EXECUTE FUNCTION retail_private.nonsan_1218_today_guard();

DO $price$
DECLARE affected int;
BEGIN
  UPDATE retail_private.price_catalog SET products = jsonb_set(products, ARRAY['strawberry-nonsan-35-bulk-1218'],
    '{"price":140000,"startsOnDate":"2026-12-18","endsOnDate":"2026-12-18","availTo":"2026-12-18 20:00"}'::jsonb, true)
  WHERE singleton AND products ? 'strawberry-nonsan-35-1217' AND NOT (products ? 'strawberry-nonsan-35-bulk-1218');
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Nonsan bulk price guard failed'; END IF;
END;
$price$;
