-- 단구점 12/18 밤 딸기: 한국 시간 21:00–24:00, 기존 주문과 다른 상품은 그대로.
do $setup$
declare doc jsonb; rates jsonb; m record; stamp bigint; t timestamptz:=clock_timestamp();
begin
 if t >= timestamptz '2026-12-18 20:58+09' then raise exception 'Sale staging deadline passed'; end if;
 select value into strict doc from public.app_state where key='retail_catalog' for update;
 select products into strict rates from retail_private.price_catalog where singleton and price_revision='20261129-retail2' for update;
 if coalesce((doc->'items'->'shine-normal-2kg-3-1206'->>'price')::int,(rates->'shine-normal-2kg-3-1206'->>'price')::int) is distinct from 9900 then raise exception 'Unexpected Shine Muscat price'; end if;
 if exists(select from cron.job where jobname='dangu-night-strawberry-1218') then raise exception 'Already scheduled'; end if;
 stamp:=greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch from t)*1000)::bigint);
 for m in select * from (values
   ('strawberry-schi-stock-1218',18800),
   ('strawberry-event-35-stock-1218',6900),
   ('strawberry-kingsberry-stock-1218',15000)
 ) as x(id,price) loop
  if rates ? m.id or (doc->'items') ? m.id then raise exception 'Existing product %',m.id; end if;
  rates:=jsonb_set(rates,array[m.id],jsonb_build_object('price',m.price,'retailAvailableFrom','2026-12-18 21:00','availTo','2026-12-19 00:00'));
  doc:=jsonb_set(doc,array['items',m.id],jsonb_build_object('stock',0,'soldout',true,'stockRevision','20261129-retail2','updatedAt',stamp));
 end loop;
 for m in select * from (values
   ('strawberry-schi-1kg',21800),('strawberry-3x5',7500),('strawberry-kingsberry-1kg-1218',17800)
 ) as x(id,price) loop
  if not (rates ? m.id) or (rates->m.id) ? 'opts' or (rates->m.id) ? 'clearance' then raise exception 'Unexpected product %',m.id; end if;
  rates:=jsonb_set(rates,array[m.id,'clearance'],jsonb_build_object('from','2026-12-18 21:00','to','2026-12-19 00:00','price',m.price));
 end loop;
 rates:=jsonb_set(rates,'{shine-normal-2kg-3-1206,price}','12800'::jsonb,false);
 doc:=jsonb_set(doc,'{items,shine-normal-2kg-3-1206}',
 (doc->'items'->'shine-normal-2kg-3-1206')||jsonb_build_object('price',12800,'priceExplicit',true,'priceRevision','20261129-retail2','updatedAt',stamp));
 update retail_private.price_catalog set products=rates where singleton;
 update public.app_state set value=doc||jsonb_build_object('updatedAt',stamp),updated_at=t where key='retail_catalog';
end $setup$;

-- 일반 주문을 닫아 둔 20:59에 수량과 자정 이후 기본가를 미리 맞춘다.
-- 할인은 상품별 시간 조건으로만 적용되므로 자정 종료에 별도 작업이 필요 없다.
select cron.schedule('dangu-night-strawberry-1218','* * * * *',$job$
do $run$
declare t timestamptz:=clock_timestamp(); d constant date:=date '2026-12-18'; doc jsonb; rates jsonb; prev jsonb; m record; stamp bigint; changed boolean:=false;
begin
 if t < timestamptz '2026-12-18 20:59+09' then return; end if;
 if t >= timestamptz '2026-12-19 00:00+09' then perform cron.unschedule('dangu-night-strawberry-1218'); return; end if;
 perform pg_advisory_xact_lock(617024,d-date '2000-01-01');
 select value into strict doc from public.app_state where key='retail_catalog' for update;
 select products into strict rates from retail_private.price_catalog where singleton and price_revision='20261129-retail2' for update;
 stamp:=greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch from t)*1000)::bigint);
 for m in select * from (values
    ('strawberry-schi-stock-1218',18800,30),('strawberry-schi-1kg',22800,30),
    ('strawberry-event-35-stock-1218',6900,null::int),('strawberry-3x5',7900,null::int),
    ('strawberry-kingsberry-stock-1218',15000,20),('strawberry-kingsberry-1kg-1218',18800,10)
 ) as x(id,after_price,stock) loop
   if not (rates ? m.id) then raise exception 'Missing product %',m.id; end if;
   prev:=coalesce(doc->'items'->m.id,'{}'::jsonb);
   if prev->'nightPrepared1218'='true'::jsonb then continue; end if;
   if (prev ? 'pickup' and coalesce((prev->>'pickup')::int,0)>0) or prev->'pickupOnly'='true'::jsonb then
     raise exception 'Unexpected pickup rule %',m.id;
   end if;
   rates:=jsonb_set(rates,array[m.id,'price'],to_jsonb(m.after_price),false);
   prev:=(prev-'stock')||jsonb_build_object('price',m.after_price,'priceExplicit',true,'priceRevision','20261129-retail2',
            'soldout',false,'stockRevision','20261129-retail2','nightPrepared1218',true,'updatedAt',stamp);
   if m.stock is not null then prev:=prev||jsonb_build_object('stock',m.stock); end if;
   doc:=jsonb_set(doc,array['items',m.id],prev);
   changed:=true;
 end loop;
 if changed then
   doc:=doc||jsonb_build_object('updatedAt',stamp);
   update retail_private.price_catalog set products=rates where singleton;
   update public.app_state set value=doc,updated_at=t where key='retail_catalog';
 end if;
 if t < timestamptz '2026-12-18 21:00+09' then return; end if;
 if exists(select from purchase_wait.settings where starts_on<=d and not push_enabled and (pause_until is null or pause_until<=t)) then
   insert into purchase_wait.release(day,revision,published_at,received)
      values(d,doc->>'updatedAt',t,'{}'::jsonb) on conflict(day) do nothing;
   if found then
     update purchase_wait.request r set offer=purchase_wait.quote(r.lines,r.mode,doc,t),state='ready',updated_at=t
       where day=d and state='pending' and expires_at>t;
     update purchase_wait.request r set state='closed' where day=d and state='ready'
       and not exists(select from jsonb_array_elements(r.offer) a where a->'available'='true'::jsonb);
   end if;
 end if;
 perform cron.unschedule('dangu-night-strawberry-1218');
end $run$;
$job$);
