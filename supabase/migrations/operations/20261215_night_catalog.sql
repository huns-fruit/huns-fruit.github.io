-- 2026-12-15 단구점 소매몰 야간 신상품 등록 (재실행 전 관리자 가격 확인).
begin;
update retail_private.price_catalog
set products = (products || '{"cafe-strawberry-2kg-3x5-5box-1215":{"price":120000},"cafe-strawberry-1kg-4x5-5box-1215":{"price":90000},"cherry-chile-1pack-1215":{"price":13800},"tangerine-haetbit-s-5kg-1215":{"price":25000},"goldkiwi-local-10-1215":{"price":5900},"green-kiwi-box-10kg-1215":{"price":15000,"pickupOnly":true}}'::jsonb)
 || jsonb_build_object(
 'tangerine-home-2l', ((products->'tangerine-home-2l') - 'endsOnSale'::text) || '{"price":9900}'::jsonb,
 'goldkiwi-local-12', products->'goldkiwi-local-12' || '{"endsOnSale":true}'::jsonb)
where singleton and products ? 'tangerine-home-2l' and products ? 'goldkiwi-local-12';
update public.app_state set value=jsonb_set(jsonb_set(value,'{items}',(value->'items') || jsonb_build_object(
 'tangerine-home-2l',coalesce(value->'items'->'tangerine-home-2l','{}'::jsonb) || '{"price":9900,"priceExplicit":true,"priceRevision":"20261129-retail2","soldout":false}'::jsonb,
 'green-kiwi-box-10kg-1215',coalesce(value->'items'->'green-kiwi-box-10kg-1215','{}'::jsonb) || '{"pickupOnly":true,"soldout":false}'::jsonb
 )),'{updatedAt}',to_jsonb(floor(extract(epoch from clock_timestamp())*1000)::bigint),true)
where key='retail_catalog';
commit;
