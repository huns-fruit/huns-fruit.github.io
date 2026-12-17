-- 단구점 한국시간 12/17 20시 일반가·신상품, 21시 주문 재개·행사, 12/18 0시 행사 종료.
select cron.schedule('dangu-1217-catalog','* * * * *',$job$
do $run$
declare t timestamptz:=clock_timestamp(); d constant date:=date '2026-12-17'; doc jsonb; rates jsonb; prev jsonb; m record; stamp bigint; current_price int;
begin
 if t < timestamptz '2026-12-17 20:00:00+09' then return; end if;
 if t < timestamptz '2026-12-17 21:00:00+09' then
  select value into strict doc from public.app_state where key='retail_catalog' for update;
  select products into strict rates from retail_private.price_catalog where singleton and price_revision='20261129-retail2' for update;
  stamp:=greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch from t)*1000)::bigint);
  for m in select * from (values ('strawberry-nonsan-35-1217',0,7500,7900),
    ('strawberry-chungju-35-1217',0,7900,8500),
    ('gyullo-b-m-1217',0,9900,12800),
    ('mango-gold-14-1217',0,58000,65000),
    ('strawberry-shushu-1-1217',0,11800,13800),
    ('strawberry-shushu-34-1217',0,11800,13800),
    ('avocado-chile-18-1217',0,22000,25000),
    ('jeju-12brix-5kg-1217',0,35000,0),
    ('pear-15kg-1217',0,40000,-1)) as x(id,was,promo,after_price) loop
   if rates ? m.id or (doc->'items') ? m.id then raise exception 'Existing product %',m.id; end if;
   rates:=jsonb_set(rates,array[m.id],jsonb_build_object('price',case when m.after_price>0 then m.after_price else m.promo end)||case when m.id='pear-15kg-1217' then jsonb_build_object('availTo','2026-12-18 00:00') else '{}'::jsonb end);
  end loop;
  doc:=jsonb_set(doc,'{items,pear-15kg-1217}',jsonb_build_object('stock',5,'soldout',false,'stockRevision','20261129-retail2','updatedAt',stamp));
  doc:=jsonb_set(doc,'{items,strawberry-schi-34-1kg-1208}',coalesce(doc->'items'->'strawberry-schi-34-1kg-1208','{}'::jsonb)||jsonb_build_object('stock',30,'soldout',false,'stockRevision','20261129-retail2','updatedAt',stamp));
  update retail_private.price_catalog set products=rates where singleton;
  for m in select * from (values
    ('strawberry-3x5',5900,0,0),
    ('strawberry-3x4-2dan',6900,0,0),
    ('strawberry-chiaksan-1214',8500,0,0),
    ('blueberry-chile',5000,0,0),
    ('carrot-1kg-1202',2000,0,0),
    ('sangchu-2kg-1202',25000,30000,0),
    ('sangchu-4kg-1208',45000,55000,0),
    ('paprika',2980,3980,0),
    ('tomato-lee-5kg-1204',9900,12800,0),
    ('green-bell-pepper-1kg-1204',9000,12000,0),
    ('paprika-red-1kg-1204',8000,9900,0),
    ('paprika-yellow-1kg-1204',8000,9900,0),
    ('onion-n1-15kg-1204',24800,25800,0),
    ('cheongyang-1kg-1204',8500,12000,0),
    ('napa-mini-case-1204',20000,28000,0),
    ('bokchoy-case-1204',25000,45000,0),
    ('lettuce-case-1204',35000,40000,0),
    ('paprika-red-case-1204',35000,45000,0),
    ('paprika-yellow-case-1204',26000,42000,0)) as x(id,was,promo,after_price) loop
   prev:=coalesce(doc->'items'->m.id,'{}'::jsonb);
   current_price:=coalesce((prev->>'price')::int,(rates->m.id->>'price')::int);
   if not(rates ? m.id) or current_price is distinct from m.was or coalesce((prev->>'pickup')::int,0)>0  then
     continue;
   end if;
   if m.promo=0  then
    prev:=(prev-'night1217')||jsonb_build_object('soldout',true,'stockRevision','20261129-retail2');
   else
    prev:=(prev-'night1217')||jsonb_build_object('price',m.promo,'priceExplicit',true,'priceRevision','20261129-retail2');
   end if;
   doc:=jsonb_set(doc,array['items',m.id],prev||jsonb_build_object('updatedAt',stamp));
  end loop;
  doc:=doc||jsonb_build_object('updatedAt',stamp);
  update public.app_state set value=doc,updated_at=t where key='retail_catalog';
 end if;
 perform cron.unschedule('dangu-1217-catalog');
