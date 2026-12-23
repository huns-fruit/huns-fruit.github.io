-- 단구점 12/23 밤 행사 · 한국시간 21:00 이상 24:00 미만
do $p1223$
declare
 t timestamptz:=clock_timestamp();
 starts constant timestamptz:=timestamptz '2026-12-23 21:00+09';
 stops constant timestamptz:=timestamptz '2026-12-24 00:00+09';
 opens constant text:='2026-12-23 21:00';
 closes constant text:='2026-12-24 00:00';
 rev constant text:='20261129-retail2';
 patch constant jsonb:='[{"id":"strawberry-schi-3-1223","was":0,"deal":20000,"post":22000},{"id":"strawberry-schi-45-1223","was":0,"deal":17800,"post":18800},{"id":"persimmon-4rows-1223","was":0,"deal":null,"post":9900},{"id":"persimmon-5rows-1223","was":0,"deal":9900,"post":null}]';
 doc jsonb; rates jsonb; prev jsonb; spec jsonb; stamp bigint; m record; channel text;
begin
 if t < starts-interval '1 hour' or t >= stops then raise exception 'Outside Dec 23 promotion preparation window'; end if;
 select value into strict doc from public.app_state where key='retail_catalog' for update;
 select products into strict rates from retail_private.price_catalog where singleton and price_revision=rev for update;
 stamp:=greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch from t)*1000)::bigint);
 for m in select * from jsonb_to_recordset(patch) as x(id text,was int,deal int,post int,qty int) loop
  prev:=coalesce(doc->'items'->m.id,'{}');
  spec:=coalesce(rates->m.id,'{}');
  if m.was=0 then
   if rates ? m.id or doc->'items' ? m.id then raise exception 'Duplicate new SKU %',m.id; end if;
   spec:=spec||jsonb_build_object('retailAvailableFrom', opens);
  elsif not (rates ? m.id) or coalesce((prev->>'soldout')::boolean,false)
    or coalesce((prev->>'stock')::int,1)<=0
    or retail_private.line_price(m.id,0,'delivery',prev,starts-interval '1 second') is distinct from m.was
    or retail_private.line_price(m.id,0,'pickup',prev,starts-interval '1 second') is distinct from m.was
    or (m.qty is not null and (prev->>'stock')::int is distinct from 15)
  then raise exception 'Existing catalog changed: %',m.id; end if;
  spec:=(spec-'clearance')||jsonb_build_object('price',coalesce(m.post,m.deal));
  if m.post is null then spec:=spec||jsonb_build_object('availTo',closes); end if;
  if m.deal is null then
    spec:=spec||jsonb_build_object('retailHiddenFrom',opens,'retailHiddenUntil',closes);
  elsif m.deal is distinct from coalesce(m.post,m.deal) then
    spec:=spec||jsonb_build_object('clearance',jsonb_build_object('from',opens,'to',closes,'price',m.deal,'pickupOnly',false));
  end if;
  prev:=prev||jsonb_build_object('price',coalesce(m.post,m.deal),'priceExplicit',true,'priceRevision',rev,'updatedAt',stamp);
  if m.was=0 then prev:=prev||jsonb_build_object('soldout',false); end if;
  if m.qty is not null then prev:=prev||jsonb_build_object('stock',m.qty,'stockRevision',rev); end if;
  rates:=jsonb_set(rates,array[m.id],spec,true);
  doc:=jsonb_set(doc,array['items',m.id],prev,true);
 end loop;
 update retail_private.price_catalog set products=rates where singleton;
 update public.app_state set value=doc||jsonb_build_object('updatedAt',stamp),updated_at=t where key='retail_catalog';
 for m in select * from jsonb_to_recordset(patch) as x(id text,was int,deal int,post int,qty int) loop
  prev:=doc->'items'->m.id;
  foreach channel in array array['delivery','pickup'] loop
   if retail_private.line_price(m.id,0,channel,prev,starts-interval '1 second') is distinct from (case when m.was=0 then null else m.post end)
    or retail_private.line_price(m.id,0,channel,prev,starts) is distinct from m.deal
    or retail_private.line_price(m.id,0,channel,prev,stops-interval '1 second') is distinct from m.deal
    or retail_private.line_price(m.id,0,channel,prev,stops) is distinct from m.post
   then raise exception 'Checkout boundary mismatch: % %',m.id,channel; end if;
  end loop;
  if m.qty is not null and (prev->>'stock')::int is distinct from m.qty then raise exception 'Stock mismatch: %',m.id; end if;
 end loop;
end $p1223$;
