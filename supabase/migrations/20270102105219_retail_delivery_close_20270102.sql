/* 적용 전후 확인용 조회문 (결과 제외)
SELECT now() at time zone 'Asia/Seoul' kst,(select jsonb_object_agg(zone,max_orders) from purchase_wait.delivery_capacity where delivery_day='2027-01-02') caps, (select bool_or(starts_on <= date '2027-01-02') from purchase_wait.settings) active, (select jsonb_object_agg(tgname,tgenabled) from pg_trigger where tgrelid='public.retail_orders'::regclass and not tgisinternal) triggers, (select jsonb_agg(nspname||'.'||proname) from pg_proc join pg_namespace on pg_namespace.oid=pronamespace where nspname in ('retail_private','public','purchase_wait') and (prosrc like '%delivery_capacity%' or proname ~ '(delivery|pause|closed|prepare_card|card_prepare)')) functions;

SELECT nspname,proname,pg_get_function_identity_arguments(p.oid) args, array(select trim(l) from regexp_split_to_table(prosrc,E'\n') l where l ~* 'delivery_capacity|evening_pause|delivery_closed|2026-12-08|2026-12-15|deliveryDate|v_mode.*delivery|v_kst.*12:00|12:00.*v_kst|place_order\(|closed\(|p_order.*mode|settings where starts_on|mode.*:=' limit 18) lines FROM pg_proc p JOIN pg_namespace n on n.oid=p.pronamespace WHERE nspname in ('public','purchase_wait','retail_private') and proname in ('place_order','retail_card_prepare','delivery_capacity_guard','evening_pause','evening_pause_guard','place_business_order','is_closed','retail_card_confirm');

select proname, left(prosrc,950) opening from pg_proc where pronamespace='public'::regnamespace and proname='retail_card_prepare' or pronamespace='retail_private'::regnamespace and proname='evening_pause';

select proname, pg_get_function_identity_arguments(p.oid) args, array(select trim(l) from regexp_split_to_table(prosrc,E'\n') l where l ~* 'retail_card_prepare|mode|^begin|delivery_closed|auth.role|deliveryDate|settings|return .*ready' limit 16) lines from pg_proc p where (pronamespace='public'::regnamespace and proname in ('member_card_prepare','purchase_wait_status','retail_card_prepare')) or (pronamespace='purchase_wait'::regnamespace and proname='is_closed');

select nspname,proname,pg_get_function_identity_arguments(p.oid) args from pg_proc p join pg_namespace n on n.oid=p.pronamespace where nspname in ('public','retail_private','purchase_wait') and (proname ~ 'prepare|place_|card|checkout|pause' or prosrc like '%retail_card_prepare(%') order by 1,2;

select proname, position('2026-12-08' in prosrc) pos,position('''retry''' in prosrc) retr,position('insert into retail_orders' in lower(prosrc)) ins, array(select trim(l) from regexp_split_to_table(prosrc,E'\n') l where l ~* 'service_role|auth.role\(|2026-12-08|payment.*role|v_is_card' limit 7) markers from pg_proc where pronamespace='public'::regnamespace and proname in ('place_order','place_business_order','retail_card_prepare');

select now() at time zone 'Asia/Seoul' kst,proname,position($g$if p_order->>'mode' = 'delivery' and (statement_timestamp() at time zone 'Asia/Seoul')::date = date '2027-01-02' then$g$ in prosrc)>0 as today_delivery_only,position('오늘 배달 접수는 마감됐어요' in prosrc)>0 as closed,position('''retry''' in prosrc)<position('오늘 배달 접수는 마감됐어요' in prosrc) as after_retry from pg_proc where pronamespace='public'::regnamespace and proname in ('place_order','place_business_order','retail_card_prepare');
*/

-- 1월 2일 토요일 소매몰 배달 조기 마감. 일요일과 이후 일정은 원래 규칙을 유지.
-- 기존 주문 재시도 처리 뒤, 신규 접수 전만 거절. 카드 결제창 진입 전 거절, 이미 진행 중인 결제 서버의 확정은 보존.
do $close$
declare
  f regprocedure;
  def text;
  marker text;
  patch text;
  gate constant text := $gate$if p_order->>'mode' = 'delivery' and (statement_timestamp() at time zone 'Asia/Seoul')::date = date '2027-01-02' then
    return jsonb_build_object('ready',false,'ok',false,'code','delivery_closed','msg','오늘 배달 접수는 마감됐어요. 매장 픽업은 가능합니다. 월요일 배달 예약은 일요일 밤 9시부터 받습니다.');
  end if;
  $gate$;
begin
  foreach f in array array['public.place_order(jsonb)'::regprocedure,'public.place_business_order(jsonb)'::regprocedure,'public.retail_card_prepare(jsonb)'::regprocedure] loop
    def := pg_get_functiondef(f);
    if strpos(def,gate)>0 then continue; end if;
    if f='public.retail_card_prepare(jsonb)'::regprocedure then
      marker := 'if jsonb_typeof(p_order) is distinct from ''object'' or octet_length(p_order::text)>100000';
      patch := gate;
    else
      marker := $m$if p_order->>'mode' = 'delivery' and (clock_timestamp() at time zone 'Asia/Seoul')::date = date '2026-12-08'$m$;
      patch := 'if coalesce(auth.role(),'''') <> ''service_role'' then ' || gate || 'end if; ' || chr(10);
    end if;
    if (length(def)-length(replace(def,marker,'')))<>length(marker) then raise exception 'Unexpected definition %',f; end if;
    execute replace(def,marker,patch||marker);
    if strpos(pg_get_functiondef(f),gate)=0 then raise exception 'Missing close guard %',f; end if;
  end loop;
end $close$;