end $run$;
$job$);
select cron.schedule('dangu-1217-start','* * * * *',$job$
do $run$
declare t timestamptz:=clock_timestamp(); d constant date:=date '2026-12-17'; doc jsonb; rates jsonb; prev jsonb; m record; stamp bigint; current_price int;
begin
 if t < timestamptz '2026-12-17 21:00:00+09' then return; end if;
 if t < timestamptz '2026-12-18 00:00:00+09' then
  perform pg_advisory_xact_lock(617024,d-date '2000-01-01');
  if exists(select from cron.job where jobname='dangu-1217-catalog') or not exists(select from purchase_wait.settings where starts_on<=d and not push_enabled and (pause_until is null or pause_until<=t)) then return; end if;
  select value into strict doc from public.app_state where key='retail_catalog' for update;
  select products into strict rates from retail_private.price_catalog where singleton and price_revision='20261129-retail2' for update;
  stamp:=greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch from t)*1000)::bigint);
  for m in select * from (values
    ('strawberry-schi-1kg',15000,18800,19800),
    ('cherry-chile-1pack-1215',13800,11800,13800),
    ('lemon-115',48000,45000,50000),
    ('banana-sumifru-1212',2980,2500,2980),
    ('pineapple',7000,6000,7000),
    ('cafe-grapefruit-case-1211',40000,38000,45000),
    ('cafe-white-dragonfruit-case-1211',23000,20000,24000),
    ('strawberry-nonsan-35-1217',0,7500,7900),
    ('strawberry-chungju-35-1217',0,7900,8500),
    ('gyullo-b-m-1217',0,9900,12800),
    ('strawberry-schi-34-1kg-1208',9900,9000,9900),
    ('mango-gold-14-1217',0,58000,65000),
    ('strawberry-shushu-1-1217',0,11800,13800),
    ('strawberry-shushu-34-1217',0,11800,13800),
    ('avocado-chile-18-1217',0,22000,25000),
    ('pear-15kg-1217',0,40000,-1)) as x(id,was,promo,after_price) loop
   prev:=coalesce(doc->'items'->m.id,'{}'::jsonb);
   current_price:=coalesce((prev->>'price')::int,(rates->m.id->>'price')::int);
   if not(rates ? m.id) or current_price is distinct from coalesce(nullif(m.was,0),case when m.after_price>0 then m.after_price else m.promo end) or coalesce((prev->>'pickup')::int,0)>0  then
     continue;
   end if;
   if m.promo=0  then
    prev:=(prev-'night1217')||jsonb_build_object('soldout',true,'stockRevision','20261129-retail2');
   else
    prev:=(prev-'night1217')||jsonb_build_object('price',m.promo,'priceExplicit',true,'priceRevision','20261129-retail2','night1217',true);
   end if;
   doc:=jsonb_set(doc,array['items',m.id],prev||jsonb_build_object('updatedAt',stamp));
  end loop;
  doc:=doc||jsonb_build_object('updatedAt',stamp);
  update public.app_state set value=doc,updated_at=t where key='retail_catalog';
   insert into purchase_wait.release(day,revision,published_at,received)
     values(d,doc->>'updatedAt',t,'{}'::jsonb) on conflict(day) do nothing;
   if found then
    update purchase_wait.request r set offer=purchase_wait.quote(r.lines,r.mode,doc,t),state='ready',updated_at=t
      where day=d and state='pending' and expires_at>t;
    update purchase_wait.request r set state='closed' where day=d and state='ready'
      and not exists(select from jsonb_array_elements(r.offer) a where a->'available'='true'::jsonb);
   end if;
 end if;
 perform cron.unschedule('dangu-1217-start');
end $run$;
$job$);
select cron.schedule('dangu-1217-end','* * * * *',$job$
do $run$
declare t timestamptz:=clock_timestamp(); d constant date:=date '2026-12-17'; doc jsonb; rates jsonb; prev jsonb; m record; stamp bigint; current_price int;
begin
 if t < timestamptz '2026-12-18 00:00:00+09' then return; end if;
 if t < timestamptz '2026-12-18 08:00:00+09' then
  select value into strict doc from public.app_state where key='retail_catalog' for update;
  select products into strict rates from retail_private.price_catalog where singleton and price_revision='20261129-retail2' for update;
  stamp:=greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch from t)*1000)::bigint);
  for m in select * from (values
    ('strawberry-schi-1kg',15000,18800,19800),
    ('cherry-chile-1pack-1215',13800,11800,13800),
    ('lemon-115',48000,45000,50000),
    ('banana-sumifru-1212',2980,2500,2980),
    ('pineapple',7000,6000,7000),
    ('cafe-grapefruit-case-1211',40000,38000,45000),
    ('cafe-white-dragonfruit-case-1211',23000,20000,24000),
    ('strawberry-nonsan-35-1217',0,7500,7900),
    ('strawberry-chungju-35-1217',0,7900,8500),
    ('gyullo-b-m-1217',0,9900,12800),
    ('strawberry-schi-34-1kg-1208',9900,9000,9900),
    ('mango-gold-14-1217',0,58000,65000),
    ('strawberry-shushu-1-1217',0,11800,13800),
    ('strawberry-shushu-34-1217',0,11800,13800),
    ('avocado-chile-18-1217',0,22000,25000),
    ('pear-15kg-1217',0,40000,-1)) as x(id,was,promo,after_price) loop
   prev:=coalesce(doc->'items'->m.id,'{}'::jsonb);
   current_price:=coalesce((prev->>'price')::int,(rates->m.id->>'price')::int);
   if not(rates ? m.id) or current_price is distinct from m.promo  or (prev->>'night1217') is distinct from 'true' then
     continue;
   end if;
   if m.promo=0 or m.after_price=-1 then
    prev:=(prev-'night1217')||jsonb_build_object('soldout',true,'stockRevision','20261129-retail2');
   else
    prev:=(prev-'night1217')||jsonb_build_object('price',m.after_price,'priceExplicit',true,'priceRevision','20261129-retail2');
   end if;
   doc:=jsonb_set(doc,array['items',m.id],prev||jsonb_build_object('updatedAt',stamp));
  end loop;
  doc:=doc||jsonb_build_object('updatedAt',stamp);
  update public.app_state set value=doc,updated_at=t where key='retail_catalog';
 end if;
 perform cron.unschedule('dangu-1217-end');
end $run$;
$job$);
