-- 현재 주문 게이트 및 실제 결제 검증 가격. 고객·주문 데이터 조회 없음.
select public.purchase_wait_status() as gates, now() at time zone 'Asia/Seoul' as kst,
 (select published_at at time zone 'Asia/Seoul' from purchase_wait.release where day=date '2026-12-21') released,
 (select count(*) from cron.job where jobname='dangu-open-20261221-2100' and active) as jobs,
 jsonb_object_agg(id,jsonb_build_array(
 retail_private.line_price(id,0,'delivery',item,now()),
 retail_private.line_price(id,0,'pickup',item,now()),
 item->'stock',item->'soldout')) as prices
 from (select id,value->'items'->id item from public.app_state
 cross join unnest(array['strawberry-nonsan-35-1220','strawberry-nonsan-34-1220','strawberry-chungju-35-1217','strawberry-schi-dessert-1220','tangerine-home-2l','tangerine-high-brix-m-1207','tangerine-haetbit-s-5kg-1215','tangerine-haetbit-2s-1221','tangerine-sanhahong-1221','tangerine-seogwipo-s','tangerine-seogwipo-m','tangerine-event-b-l-1221','pineapple','cafe-grapefruit-case-1211','shine-normal-2kg-3-1206','shine-red-1221','lemon-115','blueberry-chile-19-1220','blueberry-chile-14-1220','daepa','strawberry-schi-1kg','strawberry-nonsan-35-stock-1221']) id where key='retail_catalog') q;
