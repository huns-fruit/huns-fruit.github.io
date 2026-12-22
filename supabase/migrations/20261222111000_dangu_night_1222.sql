-- 단구점 12/22 포장·배달. 일반가/재고 적용과 행사 예약을 한 트랜잭션으로 처리한다.
-- 사전 시험은 이 블록 전체를 BEGIN; 과 ROLLBACK; 사이에서 실행한다.
do $night$
declare
 t timestamptz:=clock_timestamp();
 start_at constant timestamptz:=timestamptz '2026-12-22 21:00+09';
 stop_at constant timestamptz:=timestamptz '2026-12-23 00:00+09';
 opens constant text:='2026-12-22 21:00';
 closes constant text:='2026-12-23 00:00';
 rev constant text:='20261129-retail2';
 doc jsonb; rates jsonb; prev jsonb; spec jsonb; stamp bigint; m record; channel text;
 -- 기존가(0이면 신규), 적용 직후, 행사 중, 종료 후. null은 판매 불가.
 changes constant jsonb:='[
  {"id":"strawberry-schi-500-1220","was":12800,"pre":9900,"deal":8900,"post":9900},
  {"id":"strawberry-nonsan-35-1220","was":11000,"pre":12000,"deal":12000,"post":12000,"qty":30},
  {"id":"strawberry-chungju-35-1222","was":0,"pre":13800,"deal":12800,"post":13800,"qty":40},
  {"id":"strawberry-nonsan-34-1220","was":13800,"pre":null,"deal":null,"post":null},
  {"id":"strawberry-chungju-35-1217","was":12000,"pre":null,"deal":null,"post":null},
  {"id":"strawberry-papa-1221","was":29800,"pre":null,"deal":null,"post":null},
  {"id":"strawberry-schi-stock-1222","was":0,"pre":null,"deal":26800,"post":null},
  {"id":"tangerine-seogwipo-s","was":16800,"pre":16800,"deal":13800,"post":16800},
  {"id":"tangerine-seogwipo-m","was":15000,"pre":15000,"deal":12800,"post":15000},
  {"id":"pear-chuhwang-1218","was":9900,"pre":9900,"deal":null,"post":9900},
  {"id":"pear-chuhwang-10-1222","was":0,"pre":null,"deal":9900,"post":null},
  {"id":"lettuce-case-1204","was":45000,"pre":45000,"deal":41000,"post":41000},
  {"id":"sangchu-2kg-1202","was":40000,"pre":45000,"deal":45000,"post":45000},
  {"id":"daepa","was":2000,"pre":2000,"deal":1500,"post":2000}
 ]';
begin
 if t < start_at-interval '1 hour' or t >= start_at
 or exists(select from purchase_wait.release where day=date '2026-12-22')
 or exists(select from cron.job where jobname='dangu-open-20261222-2100')
 or not exists(select from purchase_wait.settings where starts_on<=date '2026-12-22' and not push_enabled and (pause_until is null or pause_until<=t))
 then raise exception 'Check opening window'; end if;
 select value into strict doc from public.app_state where key='retail_catalog' for update;
 select products into strict rates from retail_private.price_catalog where singleton and price_revision=rev for update;
 stamp:=greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch from t)*1000)::bigint);
 for m in select * from jsonb_to_recordset(changes) as x(id text,was int,pre int,deal int,post int,qty int) loop
  prev:=coalesce(doc->'items'->m.id,'{}'::jsonb);
  if m.was=0 then
   if rates ? m.id or doc->'items' ? m.id then raise exception 'Duplicate %',m.id; end if;
  elsif retail_private.line_price(m.id,0,'delivery',prev,t) is distinct from m.was
      or coalesce((prev->>'soldout')::boolean,false)
      or coalesce((prev->>'stock')::int,1)<=0
      or (m.qty is not null and prev->>'stock' is not null)
      or (rates->m.id->'clearance'->>'to')::timestamp > (t at time zone 'Asia/Seoul')
   then raise exception 'Catalog changed %',m.id;
  end if;
  spec:=coalesce(rates->m.id,'{}'::jsonb)-'clearance';
  if m.pre is null and m.deal is null then
   -- 이전 규격은 지난 주문에 남겨 두되 새 주문의 가격 검증에서 제외한다.
   spec:=spec||jsonb_build_object('availTo','2026-12-22 00:00');
   prev:=prev||jsonb_build_object('soldout',true);
  else
   spec:=spec||jsonb_build_object('price',coalesce(m.post,m.deal));
   prev:=prev||jsonb_build_object('price',coalesce(m.post,m.deal),'priceExplicit',true,'priceRevision',rev,'soldout',false);
   if m.qty is not null then prev:=prev||jsonb_build_object('stock',m.qty); end if;
   if m.pre is null then
    spec:=spec||jsonb_build_object('retailAvailableFrom',opens,'availTo',closes);
   elsif m.deal is null then
    spec:=spec||jsonb_build_object('retailHiddenFrom',opens,'retailHiddenUntil',closes);
   elsif m.pre<>m.post then
    -- 양상추는 21시까지 종전 가격, 그 이후 새 일반가가 계속된다.
    spec:=spec||jsonb_build_object('clearance',jsonb_build_object('from','2026-12-22 00:00','to',opens,'price',m.pre,'pickupOnly',false));
   elsif m.deal<>m.post then
    spec:=spec||jsonb_build_object('clearance',jsonb_build_object('from',opens,'to',closes,'price',m.deal,'pickupOnly',false));
   end if;
  end if;
  rates:=jsonb_set(rates,array[m.id],spec);
  doc:=jsonb_set(doc,array['items',m.id],prev||jsonb_build_object('stockRevision',rev,'updatedAt',stamp));
 end loop;
 update retail_private.price_catalog set products=rates where singleton;
 update public.app_state set value=doc||jsonb_build_object('updatedAt',stamp),updated_at=t where key='retail_catalog';
 select value into strict doc from public.app_state where key='retail_catalog';
 for m in select * from jsonb_to_recordset(changes) as x(id text,pre int,deal int,post int,qty int) loop
  prev:=doc->'items'->m.id;
  if (m.qty is not null and (prev->>'stock')::int is distinct from m.qty)
   or (prev->>'soldout')::boolean is distinct from (m.pre is null and m.deal is null)
   then raise exception 'Stock mismatch %',m.id; end if;
  foreach channel in array array['delivery','pickup'] loop
   if retail_private.line_price(m.id,0,channel,prev,start_at-interval '1 second') is distinct from m.pre
   or retail_private.line_price(m.id,0,channel,prev,start_at) is distinct from m.deal
   or retail_private.line_price(m.id,0,channel,prev,stop_at-interval '1 second') is distinct from m.deal
   or retail_private.line_price(m.id,0,channel,prev,stop_at) is distinct from m.post
   then raise exception 'Checkout mismatch % %',m.id,channel; end if;
  end loop;
 end loop;

