-- 시험 전용: 2026-12-26 운영 함수 사본 (읽기만 해서 옮김)
CREATE OR REPLACE FUNCTION retail_private.available(item jsonb, kst timestamp without time zone, sale_date date)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select (not coalesce((item->>'startsOnSale')::boolean, false) or kst::date >= sale_date)
    and (not coalesce((item->>'endsOnSale')::boolean, false) or kst::date < sale_date)
    and not (coalesce(item->>'sundayHidden','false') = 'true' and extract(isodow from kst) = 7 and kst::time < time '21:00') and coalesce(kst::date >= (item->>'startsOnDate')::date, true)
    and coalesce(kst::date <= (item->>'endsOnDate')::date, true)
    and coalesce(kst < (item->>'availTo')::timestamp, true)
    and coalesce(kst >= (item->>'retailAvailableFrom')::timestamp, true)
    and not coalesce(kst >= (item->>'retailHiddenFrom')::timestamp and kst < (item->>'retailHiddenUntil')::timestamp, false)
$function$
;

CREATE OR REPLACE FUNCTION retail_private.line_price(product_id text, option_index integer, mode text, overrides jsonb, ordered_at timestamp with time zone)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  p jsonb;
  o jsonb := coalesce(overrides, '{}'::jsonb);
  opt jsonb;
  clearance jsonb;
  sale date;
  revision text;
  delivery numeric;
  candidate jsonb;
  pickup numeric;
  kst timestamp := ordered_at at time zone 'Asia/Seoul';
