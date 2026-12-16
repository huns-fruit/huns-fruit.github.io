-- 단구점 12/16 저녁. 기존 주문, 재고, 픽업 및 사업자 단가는 보존.
do $evening$
declare doc jsonb; prev jsonb; rates jsonb; m record; stamp bigint;
begin
 select value into strict doc from public.app_state where key='retail_catalog' for update;
 select products into strict rates from retail_private.price_catalog where singleton and price_revision='20261129-retail2' for update;
 stamp:=greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch from clock_timestamp())*1000)::bigint);
 for m in select * from (values
  ('strawberry-3x5',6900,5900),
  ('strawberry-3x4-2dan',7900,6900),
  ('strawberry-chiaksan-1214',9900,8500),
  ('cafe-strawberry-2kg-3x5-5box-1215',120000,null),
  ('cafe-strawberry-1kg-4x5-5box-1215',90000,null),
  ('strawberry-schi-34-1kg-1208',9900,null),
  ('strawberry-schi-1kg',19800,15000),
  ('goldkiwi-local-3kg-1211',8500,null),
  ('goldkiwi-local-5kg',25000,null),
  ('lemon-115',45000,48000),
  ('greenkiwi',9900,null),
  ('daebong-gift',7900,null),
  ('hwanggeumhyang',12800,null),
  ('chungju-honey-sweet-potato-upper-10kg-1211',38000,null),
  ('chungju-honey-sweet-potato-middle-10kg-1211',39000,null)
 ) as changes(id,old_price,new_price) loop
  prev:=coalesce(doc->'items'->m.id,'{}'::jsonb);
  if not (rates ? m.id) or coalesce((prev->>'price')::int,(rates->m.id->>'price')::int) is distinct from m.old_price
   or coalesce((prev->>'soldout')::boolean,false) or coalesce((prev->>'pickup')::int,0)>0 then
   raise exception 'Item changed %',m.id;
  end if;
  if m.new_price is null then
   prev:=prev||jsonb_build_object('soldout',true,'stockRevision','20261129-retail2');
  else
   prev:=prev||jsonb_build_object('price',m.new_price,'priceExplicit',true,'priceRevision','20261129-retail2');
  end if;
  doc:=jsonb_set(doc,array['items',m.id],prev||jsonb_build_object('updatedAt',stamp),true);
 end loop;
 if rates ? 'chungju-honey-5kg-1216' or (doc->'items') ? 'chungju-honey-5kg-1216' then raise exception 'Sweet potato exists'; end if;
 update retail_private.price_catalog set products=jsonb_set(rates,'{chungju-honey-5kg-1216}','{"price":20000}'::jsonb,true) where singleton;
 update public.app_state set value=doc||jsonb_build_object('updatedAt',stamp),updated_at=clock_timestamp() where key='retail_catalog';
end $evening$;
