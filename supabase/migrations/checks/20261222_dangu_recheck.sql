-- 12/22 단구점 주문 개방 예약, 가격 검증기, 가상의 구매대기 품목 확인. 주문/대기 신청을 만들지 않는다.
with t as (select timestamptz '2026-12-22 21:00+09' ts),
 samples as (select jsonb_agg(jsonb_build_object('pid',k,'oi',0,'qty',1)) lines
  from unnest(array['strawberry-schi-500-1220','strawberry-nonsan-35-1220','strawberry-chungju-35-1222',
   'strawberry-schi-stock-1222','tangerine-seogwipo-s','tangerine-seogwipo-m','pear-chuhwang-10-1222',
   'lettuce-case-1204','sangchu-2kg-1202','daepa']) k),
 quotes as (select mo, jsonb_object_agg(li->>'pid',jsonb_build_array(li->'price',li->'stock',li->'available')) checks
  from t cross join samples cross join public.app_state cross join unnest(array['delivery','pickup']) mo
  cross join lateral jsonb_array_elements(purchase_wait.quote(lines,mo,value,ts)) li
  where key='retail_catalog' group by mo)
select jsonb_build_object(
 'price_check',strpos(pg_get_functiondef('public.place_order(jsonb)'::regprocedure),'daepa_limit_1222')>0,
 'opening',(select jsonb_agg(jsonb_build_array(jobname,schedule,active,
   strpos(command,'2026-12-22 21:00:00+09')>0,strpos(command,'2026-12-23 00:00:00+09')>0))
   from cron.job where jobname='dangu-open-20261222-2100'),
 'released',(select count(*) from purchase_wait.release where day=date '2026-12-22'),
 'wait_simulation',(select jsonb_object_agg(mo,checks) from quotes),
 'normal_order_rpc',has_function_privilege('anon','public.place_order(jsonb)','EXECUTE'),
 'release_settings_ok',not exists(select from purchase_wait.settings s cross join t where s.starts_on>date '2026-12-22' or s.push_enabled or s.pause_until>ts),
 'server_only', (select products->'strawberry-yuntaek-3x4-1209' from retail_private.price_catalog where singleton)
) result;
