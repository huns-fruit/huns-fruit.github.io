-- 12/26 스치딸기 번호별 판매·포장·배달 확인 (주문 자료 제외)
with state as (
  select p.price_revision, p.products, a.value->'items' as items
  from retail_private.price_catalog p cross join public.app_state a
  where p.singleton and a.key='retail_catalog'
)
select id, price_revision, products->id as catalog, items->id as item,
       retail_private.line_price(id,0,'pickup',items->id,now()) as pickup,
       retail_private.line_price(id,0,'delivery',items->id,now()) as delivery
from state cross join (values ('strawberry-schi-1-1226'),('strawberry-schi-2-1226'),
 ('strawberry-schi-3-1226'),('strawberry-schi-3-1223'),('strawberry-schi-45-1223'),
 ('strawberry-schi-5-1226')) v(id)
order by id;
