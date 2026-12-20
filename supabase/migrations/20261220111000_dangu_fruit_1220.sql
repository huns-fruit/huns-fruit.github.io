-- 한국시간 12/20 점검 중 상품표와 서버 검증가 동시 갱신. 기존 수량 유지.
do $fruit$
declare
 t timestamptz:=clock_timestamp(); doc jsonb; rates jsonb; prev jsonb; m record; stamp bigint;
 at_open constant timestamptz:=timestamptz '2026-12-20 21:00+09';
begin
 if t < at_open - interval '1 hour' or t >= at_open or exists(select from purchase_wait.release where day=date '2026-12-20')
 or not exists(select from purchase_wait.settings where not push_enabled and (pause_until is null or pause_until<=t))
 then raise exception 'Check sales window'; end if;
 select value into strict doc from public.app_state where key='retail_catalog' for update;
 select products into strict rates from retail_private.price_catalog where singleton and price_revision='20261129-retail2' for update;
 stamp:=greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch from t)*1000)::bigint);
 for m in select * from (values
  ('strawberry-nonsan-35-1217',7900,8900,7900,false),
  ('strawberry-chungju-35-1217',8500,12000,8500,false),
  ('strawberry-schi-1kg',22800,25000,22800,false),
  ('redhyang-3kg-11-1209',29800,25000,29800,false),
  ('aehobak',2000,2500,1000,false),
  ('strawberry-shushu-1-1217',13800,0,13800,true),
  ('strawberry-3x5',7900,0,7900,true),
  ('shine-normal-4kg-6-1206',25000,0,25000,true),
  ('gyullo-b-m-1217',12800,0,12800,true),
  ('tangerine-seogwipo-s',14800,0,11800,true),
  ('green-kiwi-box-10kg-1215',15000,0,15000,true),
  ('apple-10kg',25000,0,25000,true),
  ('goldkiwi-local-10-1215',5900,0,5900,true),
  ('strawberry-hongcheon-36-1220',0,14800,0,false),
  ('strawberry-nonsan-35-1220',0,9000,0,false),
  ('strawberry-nonsan-34-1220',0,13800,0,false),
  ('strawberry-schi-dessert-1220',0,28800,0,false),
  ('strawberry-schi-45-1220',0,9900,0,false),
  ('strawberry-schi-500-1220',0,12800,0,false),
  ('blueberry-chile-19-1220',0,5000,0,true),
  ('blueberry-chile-14-1220',0,4500,0,true)
 ) as x(id,was,price,base,off_sale) loop
  prev:=coalesce(doc->'items'->m.id,'{}'::jsonb);
  if m.was=0 then
   if rates ? m.id or doc->'items' ? m.id then raise exception 'Duplicate %',m.id; end if;
  elsif (rates->m.id->>'price')::int is distinct from m.base
     or coalesce((prev->>'price')::int,m.base)<>m.was or coalesce((prev->>'soldout')::boolean,false)
     or coalesce((prev->>'stock')::int,1)<=0 or coalesce((prev->>'pickup')::int,0)>0 or prev ? 'opts'
     then raise exception 'Changed %',m.id;
  end if;
  if m.price>0 then
   rates:=jsonb_set(rates,array[m.id],coalesce(rates->m.id,'{}'::jsonb)||jsonb_build_object('price',m.price));
   prev:=prev||jsonb_build_object('price',m.price,'priceExplicit',true,'priceRevision','20261129-retail2');
  end if;
  doc:=jsonb_set(doc,array['items',m.id],prev||jsonb_build_object('soldout',m.off_sale,'stockRevision','20261129-retail2','updatedAt',stamp));
 end loop;
 update retail_private.price_catalog set products=rates where singleton;
 update public.app_state set value=doc||jsonb_build_object('updatedAt',stamp),updated_at=t where key='retail_catalog';
 for m in select * from (values
  ('strawberry-nonsan-35-1217',8900),
  ('strawberry-chungju-35-1217',12000),
  ('strawberry-schi-1kg',25000),
  ('redhyang-3kg-11-1209',25000),
  ('aehobak',2500),
  ('strawberry-hongcheon-36-1220',14800),
  ('strawberry-nonsan-35-1220',9000),
  ('strawberry-nonsan-34-1220',13800),
  ('strawberry-schi-dessert-1220',28800),
  ('strawberry-schi-45-1220',9900),
  ('strawberry-schi-500-1220',12800)
 ) as x(id,price) loop
  if retail_private.line_price(m.id,0,'delivery',doc->'items'->m.id,at_open) is distinct from m.price
  or retail_private.line_price(m.id,0,'pickup',doc->'items'->m.id,at_open) is distinct from m.price
  then raise exception 'Checkout mismatch %',m.id; end if;
 end loop;
end $fruit$;
select cron.schedule('dangu-open-20261220-2100','* * * * *',$job$
do $once$
declare
  t timestamptz := clock_timestamp();
  d constant date := date '2026-12-20';
  catalog jsonb;
begin
  if t < timestamptz '2026-12-20 21:00:00+09' then return; end if;
  if t < timestamptz '2026-12-21 00:00:00+09' then
    perform pg_advisory_xact_lock(617024,d-date '2000-01-01');
    if not exists(select from purchase_wait.settings where starts_on<=d and not push_enabled and (pause_until is null or pause_until<=t)) then return; end if;
    select value into strict catalog from public.app_state where key='retail_catalog' for share;
    insert into purchase_wait.release(day,revision,published_at,received)
      values(d,coalesce(catalog->>'updatedAt',''),t,'{}'::jsonb) on conflict(day) do nothing;
    if found then
      update purchase_wait.request r set offer=purchase_wait.quote(r.lines,r.mode,catalog,t),state='ready',updated_at=t
        where day=d and state='pending' and expires_at>t;
      update purchase_wait.request r set state='closed' where day=d and state='ready'
        and not exists(select from jsonb_array_elements(r.offer) a where a->'available'='true'::jsonb);
    end if;
  end if;
  perform cron.unschedule('dangu-open-20261220-2100');
end $once$;
$job$);
