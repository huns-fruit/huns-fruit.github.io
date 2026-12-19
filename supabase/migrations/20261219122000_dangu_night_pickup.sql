-- 단구점 한국시간 12/19 21시~자정. 딸기 세 종류만 픽업 판매.
-- 가격·품절·재고 원본은 유지하고 기존 주문 검증기의 시간 조건만 사용한다.
do $night$
declare
  d constant date := date '2026-12-19';
  start_kst constant text := '2026-12-19 21:00';
  end_kst constant text := '2026-12-20 00:00';
  ids constant text[] := array['strawberry-event-35-stock-1219','strawberry-3x5','strawberry-schi-1kg'];
  amounts constant int[] := array[6900,7500,18800];
  t timestamptz; stamp bigint; doc jsonb; rates jsonb; sale date; rec record; i integer; k text;
  before_midnight jsonb; after_midnight jsonb; current_line numeric; item jsonb;
begin
  perform pg_advisory_xact_lock(617024,d-date '2000-01-01');
  select value into strict doc from public.app_state where key='retail_catalog' for update;
  select products,sale_date into strict rates,sale from retail_private.price_catalog
    where singleton and price_revision='20261129-retail2' for update;
  t := clock_timestamp();
  if t < timestamptz '2026-12-19 21:00+09' or t >= timestamptz '2026-12-20 00:00+09' then
    raise exception 'Outside Dec 19 evening'; end if;
  if not exists(select from purchase_wait.settings where starts_on<=d and not push_enabled
    and (pause_until is null or pause_until<=t)) then raise exception 'Check wait settings'; end if;
  if exists(select from purchase_wait.release where day=d) or rates ? ids[1] or doc->'items' ? ids[1] then
    raise exception 'Already released or configured'; end if;
  stamp := greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch from t)*1000)::bigint);
  -- 자정 복원 값이 적용 전과 일치하는지 같은 트랜잭션에서 확인한다.
  select jsonb_object_agg(pid, retail_private.line_price(pid,0,'pickup',doc->'items'->pid,timestamptz '2026-12-20 00:00+09'))
    into before_midnight from jsonb_object_keys(rates) pid where pid like '%strawberry%';
  if (before_midnight->>ids[2])::int is distinct from 7900 or (before_midnight->>ids[3])::int is distinct from 22800 then
    raise exception 'Regular berry price changed'; end if;
  for rec in select key,value from jsonb_each(rates) where key like '%strawberry%'
    and not (key=any(ids)) and retail_private.available(value,start_kst::timestamp,sale) loop
    if coalesce((rec.value->>'retailHiddenUntil')::timestamp > start_kst::timestamp,false) then
      raise exception 'Conflicting hidden interval %',rec.key; end if;
    rates := jsonb_set(rates,array[rec.key],rec.value||jsonb_build_object('retailHiddenFrom',start_kst,'retailHiddenUntil',end_kst));
  end loop;
  rates := jsonb_set(rates,array[ids[1]],jsonb_build_object('price',amounts[1],
    'retailAvailableFrom',start_kst,'availTo',end_kst));
  doc := jsonb_set(doc,array['items',ids[1]],jsonb_build_object('price',amounts[1],'priceExplicit',true,
    'priceRevision','20261129-retail2','stockRevision','20261129-retail2','soldout',false,'updatedAt',stamp));
  for i in 1..3 loop
    k := ids[i]; item := doc->'items'->k;
    if item is null or not (rates ? k) or rates->k ? 'opts' or item->'soldout'='true'::jsonb
      or coalesce((item->>'stock')::int,1)<=0 or coalesce((item->>'pickup')::int,0)>0
      or coalesce((rates->k->'clearance'->>'to')::timestamp > start_kst::timestamp,false)
      then raise exception 'Check availability/override %',k; end if;
    rates := jsonb_set(rates,array[k,'clearance'],jsonb_build_object(
      'from',start_kst,'to',end_kst,'price',amounts[i],'pickupOnly',true));
  end loop;
  update retail_private.price_catalog set products=rates where singleton;
  doc := doc||jsonb_build_object('updatedAt',stamp);
  update public.app_state set value=doc,updated_at=t where key='retail_catalog';
  -- 일요일 수령일은 세 권역 모두 신규 배달 0건. 이전 주문과 다른 날짜에는 영향 없음.
  insert into purchase_wait.delivery_capacity(delivery_day,zone,max_orders)
    select d+1,z,0 from unnest(array['city','outer','business']) z
    on conflict(delivery_day,zone) do update set max_orders=excluded.max_orders;
  for i in 1..3 loop
    k := ids[i]; item := doc->'items'->k;
    current_line := retail_private.line_price(k,0,'pickup',item,t);
    if current_line is distinct from amounts[i] or retail_private.line_price(k,0,'delivery',item,t) is not null
      or retail_private.line_price(k,0,'pickup',item,timestamptz '2026-12-19 23:59:59+09') is distinct from amounts[i]
      then raise exception 'Incorrect timed price or delivery %',k; end if;
  end loop;
  if exists(select from jsonb_each(rates) x where x.key like '%strawberry%' and not (x.key=any(ids))
    and retail_private.available(x.value,t at time zone 'Asia/Seoul',sale))
    then raise exception 'Extra berry enabled'; end if;
  select jsonb_object_agg(pid, retail_private.line_price(pid,0,'pickup',doc->'items'->pid,timestamptz '2026-12-20 00:00+09'))
    into after_midnight from jsonb_object_keys(rates) pid where pid like '%strawberry%' and pid<>ids[1];
  if before_midnight is distinct from after_midnight
     or retail_private.line_price(ids[1],0,'pickup',doc->'items'->ids[1],timestamptz '2026-12-20 00:00+09') is not null
    then raise exception 'Midnight restore mismatch'; end if;
  -- 기존 판매 확정과 동일한 처리를 한 번만 한다. 푸시가 꺼진 회차만 허용한다.
  insert into purchase_wait.release(day,revision,published_at,received) values(d,doc->>'updatedAt',t,'{}'::jsonb);
  update purchase_wait.request r set offer=purchase_wait.quote(r.lines,r.mode,doc,t),state='ready',updated_at=t
    where day=d and state='pending' and expires_at>t;
  update purchase_wait.request r set state='closed' where day=d and state='ready'
    and not exists(select from jsonb_array_elements(r.offer) a where a->'available'='true'::jsonb);
  if purchase_wait.is_closed('pickup',clock_timestamp()) then raise exception 'Pickup still closed'; end if;
end $night$;
