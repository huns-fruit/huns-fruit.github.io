-- Deploy after confirming tracked inventory is represented in the server catalog.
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
  v_patch  jsonb := '{}'::jsonb;
  it       jsonb;
  v_q      int;
  v_p      bigint;
  v_cp     numeric;
  v_st     numeric;
  v_notified boolean := false;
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
  if v_reason is null and (v_sum <> v_sub or v_total > v_sub) then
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
        'notified', s.notify_topic is not null and s.notify_topic ~ '^[A-Za-z0-9_-]{8,64}$'
                    and to_regproc('net.http_post') is not null);
    end if;
    perform sec_log('fail', '주문번호 충돌', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
    return jsonb_build_object('ok', false, 'code', 'conflict', 'msg', '주문번호가 겹쳤어요. 다시 눌러 주세요.');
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

  -- 4-5. 금액·가격·재고 점검 (1단계: 막지 않고 '의심' 표시만)
  select value into v_cat from public.app_state where key = 'retail_catalog' for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'error', 'msg', '상품 정보를 확인할 수 없어요.');
  end if;
  if s.price_mode <> 'off' then
    if v_sum <> v_sub then v_flags := array_append(v_flags, 'sum_mismatch'); end if;           -- 상품 합계 ≠ 소계
    if v_total > v_sub then v_flags := array_append(v_flags, 'total_over_sub'); end if;
    for it in select * from jsonb_array_elements(v_items) loop
      -- 사장님이 정한 가격(옵션 없는 상품)보다 절반 넘게 싼 줄
      if coalesce(it->>'oi', '') in ('', 'null', '0') and jsonb_typeof(v_cat->'items'->(it->>'pid')->'price') = 'number' then
        v_cp := (v_cat->'items'->(it->>'pid')->>'price')::numeric;
        if (it->>'price')::numeric < v_cp * 0.5 then
          v_flags := array_append(v_flags, 'price_low:' || (it->>'pid')); end if;
      end if;
    end loop;
  end if;

  -- Lock the catalog before reading stock. Aggregate quantities across options.
  for it in
    select jsonb_build_object('pid', e->>'pid', 'qty', sum((e->>'qty')::int))
    from jsonb_array_elements(v_items) e
    group by e->>'pid'
  loop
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
                                  'status', 'received', 'statusAt', v_ms, 'at', v_ms, 'paid', false,
                                  'serverAt', v_now);
  if array_length(v_flags, 1) > 0 then v_data := v_data || jsonb_build_object('secFlags', to_jsonb(v_flags)); end if;
  perform set_config('huns.place_order', '1', true);   -- 아래 트리거가 '예전 화면 주문'으로 착각하지 않게
  begin
    insert into retail_orders(id, data, status, created_at, updated_at)
    values (v_no, v_data, 'received', v_now, v_now);
    -- 재고: 서버에 수량이 있는 상품만 서버 값에서 줄인다 (손님이 보낸 숫자는 쓰지 않는다)
    if v_patch <> '{}'::jsonb then
      update app_state a
         set value = jsonb_set(
               jsonb_set(a.value, '{items}',
                 coalesce(a.value->'items', '{}'::jsonb) || (
                   select coalesce(jsonb_object_agg(k, coalesce(a.value->'items'->k, '{}'::jsonb) || jsonb_build_object('stock', v)), '{}'::jsonb)
                   from jsonb_each(v_patch) as p(k, v))),
               '{updatedAt}', to_jsonb(greatest(v_ms, coalesce((a.value->>'updatedAt')::bigint, 0) + 1))),
             updated_at = v_now
       where a.key = 'retail_catalog';
    end if;
  exception
    when unique_violation then
      perform sec_log('fail', '주문번호 충돌(동시)', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'conflict', 'msg', '주문번호가 겹쳤어요. 다시 눌러 주세요.');
    when others then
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
  return jsonb_build_object('ok', true, 'code', 'ok', 'no', v_no, 'notified', v_notified, 'flags', to_jsonb(v_flags));
end $function$
;
revoke execute on function public.decrement_catalog_stock(jsonb) from public, anon, authenticated;
revoke insert on public.retail_orders from anon;
