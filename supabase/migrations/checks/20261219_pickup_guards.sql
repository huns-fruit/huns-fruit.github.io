-- 단구점 소매 주문에서 일요일 배달을 막는 서버 조건과 대기 전환 조건 확인.
select n.nspname as schema_name,p.proname,
 array(select btrim(l) from regexp_split_to_table(p.prosrc,E'\n') l where l ~* 'isodow|extract\(dow|일요일|sunday|weekend|배송일|배달일|토요일|order_guard|is_closed\(|line_price\(|delivery_date|slot_allowed|dayofweek|배달.*쉬|배달.*불가|pickupOnly|slot.*none|monday|배달.*마감' limit 14) as checks
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','retail_private','purchase_wait') and p.prokind='f'
and (p.proname in ('place_order','order_guard','line_price') or
 p.oid in (select tgfoid from pg_trigger where tgrelid='public.retail_orders'::regclass and not tgisinternal)
 or (p.proname !~ 'business|parcel' and p.prosrc ~* '일요일|isodow|sunday|weekend|monday|extract\(dow'))
order by 1,2;
