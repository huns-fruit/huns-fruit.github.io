-- 특란만 왕란처럼 재고 수량 미지정으로 전환한다.
do $xl$
declare
 doc jsonb; item jsonb; sku constant text:='egg-xl-20261125';
 t timestamptz:=clock_timestamp(); stamp bigint;
begin
 select value into strict doc from public.app_state where key='retail_catalog' for update;
 item:=doc->'items'->sku;
 if item is null or (item->>'stock')::int is distinct from 1 or coalesce((item->>'soldout')::boolean,false)
 then raise exception 'Check current XL stock'; end if;
 stamp:=greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch from t)*1000)::bigint);
 item:=(item-'stock')||jsonb_build_object('updatedAt',stamp);
 if retail_private.line_price(sku,0,'delivery',item,t) is distinct from 6000
 or retail_private.line_price(sku,0,'pickup',item,t) is distinct from 6000
 then raise exception 'Check XL price'; end if;
 update public.app_state set value=jsonb_set(doc,array['items',sku],item)||jsonb_build_object('updatedAt',stamp),updated_at=t
 where key='retail_catalog';
end $xl$;
