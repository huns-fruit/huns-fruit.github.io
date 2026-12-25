-- A. 먼저 단독 적용. B는 새 화면 확인 후 별도로 실행한다.
begin;
set local lock_timeout = '5s';
lock table public.app_state in share row exclusive mode;

create table retail_private.customer_phone_blocks (
  id uuid primary key default gen_random_uuid(),
  h text not null unique check (h ~ '^[0-9a-f]{64}$'),
  label text,
  added_ms bigint,
  fixed boolean not null default false,
  from_catalog boolean not null default false
);
create unique index customer_phone_one_default on retail_private.customer_phone_blocks(fixed) where fixed;
alter table retail_private.customer_phone_blocks enable row level security;
revoke all on retail_private.customer_phone_blocks from public, anon, authenticated;

-- 빈 명단과 손상된 문서를 구분한다. 오류 메시지에 항목 값을 넣지 않는다.
create function retail_private.catalog_blocks(doc jsonb)
returns table(h text, label text, added_ms bigint)
language plpgsql immutable set search_path = '' as $$
declare
  part jsonb := doc #> '{items,_blocked_phones}';
  entry jsonb;
  seen text[] := '{}';
begin
  if jsonb_typeof(doc->'items') is distinct from 'object' then
    raise exception '상품 문서 확인 필요';
  end if;
  if part is null then return; end if;
  if jsonb_typeof(part->'list') is distinct from 'array' then
    raise exception '차단 목록 형식 확인 필요';
  end if;
  for entry in select value from jsonb_array_elements(part->'list') loop
    if jsonb_typeof(entry->'h') is distinct from 'string'
       or entry->>'h' !~ '^[0-9a-f]{64}$' or (entry->>'h') = any(seen)
       or coalesce(jsonb_typeof(entry->'label'),'null') not in ('string','null')
       or (entry->>'at' is not null and entry->>'at' !~ '^[0-9]{1,15}$') then
      raise exception '차단 항목 형식 또는 중복 확인 필요';
    end if;
    seen := array_append(seen,entry->>'h');
    return query select entry->>'h', entry->>'label', (entry->>'at')::bigint;
  end loop;
end $$;
revoke all on function retail_private.catalog_blocks(jsonb) from public, anon, authenticated;

-- 기존 DB 함수 본문에서 정확히 한 건만 읽는다. 파일이나 실행 결과에 내보내지 않는다.
do $copy$
declare src text; seed text; doc jsonb; n bigint;
begin
  if not exists (select from public.sec_settings where id=1 and enabled) then
    raise exception '주문 보안 설정 확인 필요';
  end if;
  select prosrc into strict src from pg_proc where oid='public.sec_phone_blocked(text)'::regprocedure;
  select count(*) into n from regexp_matches(src,'[0-9a-fA-F]{64}','g');
  seed := substring(src from $re$(?i)\mif\s+h\s*=\s*'([0-9a-f]{64})'\s+then\s+return\M$re$);
  if n <> 1 or seed is null or seed !~ '^[0-9a-f]{64}$' or
     strpos(src,'sec_blocked_phones')=0 or strpos(src,'_blocked_phones')=0
     or strpos(src,'retail_catalog')=0 then
    raise exception '기존 차단 함수가 예상과 다릅니다. 기본 1건 이관 중단';
  end if;
  select value into strict doc from public.app_state where key='retail_catalog';
  insert into retail_private.customer_phone_blocks(h, label, added_ms, from_catalog)
    select h, label, added_ms, true from retail_private.catalog_blocks(doc);
  insert into retail_private.customer_phone_blocks(h,fixed) values(seed,true)
    on conflict(h) do update set fixed=true;
  if (select count(*) from retail_private.catalog_blocks(doc)) <>
     (select count(*) from retail_private.customer_phone_blocks where from_catalog)
     or not exists (select from retail_private.customer_phone_blocks where fixed and h=seed) then
    raise exception '기본 또는 상품 문서 차단 건수 불일치';
  end if;
end $copy$;

