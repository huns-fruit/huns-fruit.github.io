-- 단구점 토마토 1봉과 대봉감 10개 배포 전후 확인. 주문·고객 자료는 읽지 않는다.
with state as (
  select p.price_revision, p.products, a.value->'items' as items
  from retail_private.price_catalog p cross join public.app_state a
  where p.singleton and a.key='retail_catalog'
)
select id, price_revision, products->id as catalog, items->id as item,
       retail_private.line_price(id,0,'pickup',items->id,now()) as pickup,
       retail_private.line_price(id,0,'delivery',items->id,now()) as delivery
from state cross join (values ('tomato-bag-1226'), ('daebong-10-1214')) v(id)
order by id;
