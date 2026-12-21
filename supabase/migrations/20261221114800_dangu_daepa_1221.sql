-- 단구점 일반 소매 주문 전용. 결제 검증 시각과 같은 시각, 합산 수량을 사용.
do $limit$
declare
 src text:=pg_get_functiondef('public.place_order(jsonb)'::regprocedure);
 marker constant text:='    v_st := null;';
 guard constant text:=$rule$    -- daepa_limit_1221
    if it->>'pid' = 'daepa' and (it->>'qty')::int > 1
      and v_price_at >= timestamptz '2026-12-21 21:00+09'
      and v_price_at < timestamptz '2026-12-22 00:00+09'
      and retail_private.line_price('daepa',0,p_order->>'mode',v_cat->'items'->'daepa',v_price_at)=1500 then
      return jsonb_build_object('ok',false,'code','stock_short','msg','행사 대파는 한 주문에 1단만 구매할 수 있어요.');
    end if;
$rule$;
 failed int;
begin
 if strpos(src,'daepa_limit_1221')<>0 or strpos(src,'v_price_at := clock_timestamp();')=0
 or strpos(src,$match$select jsonb_build_object('pid', e->>'pid', 'qty', sum((e->>'qty')::int))$match$)=0
 or length(src)-length(replace(src,marker,''))<>length(marker)
 then raise exception 'Unexpected stock validation';end if;
 -- 주문 생성 없이 삽입할 조건 자체를 모의 행으로 검증한다.
 execute $test$
 with cases as (
  select jsonb_build_object('pid',pid,'qty',qty) it, jsonb_build_object('mode',channel) p_order,
         value v_cat, ts v_price_at, (active and pid='daepa' and qty>1) expected
  from public.app_state cross join unnest(array['delivery','pickup']) channel
  cross join unnest(array['daepa','buchu']) pid cross join unnest(array[1,2]) qty
  cross join (values (timestamptz '2026-12-21 20:59:59+09',false),
   (timestamptz '2026-12-21 21:00+09',true),(timestamptz '2026-12-21 23:59:59+09',true),
   (timestamptz '2026-12-22 00:00+09',false)) times(ts,active)
  where key='retail_catalog'
 )
 select 32-count(*) from cases where expected is not distinct from (
 $test$ || split_part(split_part(guard,'    if ',2),' then',1) || ')'
 into failed;
 if failed<>0 then raise exception 'Daepa boundary tests failed: %',failed; end if;
 execute replace(src,marker,guard||marker);
end $limit$;
