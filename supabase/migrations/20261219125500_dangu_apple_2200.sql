-- 12/19 22:00~24:00 KST, 단구점 경산 부사 3kg 1종. 가격 원본과 주문·재고는 변경하지 않는다.
do $apple$
declare
  pid constant text := 'gyeongsan-fuji-3kg-1219';
  rates jsonb;
  o jsonb;
  deal constant jsonb := '{"from":"2026-12-19 22:00","to":"2026-12-20 00:00","price":9900,"pickupOnly":true}'::jsonb;
begin
  if (clock_timestamp() at time zone 'Asia/Seoul')::date <> date '2026-12-19' then
    raise exception 'Expired event'; end if;
  select value->'items'->pid into strict o from public.app_state where key='retail_catalog' for share;
  select products into strict rates from retail_private.price_catalog
    where singleton and price_revision='20261129-retail2' for update;
  if ((rates->pid) - 'clearance') is distinct from '{"price":12800}'::jsonb
    or (rates->pid ? 'clearance' and rates->pid->'clearance' is distinct from deal)
    or o->'soldout' = 'true'::jsonb or coalesce((o->>'stock')::int,1) <= 0 then
    raise exception 'Check current Gyeongsan apple price or stock'; end if;
  update retail_private.price_catalog
    set products=jsonb_set(products,array[pid,'clearance'],deal)
    where singleton and price_revision='20261129-retail2';
  if retail_private.line_price(pid,0,'pickup',o,'2026-12-19 21:59:59+09') is distinct from 12800
    or retail_private.line_price(pid,0,'pickup',o,'2026-12-19 22:00+09') is distinct from 9900
    or retail_private.line_price(pid,0,'pickup',o,'2026-12-19 23:59:59+09') is distinct from 9900
    or retail_private.line_price(pid,0,'pickup',o,'2026-12-20 00:00+09') is distinct from 12800
    or retail_private.line_price(pid,0,'delivery',o,'2026-12-19 22:00+09') is not null
    or (select products - pid from retail_private.price_catalog where singleton) is distinct from (rates - pid)
    then raise exception 'Verify apple promotion'; end if;
end $apple$;
