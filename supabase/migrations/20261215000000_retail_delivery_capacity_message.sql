-- Keep the existing order and stock transaction. Map only the capacity rejection.
do $migration$
declare
  entrypoint regprocedure;
  definition text;
  marker constant text := '      perform sec_log(''fail'', ''저장 실패: '' || left(sqlerrm, 200),';
  handler constant text := $handler$      if sqlstate = 'P0001' and sqlerrm = 'purchase_wait_delivery_capacity' then
        perform sec_log('blocked', '배달 한도 초과', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
        return jsonb_build_object('ok', false, 'code', 'delivery_capacity', 'msg', '해당 날짜 배달이 마감됐어요');
      end if;
$handler$;
begin
  foreach entrypoint in array array['public.place_order(jsonb)'::regprocedure,
                                    'public.place_business_order(jsonb)'::regprocedure] loop
    definition := pg_get_functiondef(entrypoint);
    if (length(definition)-length(replace(definition,marker,'')))/length(marker) <> 1 then
      raise exception 'Unexpected order error handler: %', entrypoint;
    end if;
    execute replace(definition,marker,handler||marker);
  end loop;
end
$migration$;
