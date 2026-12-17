-- 12월 17일 단구점 일반 소매가
do $veg$
declare doc jsonb; prev jsonb; rates jsonb; m record; stamp bigint;
begin
 select value into strict doc from public.app_state where key='retail_catalog' for update;
 select products into strict rates from retail_private.price_catalog where singleton and price_revision='20261129-retail2' for update;
 stamp:=greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch from clock_timestamp())*1000)::bigint);
 for m in select * from (values ('sangchu',2000,3000,false),('cheongyang',2000,3000,false),('broccoli-local',1000,1500,true)) as changes(id,old_price,new_price,sold) loop
  prev:=doc->'items'->m.id;
  if not (rates ? m.id) or (prev->>'price')::int is distinct from m.old_price or (prev->>'soldout')::boolean is distinct from m.sold or coalesce((prev->>'pickup')::int,0)>0 then raise exception 'Changed %',m.id; end if;
  prev:=prev||jsonb_build_object('price',m.new_price,'priceExplicit',true,'priceRevision','20261129-retail2','updatedAt',stamp);
  doc:=jsonb_set(doc,array['items',m.id],prev);
 end loop;
 if rates ?| array['bokchoy-bag-1217','cucumber-2-1217'] or (doc->'items') ?| array['bokchoy-bag-1217','cucumber-2-1217'] then raise exception 'Existing product'; end if;
 update retail_private.price_catalog set products=rates||'{"bokchoy-bag-1217":{"price":2500},"cucumber-2-1217":{"price":4000}}'::jsonb where singleton;
 update public.app_state set value=doc||jsonb_build_object('updatedAt',stamp),updated_at=clock_timestamp() where key='retail_catalog';
end $veg$;
