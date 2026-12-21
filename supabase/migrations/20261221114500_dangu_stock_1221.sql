-- 재고분과 새 입고분은 다른 상품. 12월 21일 밤 3시간에만 허용.
do $berry$
declare
 k constant text:='strawberry-schi-1kg'; doc jsonb; rates jsonb; item jsonb;
 t timestamptz:=clock_timestamp(); stamp bigint; channel text;
 start_at constant timestamptz:=timestamptz '2026-12-21 21:00+09';
 finish constant timestamptz:=timestamptz '2026-12-22 00:00+09';
begin
 select value into strict doc from public.app_state where key='retail_catalog' for update;
 select products into strict rates from retail_private.price_catalog where singleton for update;
 item:=doc->'items'->k;
 if t>=start_at or rates->k->>'availTo' is distinct from '2026-12-21 00:00'
 or item->>'soldout' is distinct from 'true' or item->>'stock' is distinct from '19'
 or item->>'price' is distinct from '25000' then raise exception 'Check dessert stock';end if;
 stamp:=greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch from t)*1000)::bigint);
 item:=item||jsonb_build_object('stock',20,'soldout',false,'stockRevision','20261129-retail2','updatedAt',stamp);
 rates:=jsonb_set(rates,array[k],((rates->k)-'clearance')||jsonb_build_object('retailAvailableFrom','2026-12-21 21:00','availTo','2026-12-22 00:00'));
 update retail_private.price_catalog set products=rates where singleton;
 update public.app_state set value=jsonb_set(doc,array['items',k],item)||jsonb_build_object('updatedAt',stamp),updated_at=t where key='retail_catalog';
 foreach channel in array array['delivery','pickup'] loop
  if retail_private.line_price(k,0,channel,item,start_at-interval '1 second') is not null
  or retail_private.line_price(k,0,channel,item,start_at) is distinct from 25000
  or retail_private.line_price(k,0,channel,item,finish-interval '1 second') is distinct from 25000
  or retail_private.line_price(k,0,channel,item,finish) is not null then raise exception 'Stock boundary';end if;
 end loop;
end $berry$;
