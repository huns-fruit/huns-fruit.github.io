-- 단구점 1월 3일(일) 딸기 털이 행사. 토 21시~일 20시, 새 상품 5개(수량 한정)와 팔던 딸기 5개 종료.
-- 1박스는 500g 4팩으로 계산: 3×5 15박스=60팩, 3×4 10박스=40팩. 재실행하면 번호 중복 검사에서 멈춘다.
DO $straw$
DECLARE
  rev constant text := '20261129-retail2';
  st constant text := '2027-01-02 21:00';
  en constant text := '2027-01-03 20:00';
  t1 constant timestamptz := st::timestamp AT TIME ZONE 'Asia/Seoul';
  t2 constant timestamptz := en::timestamp AT TIME ZONE 'Asia/Seoul';
  plan constant jsonb := '[
    {"id":"strawberry-schi-12-0103","base":22800,"deal":20000,"stock":8},
    {"id":"strawberry-schi-3-0103","base":15000,"stock":85},
    {"id":"strawberry-schi-45-0103","base":7900,"stock":90},
    {"id":"strawberry-event-35-0103","base":8900,"stock":60},
    {"id":"strawberry-event-34-0103","base":11800,"stock":40},
    {"id":"strawberry-schi-23-1231","prev":22800},
    {"id":"strawberry-schi-45-1223","prev":12800},
    {"id":"strawberry-event-34-fresh-1227","prev":12800},
    {"id":"strawberry-event-35-fresh-1227","prev":9900},
    {"id":"strawberry-trendy-1230","prev":9900}
  ]';
  ts timestamptz; stamp bigint; doc jsonb; pr jsonb; doc0 jsonb; pr0 jsonb; item jsonb; ov jsonb;
  x record; mode text; t timestamptz; expected int; n int;
BEGIN
  PERFORM set_config('lock_timeout','4s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton AND price_revision=rev FOR UPDATE;
  doc0:=doc; pr0:=pr; ts:=clock_timestamp();
  IF ts<t1-interval '1 hour' OR ts>=t1 THEN RAISE EXCEPTION 'Outside maintenance'; END IF;
  IF jsonb_typeof(doc->'items') IS DISTINCT FROM 'object' OR jsonb_typeof(pr) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid catalog'; END IF;
  stamp:=greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch FROM ts)*1000)::bigint);
  FOR x IN SELECT * FROM jsonb_to_recordset(plan) AS z(id text,prev int,base int,deal int,stock int) LOOP
    item:=pr->x.id;
    ov:=doc->'items'->x.id;
    IF x.prev IS NULL THEN
      IF item IS NOT NULL OR ov IS NOT NULL THEN RAISE EXCEPTION 'ID collision %',x.id; END IF;
      item:=jsonb_build_object('price',x.base,'retailAvailableFrom',st,'availTo',en);
      IF x.deal IS NOT NULL THEN
        item:=item||jsonb_build_object('clearance',jsonb_build_object('from',st,'to',en,'price',x.deal,'pickupOnly',false));
      END IF;
      ov:=jsonb_build_object('price',x.base,'priceExplicit',true,'priceRevision',rev,'stock',x.stock,'soldout',false,'stockRevision',rev);
    ELSE
      IF item IS NULL OR item ? 'opts' OR item ? 'availTo' OR ov IS NULL
        OR retail_private.line_price(x.id,0,'delivery',ov,t1) IS DISTINCT FROM x.prev THEN RAISE EXCEPTION 'Recheck catalog %',x.id; END IF;
      item:=item||jsonb_build_object('availTo',st);
      ov:=ov||jsonb_build_object('soldout',true,'stockRevision',rev);
    END IF;
    pr:=jsonb_set(pr,ARRAY[x.id],item);
    doc:=jsonb_set(doc,ARRAY['items',x.id],ov||jsonb_build_object('updatedAt',stamp));
  END LOOP;
  UPDATE retail_private.price_catalog SET products=pr WHERE singleton AND price_revision=rev;
  UPDATE public.app_state SET value=doc||jsonb_build_object('updatedAt',stamp),updated_at=ts WHERE key='retail_catalog';

  -- 실제 주문 가격 함수로 시작 전·시작·종료 직전·종료를 확인한다. 하나라도 다르면 전체를 취소한다.
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog';
  SELECT products INTO STRICT pr FROM retail_private.price_catalog WHERE singleton;
  FOREACH mode IN ARRAY ARRAY['delivery','pickup'] LOOP
    FOREACH t IN ARRAY ARRAY[t1-interval '1 second',t1,t2-interval '1 second',t2] LOOP
      FOR x IN SELECT * FROM jsonb_to_recordset(plan) AS z(id text,prev int,base int,deal int,stock int) LOOP
        ov:=doc->'items'->x.id;
        IF x.prev IS NOT NULL THEN
          IF ov->>'soldout' IS DISTINCT FROM 'true' OR (t>=t1 AND retail_private.line_price(x.id,0,mode,ov,t) IS NOT NULL)
            THEN RAISE EXCEPTION 'Still sold %',x.id; END IF;
          CONTINUE;
        END IF;
        expected:=CASE WHEN t>=t1 AND t<t2 THEN coalesce(x.deal,x.base) END;
        IF retail_private.line_price(x.id,0,mode,ov,t) IS DISTINCT FROM expected OR (ov->>'stock')::int IS DISTINCT FROM x.stock
          THEN RAISE EXCEPTION 'Price or stock mismatch % % %',x.id,mode,t; END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  SELECT count(*) INTO n FROM jsonb_object_keys(pr||pr0) k WHERE pr->k IS DISTINCT FROM pr0->k AND NOT plan @> jsonb_build_array(jsonb_build_object('id',k));
  IF n<>0 THEN RAISE EXCEPTION 'Other products changed'; END IF;
  SELECT count(*) INTO n FROM jsonb_object_keys((doc->'items')||(doc0->'items')) k WHERE doc->'items'->k IS DISTINCT FROM doc0->'items'->k AND NOT plan @> jsonb_build_array(jsonb_build_object('id',k));
  IF n<>0 THEN RAISE EXCEPTION 'Other overrides changed'; END IF;
END $straw$;
