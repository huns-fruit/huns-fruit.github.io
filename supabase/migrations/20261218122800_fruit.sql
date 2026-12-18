do $fruit$
declare t timestamptz:=clock_timestamp(); doc jsonb; rates jsonb; prev jsonb; m record; stamp bigint;
begin
 select value into strict doc from public.app_state where key='retail_catalog' for update;
 select products into strict rates from retail_private.price_catalog where singleton and price_revision='20261129-retail2' for update;
 stamp:=greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch from t)*1000)::bigint);
 for m in select * from (values
 ('apple-andong-10-1214',5900,5900,true),
 ('pear-singo-7-1214',9900,9900,true),
 ('strawberry-shushu-34-1217',13800,13800,true),
 ('redhyang-3kg-11-1209',23800,29800,false),
 ('shine-normal-2kg-3-1206',12800,12800,false),
 ('apple-15-1218',0,7900,false),
 ('pear-singo-bag-1218',0,9900,false),
 ('kiwi-green-premium-1218',0,28000,false),
 ('pear-chuhwang-1218',0,9900,false)
 ) as x(id,oldprice,price,off_sale) loop
 prev:=coalesce(doc->'items'->m.id,'{}'::jsonb);
 if m.oldprice=0 then
  if rates ? m.id or doc->'items' ? m.id then raise exception 'Duplicate %',m.id; end if;
 elsif rates->m.id is distinct from jsonb_build_object('price',m.oldprice)
   or coalesce((prev->>'price')::int,m.oldprice)<>m.oldprice
   or coalesce((prev->>'soldout')::boolean,false)<>(m.id='shine-normal-2kg-3-1206')
   or prev ?| array['pickup','stock','opts'] then raise exception 'Unexpected state %',m.id;
 end if;
 rates:=jsonb_set(rates,array[m.id],jsonb_build_object('price',m.price));
 doc:=jsonb_set(doc,array['items',m.id],prev||jsonb_build_object('price',m.price,'priceExplicit',true,'priceRevision','20261129-retail2','soldout',m.off_sale,'stockRevision','20261129-retail2','updatedAt',stamp));
 end loop;
 update retail_private.price_catalog set products=rates where singleton;
 update public.app_state set value=doc||jsonb_build_object('updatedAt',stamp),updated_at=t where key='retail_catalog';
end $fruit$;
