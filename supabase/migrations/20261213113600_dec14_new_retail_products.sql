-- 새 SKU 먼저 등록해 단일 용과 및 딸기 주문 금액이 서버와 일치하게 한다.
-- 양구/재고 딸기 및 1개 용과만 추가. 기존 상품과 영업 설정을 변경하지 않는다.
DO $add_dec14$
DECLARE
  base jsonb;
  new_products jsonb := $new${
  "strawberry-leftover-500-1214": {
    "price": 6000,
    "retailAvailableFrom": "2026-12-13 21:00",
    "pickupOnly": true
  },
  "strawberry-yanggu-1dan-1214": {
    "price": 12800,
    "retailAvailableFrom": "2026-12-13 21:00"
  },
  "dragonfruit-white-single-1214": {
    "price": 2000,
    "retailAvailableFrom": "2026-12-13 21:00"
  }
}$new$::jsonb;
  entry record;
BEGIN
  SELECT products INTO STRICT base FROM retail_private.price_catalog WHERE singleton FOR UPDATE;
  FOR entry IN SELECT key,value FROM jsonb_each(new_products) LOOP
    IF base ? entry.key AND base->entry.key IS DISTINCT FROM entry.value THEN
      RAISE EXCEPTION 'Existing product has different terms: %', entry.key;
    END IF;
  END LOOP;
  UPDATE retail_private.price_catalog SET products=base || new_products WHERE singleton;
END;
$add_dec14$;