begin
  select products->product_id, sale_date, price_revision into p, sale, revision
  from retail_private.price_catalog where singleton;
  if p is null or not retail_private.available(p, kst, sale) then return null; end if;
  if mode = 'delivery' and (p->'pickupOnly' = 'true'::jsonb or o->'pickupOnly' = 'true'::jsonb) then return null; end if;
  clearance := p->'clearance';
  if p ? 'opts' then
    if option_index is null or option_index < 0 then return null; end if;
    opt := p->'opts'->option_index;
    if opt is null or not retail_private.available(opt, kst, sale) then return null; end if;
    delivery := (opt->>'price')::numeric;
    candidate := o->'opts'->option_index;
    if o->>'priceRevision' = revision and jsonb_typeof(candidate) = 'number' and candidate::numeric > 0 then
      delivery := candidate::numeric;
    end if;
    candidate := o->'pickupOpts'->option_index;
  else
    if coalesce(option_index, 0) <> 0 then return null; end if;
    if kst >= (clearance->>'from')::timestamp and kst < (clearance->>'to')::timestamp then
      if mode = 'delivery' and clearance->'pickupOnly' = 'true'::jsonb then return null; end if;
      return (clearance->>'price')::numeric;
    end if;
    delivery := (p->>'price')::numeric;
    candidate := o->'price';
    if jsonb_typeof(candidate) = 'number' then
      if o->'priceExplicit' = 'true'::jsonb and candidate::numeric > 0 then
        delivery := candidate::numeric;
      elsif exists (select from jsonb_array_elements(coalesce(p->'supersede'->'was', '[]'::jsonb)) old(value) where old.value = candidate) then
        delivery := (p->'supersede'->>'price')::numeric;
      elsif o->>'priceRevision' = revision and candidate::numeric > 0 then
        delivery := candidate::numeric;
      end if;
    end if;
    candidate := o->'pickup';
  end if;
  if mode = 'pickup' and jsonb_typeof(candidate) in ('number','string')
     and (candidate #>> '{}') ~ '^[[:space:]]*[0-9]+([.][0-9]+)?[[:space:]]*$' then
    pickup := round((candidate #>> '{}')::numeric);
    if pickup > 0 and pickup < delivery then return pickup; end if;
  end if;
  return delivery;
end;
$function$
;

CREATE OR REPLACE FUNCTION retail_private.business_delivery_date(p_kst timestamp without time zone)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN extract(dow FROM p_kst) = 0 AND p_kst::time < time '21:00' THEN NULL
    WHEN extract(dow FROM p_kst) = 6 AND p_kst::time >= time '07:00' THEN NULL
    WHEN p_kst::time >= time '18:00' AND p_kst::time < time '21:00' THEN NULL
    WHEN p_kst::time >= time '07:00' THEN p_kst::date + 1
    ELSE p_kst::date
  END
$function$
;

CREATE OR REPLACE FUNCTION public.place_order(p_order jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  s        sec_settings;
  v_ip     text := sec_client_ip();
  v_ua     text := sec_user_agent();
  v_no     text;
  v_phone  text;
  v_name   text;
  v_total  bigint;
  v_sub    bigint;
  v_items  jsonb;
  v_sig    text;
  v_flags  text[] := '{}';
  v_reason text;
  v_cnt    int;
  v_last   timestamptz;
  v_exist  jsonb;
  v_data   jsonb;
  v_now    timestamptz := clock_timestamp();
  v_ms     bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_sum    bigint := 0;
  v_cat    jsonb;
  v_catalog_updated_text text;
  v_catalog_updated_ms bigint;
  v_patch  jsonb := '{}'::jsonb;
  it       jsonb;
  v_q      int;
  v_p      bigint;
  v_cp     numeric;
  v_price_at timestamptz;
  v_st     numeric;
  v_notified boolean := false;
  v_hadong_qty bigint;
  v_seogwipo_new bigint;
  v_seogwipo_past bigint;
  v_biz_day date;
  v_biz_key text;
  v_biz_label text;
  c_msg_block constant text := '죄송해요, 이 번호로는 온라인 주문을 받을 수 없어요. 가게(033-765-1531)로 문의해 주세요.';
begin
  select * into s from sec_settings where id = 1;

  -- 4-1. 형식 확인 (이상한 요청도 기록은 남긴다)
  if jsonb_typeof(p_order) is distinct from 'object' then
    perform sec_log('fail', '주문 형식 오류', null, null, null, v_ip, v_ua, null);
    return jsonb_build_object('ok', false, 'code', 'invalid', 'msg', '주문 내용을 읽을 수 없어요. 다시 시도해 주세요.');
  end if;
  v_no    := left(p_order->>'no', 40);
  v_phone := sec_digits(p_order->>'phone');
  v_name  := left(btrim(coalesce(p_order->>'name', '')), 40);
  v_items := p_order->'items';
  begin
    v_total := round((p_order->>'total')::numeric);
    v_sub   := round(coalesce(p_order->>'sub', p_order->>'total')::numeric);
  exception when others then v_total := null;
  end;

  v_reason := case
    when v_no is null or v_no !~ '^HN[0-9]{8}-[0-9]{6}$' then '주문번호 형식 오류'
    when length(v_phone) not between 9 and 11 then '전화번호 형식 오류'
    when v_name = '' then '이름 없음'
    when jsonb_typeof(v_items) is distinct from 'array' then '상품 목록 오류'
    when jsonb_array_length(v_items) not between 1 and 80 then '상품 목록 오류'
    when v_sub is null or v_sub < 0 or v_total is null or v_total < 0 or v_total > 10000000 then '금액 오류'
    when coalesce(p_order->>'mode', '') not in ('delivery', 'pickup') then '주문 방식 오류'
  end;
  if v_reason is null then
    for it in select * from jsonb_array_elements(v_items) loop
      begin
        v_q := (it->>'qty')::int;
        v_p := round((it->>'price')::numeric);
      exception when others then v_q := null;
      end;
      if v_q is null or v_q < 1 or v_q > 999 or v_p is null or v_p < 0 or v_p > 10000000 or coalesce(it->>'pid', '') = '' then
        v_reason := '상품 수량·가격 오류'; exit;
      end if;
      v_sum := v_sum + v_q * v_p;
    end loop;
  end if;
  if v_reason is null and (v_sum <> v_sub or v_total <> v_sub) then
    v_reason := '금액 오류';
  end if;
  if v_reason is not null then
    perform sec_log('fail', v_reason, v_no, v_name, v_phone, v_ip, v_ua, v_total);
    return jsonb_build_object('ok', false, 'code', 'invalid', 'msg', '주문 내용을 확인해 주세요. (' || v_reason || ')');
  end if;

  -- 주문 내용 지문: 방식 + 상품·옵션·수량(정렬) + 금액
  select md5((p_order->>'mode') || '|' || v_total || '|' ||
             coalesce(string_agg((e->>'pid') || ':' || coalesce(e->>'oi', '') || ':' || (e->>'qty'), ',' order by e->>'pid', e->>'oi'), ''))
    into v_sig from jsonb_array_elements(v_items) e;

  -- 4-2. 동시 요청 잠금: 같은 번호·같은 IP 의 주문은 한 줄로 세워 처리한다 (트랜잭션 끝에 풀림).
  --      항상 번호 → IP 순서로 잡아 서로 기다리다 멈추는 일이 없게 한다.
  perform pg_advisory_xact_lock(hashtextextended('order-phone:' || v_phone, 0));
  if v_ip is not null then
    perform pg_advisory_xact_lock(hashtextextended('order-ip:' || v_ip, 0));
  end if;

  -- 4-3. 재시도: 같은 주문번호가 이미 들어가 있으면 새로 세지 않고 '이미 접수됨'
  select data into v_exist from retail_orders where id = v_no;
  if found then
    if sec_digits(v_exist->>'phone') = v_phone then
      perform sec_log('retry', '재시도 (이미 접수된 주문)', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      -- 첫 요청의 응답만 끊긴 경우: 서버 알림을 쓰지 않는 설정이면 손님 화면이 알림을 보내야 사장님이 놓치지 않는다
      return jsonb_build_object('ok', true, 'code', 'retry', 'no', v_no,
        'deliveryDate', v_exist->>'deliveryDate', 'slot', v_exist->>'slot', 'slotLabel', v_exist->>'slotLabel',
        'notified', s.notify_topic is not null and s.notify_topic ~ '^[A-Za-z0-9_-]{8,64}$'
                    and to_regproc('net.http_post') is not null);
    end if;
    perform sec_log('fail', '주문번호 충돌', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
    return jsonb_build_object('ok', false, 'code', 'conflict', 'msg', '주문번호가 겹쳤어요. 다시 눌러 주세요.');
  end if;


  -- Cleaning day: refuse only new same-day delivery after the 07:00 cutoff.
  IF (p_order->>'mode' = 'delivery' AND (statement_timestamp() AT TIME ZONE 'Asia/Seoul')::date = DATE '2026-12-15' AND (statement_timestamp() AT TIME ZONE 'Asia/Seoul')::time >= TIME '07:00' AND (COALESCE(p_order->>'deliveryDate','') = '2026-12-15' OR COALESCE(p_order->>'slot','') IN ('today_pm','today_am','business_today_pm') OR (COALESCE(p_order->>'deliveryDate','') = '' AND COALESCE(p_order->>'slot','') NOT IN ('tomorrow_am','dayafter_am','monday_am','business_next_pm')))) THEN
    RETURN jsonb_build_object('ok',false,'code','delivery_closed','msg','오늘(12월 15일) 배달 접수는 마감됐어요. 내일 배달을 선택하거나 매장 포장을 이용해 주세요.');
  END IF;

  -- Check configured names for new orders only, after idempotent retry.
  if exists (select 1 from retail_private.retail_order_blocked_names b where b.name = v_name) then
    return jsonb_build_object('ok', false, 'code', 'blocked', 'msg', '죄송해요, 이 주문은 온라인으로 접수할 수 없어요.');
  end if;

  -- One Hadong event set per normalized phone, including already accepted event orders.
  -- The order's normal per-phone lock is already held; retries have already returned.
  SELECT coalesce(sum((e->>'qty')::int),0)
    INTO v_hadong_qty
    FROM jsonb_array_elements(v_items) AS e
    WHERE e->>'pid' = 'strawberry-hadong-3x4-2pack-1206';
  IF v_hadong_qty > 0 AND
    (v_hadong_qty > 1 OR EXISTS (
      SELECT 1 FROM public.retail_orders AS ro
       WHERE ro.created_at >= timestamptz '2026-12-05 21:00:00+09'
         AND ro.status NOT IN ('canceled','cancelled')
         AND public.sec_digits(ro.data->>'phone') = v_phone
         AND (ro.data->'items') @> '[{"pid":"strawberry-hadong-3x4-2pack-1206"}]'::jsonb
    )) THEN
    RETURN jsonb_build_object('ok',false,'code','hadong_one_set','msg',
      '하동딸기 2팩 10,000원 특가는 휴대폰 번호당 1세트만 주문할 수 있어요. 장바구니의 수량을 확인해 주세요.');
  END IF;


  -- 5 kg Seogwipo 2L: at most two boxes per normalized phone during this listing.
  -- Existing order retries return above; the existing per-phone lock serializes distinct orders.
  SELECT coalesce(sum((e->>'qty')::int), 0) INTO v_seogwipo_new
    FROM jsonb_array_elements(v_items) AS e WHERE e->>'pid' = 'tangerine-seogwipo-2l-1206';
  IF v_seogwipo_new > 0 THEN
    SELECT coalesce(sum(CASE WHEN (e->>'qty') ~ '^[0-9]{1,3}$' THEN (e->>'qty')::int ELSE 0 END), 0)
      INTO v_seogwipo_past
      FROM public.retail_orders AS ro
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(ro.data->'items')='array' THEN ro.data->'items' ELSE '[]'::jsonb END) AS e
      WHERE ro.created_at >= timestamptz '2026-12-06 20:00:00+09'
        AND ro.status NOT IN ('canceled','cancelled')
        AND public.sec_digits(ro.data->>'phone') = v_phone
        AND (ro.data->'items') @> '[{"pid":"tangerine-seogwipo-2l-1206"}]'::jsonb
        AND e->>'pid' = 'tangerine-seogwipo-2l-1206';
    IF v_seogwipo_new + v_seogwipo_past > 2 THEN
      RETURN jsonb_build_object('ok',false,'code','seogwipo_2l_limit','msg','서귀포 감귤 B급 2L는 휴대폰 번호당 2박스까지만 주문할 수 있어요.');
    END IF;
  END IF;

  -- Chungju strawberry two-pack promotion limit; the per-phone lock is already held.
  if v_now < timestamptz '2026-12-09 00:00:00+09'
     and v_now >= timestamptz '2026-12-07 00:00:00+09'
     and v_items @> '[{"pid":"strawberry-chungju-4x6-1203"}]'::jsonb then
    if (select coalesce(sum((e->>'qty')::int),0)
        from jsonb_array_elements(v_items) as e
        where e->>'pid' = 'strawberry-chungju-4x6-1203')
       + (select coalesce(sum(case when e->>'qty' ~ '^[0-9]{1,3}$' then (e->>'qty')::int else 0 end),0)
          from public.retail_orders ro
          cross join lateral jsonb_array_elements(case when jsonb_typeof(ro.data->'items')='array' then ro.data->'items' else '[]'::jsonb end) as e
          where ro.created_at >= timestamptz '2026-12-07 00:00:00+09'
            and ro.status not in ('canceled','cancelled')
            and public.sec_digits(ro.data->>'phone') = v_phone
            and ro.data->'items' @> '[{"pid":"strawberry-chungju-4x6-1203"}]'::jsonb
            and e->>'pid' = 'strawberry-chungju-4x6-1203'
            and e->>'price' = '6000') > 2 then
      return jsonb_build_object('ok',false,'code','chungju_two_pack_limit','msg','충주 1단 딸기 행사는 휴대폰 번호당 최대 2팩까지 주문할 수 있어요.');
    end if;
  end if;

  -- 4-4. 차단·횟수 제한 (보안 기능이 꺼져 있으면 건너뛰고 기록만)
  if s.enabled then
    v_reason := sec_phone_blocked(v_phone);
    if v_reason is not null then
      perform sec_log('blocked', '차단 번호: ' || v_reason, v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'blocked_phone', 'msg', c_msg_block);
    end if;
    if v_ip is not null then
      select coalesce(reason, '차단된 IP') into v_reason from sec_blocked_ips where ip = v_ip;
      if found then
        perform sec_log('blocked', '차단 IP: ' || v_reason, v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
        return jsonb_build_object('ok', false, 'code', 'blocked_ip', 'msg', c_msg_block);
      end if;
    end if;

    select max(at) into v_last from order_security_log
     where kind = 'order' and result = 'ok' and phone = v_phone and at > v_now - make_interval(secs => s.phone_gap_sec);
    if v_last is not null then
      perform sec_log('blocked', s.phone_gap_sec || '초 이내 연속 주문', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'too_fast',
        'msg', '방금 이 번호로 주문이 접수됐어요. ' || s.phone_gap_sec || '초 뒤에 다시 주문해 주세요.');
    end if;

    if s.dup_window_min > 0 and exists (
      select 1 from order_security_log
       where kind = 'order' and result = 'ok' and phone = v_phone and sig = v_sig
         and at > v_now - make_interval(mins => s.dup_window_min)) then
      perform sec_log('blocked', '같은 주문 중복', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'duplicate',
        'msg', '같은 내용의 주문이 이미 접수됐어요. 주문 내역을 확인해 주세요. 더 주문하시려면 가게로 전화 주세요.');
    end if;

    select count(*) into v_cnt from order_security_log
     where kind = 'order' and result = 'ok' and phone = v_phone and at > v_now - make_interval(mins => s.phone_window_min);
    if v_cnt >= s.phone_max then
      perform sec_log('blocked', s.phone_window_min || '분 ' || s.phone_max || '회 초과', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'too_many',
        'msg', '짧은 시간에 주문이 많아 잠시 막혔어요. 잠시 뒤 다시 주문하시거나 가게(033-765-1531)로 전화 주세요.');
    end if;

    if v_ip is not null and s.ip_mode <> 'off' then
      select count(*) into v_cnt from order_security_log
       where kind = 'order' and result = 'ok' and ip = v_ip and at > v_now - make_interval(mins => s.ip_window_min);
      if v_cnt >= s.ip_max then
        if s.ip_mode = 'block' then
          perform sec_log('blocked', '같은 IP ' || s.ip_window_min || '분 ' || s.ip_max || '회 초과', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
          return jsonb_build_object('ok', false, 'code', 'too_many',
            'msg', '짧은 시간에 주문이 많아 잠시 막혔어요. 잠시 뒤 다시 주문하시거나 가게(033-765-1531)로 전화 주세요.');
        end if;
        v_flags := array_append(v_flags, 'ip_many');
      end if;
    end if;
  end if;

  if p_order->>'mode' = 'delivery' and (clock_timestamp() at time zone 'Asia/Seoul')::date = date '2026-12-08' and (clock_timestamp() at time zone 'Asia/Seoul')::time < time '21:00' then
    perform sec_log('blocked', '배달 주문 폭주로 접수 마감', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
    return jsonb_build_object('ok', false, 'code', 'delivery_closed', 'msg', '배달 주문 폭주로 오늘 배달 접수를 마감했어요. 매장 픽업은 가능합니다.');
  end if;

  IF p_order->>'mode' = 'delivery' AND
    (p_order->>'zone' = 'business' OR normalize(coalesce(p_order->>'addr',''), NFKC) ~ '(기업도시|신지정로|가곡로|샘마루길|능마루길)') THEN
    v_biz_day := retail_private.business_delivery_date(v_now AT TIME ZONE 'Asia/Seoul');
    IF v_biz_day IS NULL THEN
      RETURN jsonb_build_object('ok',false,'code','business_schedule','msg','지금은 기업도시 배달 주문을 받지 않아요. 배달 안내를 확인해 주세요.');
    END IF;
    IF v_biz_day::text IS DISTINCT FROM p_order->>'deliveryDate' OR p_order->>'zone' IS DISTINCT FROM 'business' THEN
      RETURN jsonb_build_object('ok',false,'code','business_schedule','msg','기업도시 배달 일정을 확인해 주세요. 날짜가 바뀌었거나 화면이 오래 열려 있었다면 새로고침 후 이용해 주세요.');
    END IF;
    IF v_total < 50000 THEN
      RETURN jsonb_build_object('ok',false,'code','business_schedule','msg','기업도시 배달은 50,000원부터 가능합니다.');
    END IF;
    v_biz_key := CASE WHEN v_biz_day = (v_now AT TIME ZONE 'Asia/Seoul')::date THEN 'business_today_pm' ELSE 'business_next_pm' END;
    v_biz_label := to_char(v_biz_day,'FMMM/FMDD') || '(' || substr('일월화수목금토', extract(dow from v_biz_day)::int + 1,1) || ') 오후 · 기업도시';
  END IF;

  -- 4-5. 금액·가격·재고 점검 (1단계: 막지 않고 '의심' 표시만)
  select value into v_cat from public.app_state where key = 'retail_catalog' for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'error', 'msg', '상품 정보를 확인할 수 없어요.');
  end if;
  v_price_at := clock_timestamp();
  -- The catalog row is locked; validate against the same snapshot used for stock.
  for it in select value from jsonb_array_elements(v_items) loop
    if coalesce(it->>'oi', '') !~ '^[0-9]{0,6}$' then
      v_cp := null;
    else
      v_cp := retail_private.line_price(it->>'pid', nullif(it->>'oi', '')::integer,
        p_order->>'mode', v_cat->'items'->(it->>'pid'), v_price_at);
    end if;
    if v_cp is null or (it->>'price')::numeric <> v_cp then
      perform sec_log('fail', '상품 가격 또는 판매 조건 변경', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'price_changed', 'msg', '상품 가격이나 판매 조건이 바뀌었어요. 장바구니를 확인해 주세요.');
    end if;
  end loop;

  if p_order->>'mode' = 'pickup' and v_total < 20000 then
    return jsonb_build_object('ok', false, 'code', 'pickup_minimum', 'msg',
      '온라인 포장은 20,000원부터 가능해요. 그 미만은 매장에 오셔서 바로 구매하실 수 있어요.');
  end if;

  -- Lock the catalog before reading stock. Aggregate quantities across options.
  for it in
    select jsonb_build_object('pid', e->>'pid', 'qty', sum((e->>'qty')::int))
    from jsonb_array_elements(v_items) e
    group by e->>'pid'
  loop
    -- daepa_limit_1222
    if it->>'pid' = 'daepa' and (it->>'qty')::int > 1
      and v_price_at >= timestamptz '2026-12-22 21:00+09'
      and v_price_at < timestamptz '2026-12-23 00:00+09'
      and retail_private.line_price('daepa',0,p_order->>'mode',v_cat->'items'->'daepa',v_price_at)=1500 then
      return jsonb_build_object('ok',false,'code','stock_short','msg','행사 대파는 한 주문에 1단만 구매할 수 있어요.');
    end if;
    v_st := null;
    if jsonb_typeof(v_cat->'items'->(it->>'pid')->'stock') = 'number' then
      v_st := (v_cat->'items'->(it->>'pid')->>'stock')::numeric;
    end if;
    if v_cat->'items'->(it->>'pid')->'soldout' = 'true'::jsonb
       or (v_st is not null and (it->>'qty')::int > v_st) then
      perform sec_log('fail', '재고 부족', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'stock_short', 'msg', '품절되었거나 남은 수량이 부족해요. 장바구니를 확인해 주세요.');
    end if;
    if v_st is not null then
      v_patch := v_patch || jsonb_build_object(it->>'pid', v_st - (it->>'qty')::int);
    end if;
  end loop;

  -- 4-6. 주문 저장 — 입금·상태·시각은 서버가 정한다. 실패해도 위의 기록은 남도록 이 부분만 따로 되돌린다.
  v_data := (p_order - 'stockHint' - 'secFlags' - 'paid' - 'paidAt' - 'paidBy' - 'printReq' - 'cancelReason' - 'cancelAt' - 'prevStatus' - 'keepLocal')
            || jsonb_build_object('no', v_no, 'phone', p_order->>'phone', 'name', v_name, 'total', v_total,
                                  'sub', v_sub, 'items', (select jsonb_agg(line || jsonb_build_object('sum', (line->>'price')::numeric * (line->>'qty')::integer) order by n)
                                    from jsonb_array_elements(v_items) with ordinality as items(line, n)),
                                  'status', 'received', 'statusAt', v_ms, 'at', v_ms, 'paid', false,
                                  'serverAt', v_now);
  IF v_biz_day IS NOT NULL THEN
    v_data := v_data || jsonb_build_object('deliveryDate',v_biz_day,'slot',v_biz_key,'slotLabel',v_biz_label,'eta',v_biz_label,'zone','business');
  END IF;
  if array_length(v_flags, 1) > 0 then v_data := v_data || jsonb_build_object('secFlags', to_jsonb(v_flags)); end if;
  perform set_config('huns.place_order', '1', true);   -- 아래 트리거가 '예전 화면 주문'으로 착각하지 않게
  begin
    insert into retail_orders(id, data, status, created_at, updated_at)
    values (v_no, v_data, 'received', v_now, v_now);
    -- 재고: 서버에 수량이 있는 상품만 서버 값에서 줄인다 (손님이 보낸 숫자는 쓰지 않는다)
    if v_patch <> '{}'::jsonb then
      v_catalog_updated_text := v_cat->>'updatedAt';
      v_catalog_updated_ms := case
        when v_catalog_updated_text ~ '^[0-9]{1,16}$'
          then v_catalog_updated_text::bigint
        when v_catalog_updated_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$'
          and pg_catalog.pg_input_is_valid(v_catalog_updated_text, 'timestamp with time zone')
          then (extract(epoch from v_catalog_updated_text::timestamptz) * 1000)::bigint
        else null
      end;
      if v_catalog_updated_ms is null and v_catalog_updated_text is not null then
        raise log 'place_order: invalid retail catalog updatedAt; using server time';
      end if;
      update app_state a
         set value = jsonb_set(
               jsonb_set(a.value, '{items}',
                 coalesce(a.value->'items', '{}'::jsonb) || (
                   select coalesce(jsonb_object_agg(k, coalesce(a.value->'items'->k, '{}'::jsonb) || jsonb_build_object('stock', v)), '{}'::jsonb)
                   from jsonb_each(v_patch) as p(k, v))),
               '{updatedAt}', to_jsonb(greatest(v_ms, coalesce(v_catalog_updated_ms + 1, v_ms)))),
             updated_at = v_now
       where a.key = 'retail_catalog';
    end if;
  exception
    when unique_violation then
      perform sec_log('fail', '주문번호 충돌(동시)', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'conflict', 'msg', '주문번호가 겹쳤어요. 다시 눌러 주세요.');
    when others then
      if sqlstate = 'P0001' and sqlerrm = 'purchase_wait_delivery_capacity' then
        perform sec_log('blocked', '배달 한도 초과', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
        return jsonb_build_object('ok', false, 'code', 'delivery_capacity', 'msg', '해당 날짜 배달이 마감됐어요');
      end if;
      perform sec_log('fail', '저장 실패: ' || left(sqlerrm, 200), v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig, v_flags);
      return jsonb_build_object('ok', false, 'code', 'error', 'msg', '주문을 저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.');
  end;

  -- 4-7. 사장님 폰 알림 (pg_net 과 알림 주제가 있을 때만. 실패해도 주문은 그대로)
  if s.notify_topic is not null and s.notify_topic ~ '^[A-Za-z0-9_-]{8,64}$'
     and to_regproc('net.http_post') is not null then
    begin
      -- ntfy 는 JSON 으로 보낼 때 주제 주소가 아니라 https://ntfy.sh/ 로 보내고 topic 을 본문에 넣는다
      execute 'select net.http_post(url := $1, body := $2, headers := $3)'
        using 'https://ntfy.sh/',
              jsonb_build_object('topic', s.notify_topic, 'title', '훈이네 단구점 새 주문', 'priority', 4,
                                 'tags', jsonb_build_array('bell', 'strawberry'),
                                 'message', '새 주문이 접수됐어요. 사장님 페이지에서 확인해 주세요.'),
              jsonb_build_object('Content-Type', 'application/json');
      v_notified := true;
    exception when others then v_notified := false;
    end;
  end if;

  perform sec_log('ok', case when array_length(v_flags, 1) > 0 then '접수 (확인 필요)' else '접수' end,
                  v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig, v_flags);
  return jsonb_build_object('ok', true, 'code', 'ok', 'no', v_no, 'notified', v_notified, 'deliveryDate',v_biz_day,'slot',v_biz_key,'slotLabel',v_biz_label, 'flags', to_jsonb(v_flags));
end $function$
;