-- 단구점 일반 소매 주문 전용. 결제 검증 시각과 같은 시각, 합산 수량을 사용.
declare
 src text:=pg_get_functiondef('public.place_order(jsonb)'::regprocedure);
 marker constant text:=$old$    -- daepa_limit_1221
    if it->>'pid' = 'daepa' and (it->>'qty')::int > 1
      and v_price_at >= timestamptz '2026-12-21 21:00+09'
      and v_price_at < timestamptz '2026-12-22 00:00+09'
      and retail_private.line_price('daepa',0,p_order->>'mode',v_cat->'items'->'daepa',v_price_at)=1500 then
      return jsonb_build_object('ok',false,'code','stock_short','msg','행사 대파는 한 주문에 1단만 구매할 수 있어요.');
    end if;
$old$;
 guard constant text:=$rule$    -- daepa_limit_1222
    if it->>'pid' = 'daepa' and (it->>'qty')::int > 1
      and v_price_at >= timestamptz '2026-12-22 21:00+09'
      and v_price_at < timestamptz '2026-12-23 00:00+09'
      and retail_private.line_price('daepa',0,p_order->>'mode',v_cat->'items'->'daepa',v_price_at)=1500 then
      return jsonb_build_object('ok',false,'code','stock_short','msg','행사 대파는 한 주문에 1단만 구매할 수 있어요.');
    end if;
$rule$;
 failed int;
begin
 if strpos(src,'daepa_limit_1222')<>0 or strpos(src,'v_price_at := clock_timestamp();')=0
 or strpos(src,$match$select jsonb_build_object('pid', e->>'pid', 'qty', sum((e->>'qty')::int))$match$)=0
 or length(src)-length(replace(src,marker,''))<>length(marker)
 then raise exception 'Unexpected stock validation';end if;
 -- 주문 생성 없이 교체할 조건 자체를 모의 행으로 검증한다.
 execute $test$
 with cases as (
  select jsonb_build_object('pid',pid,'qty',qty) it, jsonb_build_object('mode',channel) p_order,
         value v_cat, ts v_price_at, (active and pid='daepa' and qty>1) expected
  from public.app_state cross join unnest(array['delivery','pickup']) channel
  cross join unnest(array['daepa','buchu']) pid cross join unnest(array[1,2]) qty
  cross join (values (timestamptz '2026-12-22 20:59:59+09',false),
   (timestamptz '2026-12-22 21:00+09',true),(timestamptz '2026-12-22 23:59:59+09',true),
   (timestamptz '2026-12-23 00:00+09',false)) times(ts,active)
  where key='retail_catalog'
 )
 select 32-count(*) from cases where expected is not distinct from (
 $test$ || split_part(split_part(guard,'    if ',2),' then',1) || ')'
 into failed;
 if failed<>0 then raise exception 'Daepa boundary tests failed: %',failed; end if;
 execute replace(src,marker,guard);
end;

perform cron.schedule('dangu-open-20261222-2100','* * * * *',$job$
do $once$
declare
  t timestamptz := clock_timestamp();
  d constant date := date '2026-12-22';
  catalog jsonb;
begin
  if t < timestamptz '2026-12-22 21:00:00+09' then return; end if;
  if t < timestamptz '2026-12-23 00:00:00+09' then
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
  perform cron.unschedule('dangu-open-20261222-2100');
end $once$;
$job$);
 if not exists(select from cron.job where jobname='dangu-open-20261222-2100' and active)
 then raise exception 'No active job'; end if;
end $night$;