-- A에서는 기존 보안 표, DB에서 옮긴 기본 1건, 상품 문서, 신규 비공개 차단을 모두 적용한다.
create or replace function public.sec_phone_blocked(p_digits text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare reason_text text; digest_key text;
begin
  select coalesce(reason,'차단된 번호') into reason_text from public.sec_blocked_phones where phone=p_digits;
  if found then return reason_text; end if;
  digest_key := public.sec_phone_hash(p_digits);
  if exists (select from retail_private.customer_phone_blocks b where b.h=digest_key)
    or exists (select from public.app_state a,
      lateral jsonb_array_elements(a.value #> '{items,_blocked_phones,list}') e
      where a.key='retail_catalog' and e->>'h'=digest_key)
  then return '주문 차단'; end if;
  return null;
end $$;
revoke all on function public.sec_phone_blocked(text), public.sec_phone_hash(text)
  from public, anon, authenticated;

-- 구버전의 '막기'는 방금 추가한 단일 항목만 비공개로 접수한다.
-- 지난 전체 문서, 해제 시도, 손상된 명단은 성공으로 응답하지 않는다.
create function retail_private.accept_legacy_block(incoming jsonb, previous jsonb)
returns void language plpgsql set search_path = '' as $$
declare extra record; additions integer := 0;
begin
  if not public.sec_is_admin() then raise exception '관리자 화면을 새로 열어 주세요' using errcode='42501'; end if;
  if exists (
    select h from retail_private.catalog_blocks(previous)
    except select h from retail_private.catalog_blocks(incoming)
  ) then raise exception '차단 해제는 새 관리자 화면에서 다시 해 주세요'; end if;
  for extra in
    select n.* from retail_private.catalog_blocks(incoming) n
    where not exists (select from retail_private.catalog_blocks(previous) o where o.h=n.h)
  loop
    additions := additions + 1;
    if additions > 1 or extra.added_ms is null or
       abs(extra.added_ms - extract(epoch from clock_timestamp())*1000) > 300000 then
      raise exception '오래된 차단 정보입니다. 새 관리자 화면에서 차단을 확인해 주세요';
    end if;
    insert into retail_private.customer_phone_blocks(h,label,added_ms)
      values(extra.h,extra.label,extra.added_ms) on conflict(h) do nothing;
  end loop;
  if additions <> 1 then raise exception '새 관리자 화면에서 차단을 다시 확인해 주세요'; end if;
end $$;
revoke all on function retail_private.accept_legacy_block(jsonb,jsonb) from public, anon, authenticated;

-- 새 화면의 일반 상품 저장에는 명단이 없다. B 전까지 기존 부분만 보존한다.
create function retail_private.guard_catalog_blocks() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  prev jsonb := '{"items":{}}';
  prior_list jsonb;
  incoming jsonb := new.value #> '{items,_blocked_phones}';
begin
  if tg_op='UPDATE' and old.key='retail_catalog' then
    prev := old.value;
    prior_list := prev #> '{items,_blocked_phones}';
  end if;
  if new.key <> 'retail_catalog' then
    if prior_list is not null then raise exception '차단 항목 이동 금지'; end if;
    return new;
  end if;
  if incoming is not null and incoming is distinct from prior_list then
    perform retail_private.accept_legacy_block(new.value,prev);
  end if;
  if prior_list is not null then
    -- 새 화면에서 실제 해제한 행만 지운다. 누락·덮어쓰기는 B의 독립 검증에서 재확인한다.
    if pg_trigger_depth() > 1 and public.sec_is_admin() then
      if (select count(*) from retail_private.catalog_blocks(prev) s
          where not exists (select from retail_private.customer_phone_blocks b where b.h=s.h)) > 1
      then raise exception '기존 목록 대조 실패. 차단 해제 중단'; end if;
      prior_list := jsonb_set(prior_list,'{list}',coalesce((
        select jsonb_agg(e order by pos) from jsonb_array_elements(prior_list->'list') with ordinality a(e,pos)
        where exists (select from retail_private.customer_phone_blocks b where b.h=e->>'h')
      ),'[]'));
    end if;
    new.value := jsonb_set(new.value,'{items,_blocked_phones}',prior_list);
  elsif incoming is not null then
    new.value := new.value #- '{items,_blocked_phones}';
  end if;
  return new;
end $$;
revoke all on function retail_private.guard_catalog_blocks() from public, anon, authenticated;
create trigger zz_retail_block_guard before insert or update on public.app_state
for each row execute function retail_private.guard_catalog_blocks();

-- A 중 해제는 기존 문서와 같은 트랜잭션으로 처리한다. B에서 이 연결을 지운다.
create function retail_private.remove_legacy_block() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.from_catalog then
    update public.app_state set value=jsonb_set(value,'{updatedAt}',
      to_jsonb(greatest((value->>'updatedAt')::bigint+1,(extract(epoch from clock_timestamp())*1000)::bigint))),
      updated_at=clock_timestamp() where key='retail_catalog';
  end if;
  return old;
end $$;
revoke all on function retail_private.remove_legacy_block() from public, anon, authenticated;
create trigger remove_legacy_block after delete on retail_private.customer_phone_blocks
for each row execute function retail_private.remove_legacy_block();


-- 주문/접수 카드에 대응하는 번호만 되돌려 주며 저장용 해시는 반환하지 않는다.
create function public.retail_customer_blocks(
  p_action text default 'list', p_phone text default null, p_label text default null,
  p_id uuid default null, p_phones text[] default '{}'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_email text := public.sec_require_admin();
  digits text;
  result jsonb;
begin
  if p_action='block' then
    digits := public.sec_digits(p_phone);
    if digits !~ '^[0-9]{9,11}$' then raise exception '번호를 확인해 주세요'; end if;
    insert into retail_private.customer_phone_blocks(h,label,added_ms)
    values(public.sec_phone_hash(digits),left(p_label,100),(extract(epoch from clock_timestamp())*1000)::bigint)
    on conflict(h) do nothing;
  elsif p_action='release' then
    delete from retail_private.customer_phone_blocks where id=p_id and not fixed;
    if not found then raise exception '기본 차단이거나 목록이 변경되었습니다'; end if;
  elsif p_action is distinct from 'list' then
    raise exception '지원하지 않는 작업';
  end if;
  if p_action <> 'list' then
    insert into public.order_security_log(kind,result,actor,action)
      values('setting','done',actor_email,case when p_action='block' then '주문 차단' else '주문 차단 해제' end);
  end if;
  with shown as materialized (
    select distinct public.sec_digits(t) as digits_seen, public.sec_phone_hash(public.sec_digits(t)) as h
    from unnest(p_phones) t where length(public.sec_digits(t)) between 9 and 11
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',b.id,'label',b.label,'at',b.added_ms,'fixed',b.fixed,'phone',s.digits_seen
  ) order by b.fixed desc,b.added_ms desc,b.id),'[]') into result
  from retail_private.customer_phone_blocks b left join shown s using(h);
  return result;
end $$;
revoke all on function public.retail_customer_blocks(text,text,text,uuid,text[]) from public,anon,authenticated;
grant execute on function public.retail_customer_blocks(text,text,text,uuid,text[]) to authenticated;

-- 카드 준비: 승인이나 재고 변경 없이 유효한 주문서만 심사한다.
-- 유효한 주문서만 집계한다. 번호는 해시로만 저장하고 IP가 없으면 번호 한도만 적용한다.
create table retail_private.card_prepare_attempts (
  at_time timestamptz not null default clock_timestamp(),
  phone_key text not null,
  ip_key bigint
);
create index card_prepare_phone_time on retail_private.card_prepare_attempts(phone_key, at_time);
create index card_prepare_ip_time on retail_private.card_prepare_attempts(ip_key, at_time) where ip_key is not null;
create index card_prepare_time on retail_private.card_prepare_attempts(at_time);
alter table retail_private.card_prepare_attempts enable row level security;
revoke all on retail_private.card_prepare_attempts from public, anon, authenticated;

create function public.retail_card_prepare(p_order jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  refused constant jsonb := '{"ready":false}';
  mode_key text := p_order->>'mode';
  digits text := public.sec_digits(p_order->>'phone');
  client_ip text := nullif(btrim(public.sec_client_ip()),'');
  v_phone_key text;
  v_ip_key bigint;
  cutoff timestamptz;
  doc jsonb; line jsonb; unit_price numeric; amount numeric := 0; qty int;
  stamp timestamptz := clock_timestamp();
begin
  if jsonb_typeof(p_order) is distinct from 'object' or octet_length(p_order::text)>100000
     or p_order->>'pay' is distinct from '카드(토스페이먼츠)'
     or coalesce(p_order->>'no','') !~ '^HN[0-9]{8}-[0-9]{6}$'
     or coalesce(digits,'') !~ '^[0-9]{9,11}$' or coalesce(mode_key,'') not in ('delivery','pickup')
     or length(btrim(coalesce(p_order->>'name',''))) not between 1 and 40
     or (mode_key='delivery' and btrim(coalesce(p_order->>'addr',''))='')
     or jsonb_typeof(p_order->'items') is distinct from 'array'
     or coalesce(p_order->>'total','') !~ '^[1-9][0-9]{0,7}$'
     or p_order->>'sub' is distinct from p_order->>'total'
  then return refused; end if;
  if jsonb_array_length(p_order->'items') not between 1 and 80 then return refused; end if;
  select value into doc from public.app_state where key='retail_catalog';
  if not found then return refused; end if;
  for line in select value from jsonb_array_elements(p_order->'items') loop
    if coalesce(line->>'qty','') !~ '^[1-9][0-9]{0,2}$'
       or coalesce(line->>'oi','') !~ '^[0-9]{0,6}$'
       or coalesce(line->>'pid','')='' then return refused; end if;
    qty := (line->>'qty')::int;
    unit_price := retail_private.line_price(line->>'pid',nullif(line->>'oi','')::int,mode_key,
                                           doc->'items'->(line->>'pid'),stamp);
    if unit_price is null or line->'price' is distinct from to_jsonb(unit_price)
       or line->'sum' is distinct from to_jsonb(unit_price*qty)
       or doc->'items'->(line->>'pid')->'soldout'='true'::jsonb then return refused; end if;
    amount := amount + unit_price*qty;
  end loop;
  if amount <> (p_order->>'total')::numeric or amount>10000000 or (mode_key='pickup' and amount<20000)
    then return refused; end if;

  -- 잠금 종류를 분리하고 항상 번호 → IP 순서로 획득한다.
  v_phone_key := public.sec_phone_hash(digits);
  perform pg_advisory_xact_lock(hashtext('retail-card-prepare:phone'), hashtext(v_phone_key));
  if client_ip is not null then
    v_ip_key := hashtextextended(client_ip,0);
    perform pg_advisory_xact_lock(hashtext('retail-card-prepare:ip'), hashtext(client_ip));
  end if;
  cutoff := clock_timestamp() - interval '10 minutes';
  if (select count(*) from retail_private.card_prepare_attempts
       where phone_key = v_phone_key and at_time > cutoff) >= 10
     or (v_ip_key is not null and (select count(*) from retail_private.card_prepare_attempts
       where ip_key = v_ip_key and at_time > cutoff) >= 30)
  then return '{"ready":false,"retry":true}'::jsonb; end if;

  -- 만료분은 집계에서 이미 제외했다. 다른 요청이 정리 중인 행은 기다리지 않는다.
  with expired as (
    select ctid from retail_private.card_prepare_attempts
    where at_time <= cutoff order by at_time limit 100 for update skip locked
  )
  delete from retail_private.card_prepare_attempts a using expired where a.ctid = expired.ctid;
  insert into retail_private.card_prepare_attempts(phone_key, ip_key) values(v_phone_key, v_ip_key);
  if public.sec_phone_blocked(digits) is not null
     or exists (select from public.sec_blocked_ips where ip=client_ip)
     or exists (select from retail_private.retail_order_blocked_names where name=btrim(p_order->>'name'))
     or exists (select from public.retail_orders where id=p_order->>'no')
  then return refused; end if;
  return jsonb_build_object('ready',true,'no',p_order->>'no');
end $$;
revoke all on function public.retail_card_prepare(jsonb) from public, anon, authenticated;
grant execute on function public.retail_card_prepare(jsonb) to anon, authenticated;

-- 기존 손님 화면의 사진 접수 제한도 명단을 보내지 않고 유지한다.
-- 이미 접수된 건의 재시도는 claim_guardian.submit에서 insert 전에 끝난다.
create function retail_private.guard_blocked_claim() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.id like 'CL-%' and exists (
    select from retail_private.customer_phone_blocks
    where h=public.sec_phone_hash(public.sec_digits(new.data->>'phone'))
  ) then raise exception '접수 정보를 확인해 주세요' using errcode='22023'; end if;
  return new;
end $$;
revoke all on function retail_private.guard_blocked_claim() from public, anon, authenticated;
create trigger retail_blocked_claim before insert on public.retail_claims
  for each row execute function retail_private.guard_blocked_claim();

notify pgrst,'reload schema';
commit;
