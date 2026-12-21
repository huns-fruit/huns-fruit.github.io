-- 일반가와 판매 상태만 저장하고 행사 시간은 서버 결제 검증기가 한국 시각으로 판정한다.
do $fruit$
declare
 t timestamptz:=clock_timestamp(); doc jsonb; rates jsonb; prev jsonb; m record; stamp bigint;
 at_open constant timestamptz:=timestamptz '2026-12-21 21:00+09';
 midnight constant timestamptz:=timestamptz '2026-12-22 00:00+09';
 channel text;
 items constant jsonb:='[{"id":"strawberry-nonsan-35-1220","was":9900,"price":11000,"promo":9000},{"id":"strawberry-nonsan-34-1220","was":13800,"price":13800,"promo":11500},{"id":"strawberry-chungju-35-1217","was":12000,"price":12000,"promo":11000},{"id":"strawberry-schi-dessert-1220","was":28800,"price":28800,"promo":28000},{"id":"tangerine-home-2l","was":9900,"price":9900,"promo":7900,"qty":10},{"id":"tangerine-high-brix-m-1207","was":22800,"price":22800,"promo":20000,"qty":15},{"id":"tangerine-haetbit-s-5kg-1215","was":25000,"price":25000,"promo":22800},{"id":"tangerine-haetbit-2s-1221","was":0,"price":22800,"promo":20000},{"id":"tangerine-sanhahong-1221","was":0,"price":39800,"promo":29800},{"id":"tangerine-seogwipo-s","was":14800,"price":16800,"promo":14800},{"id":"tangerine-seogwipo-m","was":12800,"price":15000,"promo":12800},{"id":"tangerine-event-b-l-1221","was":0,"price":9900,"promo":7900},{"id":"pineapple","was":7000,"price":7000,"promo":6000},{"id":"cafe-grapefruit-case-1211","was":45000,"price":45000,"promo":40000},{"id":"shine-normal-2kg-3-1206","was":12800,"price":9900,"promo":8500},{"id":"shine-red-1221","was":0,"price":16800,"promo":13800},{"id":"lemon-115","was":50000,"price":50000,"promo":45000},{"id":"blueberry-chile-19-1220","was":5000,"price":5500,"promo":5000},{"id":"blueberry-chile-14-1220","was":4500,"price":5000,"promo":4500},{"id":"daepa","was":3000,"price":2000,"promo":1500},{"id":"strawberry-papa-1221","was":0,"price":29800,"promo":0,"qty":10},{"id":"egg-king-30","was":6000,"price":6000,"promo":0,"qty":5},{"id":"egg-xl-20261125","was":6000,"price":6000,"promo":0,"qty":15},{"id":"lettuce-event-1216","was":1500,"price":3500,"promo":0},{"id":"lettuce-case-1204","was":40000,"price":45000,"promo":0},{"id":"sangchu-2kg-1202","was":30000,"price":40000,"promo":0},{"id":"buchu","was":8000,"price":6980,"promo":0},{"id":"strawberry-schi-45-1220","was":9900,"price":0,"promo":0},{"id":"bokchoy-case-1204","was":45000,"price":0,"promo":0},{"id":"egg-large-20261125","was":5000,"price":5000,"promo":0,"qty":15}]';
begin
 if t < at_open - interval '1 hour' or t >= at_open or exists(select from purchase_wait.release where day=date '2026-12-21')
 or not exists(select from purchase_wait.settings where not push_enabled and (pause_until is null or pause_until<=t))
 then raise exception 'Check sales window'; end if;
 select value into strict doc from public.app_state where key='retail_catalog' for update;
 select products into strict rates from retail_private.price_catalog where singleton and price_revision='20261129-retail2' for update;
 stamp:=greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch from t)*1000)::bigint);
 for m in select * from jsonb_to_recordset(items) as x(id text,was int,price int,promo int,qty int) loop
  prev:=coalesce(doc->'items'->m.id,'{}'::jsonb);
  if m.was=0 then
   if rates ? m.id or doc->'items' ? m.id then raise exception 'Duplicate %',m.id; end if;
  elsif retail_private.line_price(m.id,0,'delivery',prev,t) is distinct from m.was
   or coalesce((prev->>'soldout')::boolean,false)<>(m.id in ('blueberry-chile-19-1220','blueberry-chile-14-1220','tangerine-seogwipo-m','tangerine-seogwipo-s'))
   or (m.qty is not null and case when m.id='egg-large-20261125' then coalesce((prev->>'stock')::int,4)<>4 else prev->>'stock' is not null end)
   then raise exception 'Changed %',m.id;
  end if;
  if m.price>0 then
   rates:=jsonb_set(rates,array[m.id],coalesce(rates->m.id,'{}'::jsonb)||jsonb_build_object('price',m.price));
   prev:=prev||jsonb_build_object('price',m.price,'priceExplicit',true,'priceRevision','20261129-retail2');
  end if;
  if m.promo>0 then
   rates:=jsonb_set(rates,array[m.id,'clearance'],jsonb_build_object('from','2026-12-21 21:00','to','2026-12-22 00:00','price',m.promo,'pickupOnly',false));
  end if;
  if m.qty is not null then prev:=prev||jsonb_build_object('stock',m.qty); end if;
  doc:=jsonb_set(doc,array['items',m.id],prev||jsonb_build_object('soldout',m.price=0,'stockRevision','20261129-retail2','updatedAt',stamp));
 end loop;
 update retail_private.price_catalog set products=rates where singleton;
 update public.app_state set value=doc||jsonb_build_object('updatedAt',stamp),updated_at=t where key='retail_catalog';
 for m in select * from jsonb_to_recordset(items) as x(id text,price int,promo int) where price>0 loop
  prev:=doc->'items'->m.id;
  foreach channel in array array['delivery','pickup'] loop
   if retail_private.line_price(m.id,0,channel,prev,at_open) is distinct from coalesce(nullif(m.promo,0),m.price)
   or retail_private.line_price(m.id,0,channel,prev,midnight-interval '1 second') is distinct from coalesce(nullif(m.promo,0),m.price)
   or retail_private.line_price(m.id,0,channel,prev,midnight) is distinct from m.price
   then raise exception 'Checkout mismatch % %',m.id,channel; end if;
  end loop;
 end loop;
end $fruit$;
select cron.schedule('dangu-open-20261221-2100','* * * * *',$job$
do $once$
declare
  t timestamptz := clock_timestamp();
  d constant date := date '2026-12-21';
  catalog jsonb;
begin
  if t < timestamptz '2026-12-21 21:00:00+09' then return; end if;
  if t < timestamptz '2026-12-22 00:00:00+09' then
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
  perform cron.unschedule('dangu-open-20261221-2100');
end $once$;
$job$);
