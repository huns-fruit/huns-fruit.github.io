-- 소매몰 회원: 전화번호 가입, 회원가, 광고 문자 (2026-12-26 제작)
-- place_order 본문은 바꾸지 않는다. 줄 가격 함수(line_price)를 감싸서, 서버가 회원으로 확인한 주문에만 회원가를 쓴다.
-- 처음에는 꺼진 상태(member_settings.enabled = false)로 들어가므로 이 SQL 만 적용해도 손님 화면은 그대로다.
-- 되돌리기: supabase/migrations/operations/20261226_retail_members_rollback.sql
begin;

-- ── 1. 표 (모두 비공개 스키마, 함수로만 접근) ──
create table retail_private.member_settings(
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  optout_080 text check (optout_080 ~ '^080[0-9]{7,8}$'),
  test_phone text check (test_phone ~ '^010[0-9]{8}$'),
  sms_price int not null default 18 check (sms_price between 1 and 500),
  lms_price int not null default 45 check (lms_price between 1 and 500),
  month_limit int not null default 50000 check (month_limit between 0 and 5000000),
  code_day_limit int not null default 300 check (code_day_limit between 1 and 5000),
  function_url text,
  terms_version text not null default '2026-12-26'
);
insert into retail_private.member_settings default values;

create table retail_private.members(
  id uuid primary key default gen_random_uuid(),
  phone text not null unique check (phone ~ '^010[0-9]{8}$'),
  name text not null check (length(name) between 1 and 40),
  terms_at timestamptz not null default now(),
  terms_version text not null,
  ad_ok boolean not null default false,
  ad_at timestamptz,
  ad_off_at timestamptz,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  check (not ad_ok or ad_at is not null)
);
create table retail_private.member_codes(
  id uuid primary key default gen_random_uuid(),
  phone text not null, code_hash text not null, ip text,
  tries int not null default 0, used_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);
create index on retail_private.member_codes(phone, created_at desc);
create index on retail_private.member_codes(created_at);
create table retail_private.member_tickets(
  ticket_hash text primary key, phone text not null,
  created_at timestamptz not null default clock_timestamp()
);
create table retail_private.member_sessions(
  token_hash text primary key,
  member_id uuid not null references retail_private.members(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '180 days'
);
create index on retail_private.member_sessions(member_id);
-- 동의·철회 기록: 탈퇴해도 남기되 전화번호 대신 되돌릴 수 없는 값만 둔다
create table retail_private.member_consent_log(
  id bigint generated always as identity primary key,
  at timestamptz not null default clock_timestamp(),
  phone_key text not null,
  action text not null check (action in ('join','ad_in','ad_out','leave')),
  via text not null check (via in ('member','owner')),
  version text, ip text
);
create table retail_private.member_prices(
  product_id text primary key, price int not null check (price between 100 and 10000000),
  updated_at timestamptz not null default now(), updated_by text
);
create table retail_private.member_push(
  subscription_id uuid primary key references public.push_subscriptions(id) on delete cascade,
  member_id uuid not null references retail_private.members(id) on delete cascade
);
create index on retail_private.member_push(member_id);
create table retail_private.member_card_tickets(
  order_no text primary key,
  member_id uuid not null references retail_private.members(id) on delete cascade,
  total bigint not null, created_at timestamptz not null default clock_timestamp()
);
create table retail_private.sms_sends(
  id bigint generated always as identity primary key,
  target text not null check (target in ('all','test')),
  audience text not null check (audience in ('all','recent','quiet')),
  skip_push boolean not null default false,
  body text not null, full_text text not null,
  kind text not null check (kind in ('SMS','LMS')), unit_price int not null,
  status text not null check (status in ('queued','scheduled','sending','done','failed','canceled')),
  scheduled_at timestamptz, created_at timestamptz not null default clock_timestamp(),
  created_by text, started_at timestamptz, finished_at timestamptz,
  planned int not null default 0, total int not null default 0, accepted int not null default 0,
  failed int not null default 0, unknown int not null default 0, error text
);
create table retail_private.sms_deliveries(
  id bigint generated always as identity primary key,
  send_id bigint not null references retail_private.sms_sends(id) on delete cascade,
  member_id uuid references retail_private.members(id) on delete set null,
  status text not null default 'sending' check (status in ('sending','accepted','failed','unknown')),
  error text, at timestamptz not null default clock_timestamp(),
  unique (send_id, member_id)
);
do $$ declare t text; begin
  foreach t in array array['member_settings','members','member_codes','member_tickets','member_sessions','member_consent_log',
    'member_prices','member_push','member_card_tickets','sms_sends','sms_deliveries'] loop
    execute format('alter table retail_private.%I enable row level security', t);
    execute format('revoke all on retail_private.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ── 2. 회원가: 기존 가격 함수를 감싼다 ──
do $$ declare r text; begin
  if to_regprocedure('retail_private.line_price_regular(text,integer,text,jsonb,timestamptz)') is not null then
    raise exception 'line_price_regular 가 이미 있음';
  end if;
  alter function retail_private.line_price(text,integer,text,jsonb,timestamptz) rename to line_price_regular;
  execute $f$
  create function retail_private.line_price(product_id text, option_index integer, mode text, overrides jsonb, ordered_at timestamptz)
  returns numeric language plpgsql stable set search_path = '' as $body$
  declare
    regular numeric := retail_private.line_price_regular(product_id, option_index, mode, overrides, ordered_at);
    special int;
  begin
    -- 이 표시는 회원을 확인한 서버 함수만 켤 수 있다
    if regular is null or coalesce(current_setting('huns.member_price', true), '') <> '1' then return regular; end if;
    select mp.price into special from retail_private.member_prices mp
      where mp.product_id = line_price.product_id
        and not exists (select from retail_private.price_catalog c where c.singleton and c.products->mp.product_id ? 'opts');
    -- 잘못 넣은 값 방어: 지금 가격보다 비싸거나 절반도 안 되는 회원가는 쓰지 않는다 (화면 js/member.js 도 같은 규칙)
    if special is null or special >= regular or special * 2 < regular then return regular; end if;
    return special;
  end $body$ $f$;
  revoke all on function retail_private.line_price(text,integer,text,jsonb,timestamptz) from public;
  foreach r in array array['anon','authenticated','service_role'] loop
    if has_function_privilege(r, 'retail_private.line_price_regular(text,integer,text,jsonb,timestamptz)', 'execute') then
      execute format('grant execute on function retail_private.line_price(text,integer,text,jsonb,timestamptz) to %I', r);
    else
      execute format('revoke all on function retail_private.line_price(text,integer,text,jsonb,timestamptz) from %I', r);
    end if;
  end loop;
end $$;

-- ── 3. 안에서만 쓰는 함수 ──
create function retail_private.member_hash(p text) returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(coalesce(p,''),'UTF8')),'hex') $$;
create function retail_private.member_secret() returns text language sql volatile set search_path = '' as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') $$;
create function retail_private.member_log(p_phone text, p_action text, p_via text) returns void
language sql set search_path = '' as $$
  insert into retail_private.member_consent_log(phone_key,action,via,version,ip)
  select public.sec_phone_hash(p_phone), p_action, p_via, terms_version, public.sec_client_ip() from retail_private.member_settings $$;
create function retail_private.member_of(p_token text) returns retail_private.members
language plpgsql set search_path = '' as $$
declare m retail_private.members; s retail_private.member_sessions;
begin
  if coalesce(p_token,'') !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into s from retail_private.member_sessions
    where token_hash = retail_private.member_hash(p_token) and expires_at > now();
  if not found then return null; end if;
  if s.last_seen_at < now() - interval '1 day' then
    update retail_private.member_sessions set last_seen_at = now(), expires_at = now() + interval '180 days' where token_hash = s.token_hash;
    update retail_private.members set last_seen_at = now() where id = s.member_id;
  end if;
  select * into m from retail_private.members where id = s.member_id;
  return m;
end $$;
create function retail_private.member_open(p_member uuid) returns text language plpgsql set search_path = '' as $$
declare t text := retail_private.member_secret();
begin
  insert into retail_private.member_sessions(token_hash, member_id) values (retail_private.member_hash(t), p_member);
  update retail_private.members set last_seen_at = now() where id = p_member;
  -- 한 사람이 기기 10대까지
  delete from retail_private.member_sessions where token_hash in (
    select token_hash from retail_private.member_sessions where member_id = p_member order by last_seen_at desc, created_at desc offset 10);
  return t;
end $$;

-- ── 4. 인증번호 (문자 발송 함수만 부른다) ──
create function public.member_code_request(p_phone text, p_ip text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s retail_private.member_settings; d text := public.sec_digits(p_phone);
  code text; rid uuid := gen_random_uuid(); last timestamptz; hour int; day int;
begin
  select * into s from retail_private.member_settings;
  if not s.enabled then return '{"ok":false,"code":"off","msg":"회원가입을 준비하고 있어요."}'; end if;
  if coalesce(d,'') !~ '^010[0-9]{8}$' then return '{"ok":false,"code":"phone","msg":"010으로 시작하는 휴대폰번호를 확인해 주세요."}'; end if;
  if public.sec_phone_blocked(d) is not null then
    return '{"ok":false,"code":"blocked","msg":"이 번호로는 가입할 수 없어요. 가게(033-765-1531)로 문의해 주세요."}';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('member-code',0));
  select max(created_at), count(*) filter (where created_at > now() - interval '1 hour'), count(*)
    into last, hour, day from retail_private.member_codes where phone = d and created_at > now() - interval '1 day';
  if last > clock_timestamp() - interval '60 seconds' then
    return '{"ok":false,"code":"wait","msg":"인증번호를 방금 보냈어요. 1분 뒤에 다시 받을 수 있어요."}';
  end if;
  if hour >= 5 or day >= 10
     or (p_ip is not null and (select count(*) from retail_private.member_codes where ip = p_ip and created_at > now() - interval '1 hour') >= 20)
     or (select count(*) from retail_private.member_codes where created_at > now() - interval '1 day') >= s.code_day_limit then
    return '{"ok":false,"code":"many","msg":"인증번호를 너무 많이 요청했어요. 나중에 다시 시도해 주세요."}';
  end if;
  code := lpad(((('x' || substr(replace(gen_random_uuid()::text,'-',''),1,8))::bit(32)::bigint) % 1000000)::text, 6, '0');
  insert into retail_private.member_codes(id,phone,code_hash,ip) values (rid, d, retail_private.member_hash(rid || ':' || code), left(p_ip,64));
  return jsonb_build_object('ok',true,'id',rid,'phone',d,'text','[훈이네과일야채] 인증번호 ' || code || ' (3분 안에 입력)');
end $$;

create function public.member_verify(p_phone text, p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d text := public.sec_digits(p_phone); c retail_private.member_codes; m retail_private.members; t text;
begin
  if coalesce(d,'') !~ '^010[0-9]{8}$' or coalesce(p_code,'') !~ '^[0-9]{6}$' then
    return '{"ok":false,"code":"wrong","msg":"인증번호 6자리를 확인해 주세요."}'; end if;
  select * into c from retail_private.member_codes where phone = d order by created_at desc limit 1 for update;
  if not found or c.used_at is not null or c.created_at < clock_timestamp() - interval '3 minutes' then
    return '{"ok":false,"code":"expired","msg":"인증번호 시간이 지났어요. 다시 받아 주세요."}'; end if;
  if c.tries >= 5 then return '{"ok":false,"code":"expired","msg":"여러 번 틀렸어요. 인증번호를 다시 받아 주세요."}'; end if;
  if c.code_hash <> retail_private.member_hash(c.id || ':' || p_code) then
    update retail_private.member_codes set tries = tries + 1 where id = c.id;
    return '{"ok":false,"code":"wrong","msg":"인증번호가 달라요. 다시 확인해 주세요."}';
  end if;
  update retail_private.member_codes set used_at = clock_timestamp() where id = c.id;
  select * into m from retail_private.members where phone = d;
  if found then return jsonb_build_object('ok',true,'token',retail_private.member_open(m.id)); end if;
  t := retail_private.member_secret();
  insert into retail_private.member_tickets(ticket_hash,phone) values (retail_private.member_hash(t), d);
  return jsonb_build_object('ok',true,'join',t);
end $$;

create function public.member_join(p_ticket text, p_name text, p_terms boolean, p_age boolean, p_ad boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d text; n text := btrim(coalesce(p_name,'')); s retail_private.member_settings; mid uuid;
begin
  select * into s from retail_private.member_settings;
  if not s.enabled then return '{"ok":false,"code":"off","msg":"회원가입을 준비하고 있어요."}'; end if;
  if length(n) not between 1 and 40 or n ~ '[<>[:cntrl:]]' then return '{"ok":false,"code":"name","msg":"이름을 확인해 주세요."}'; end if;
  if p_terms is not true or p_age is not true then return '{"ok":false,"code":"terms","msg":"필수 항목에 동의해 주세요."}'; end if;
  delete from retail_private.member_tickets where ticket_hash = retail_private.member_hash(p_ticket)
    and created_at > clock_timestamp() - interval '15 minutes' returning phone into d;
  if d is null then return '{"ok":false,"code":"expired","msg":"시간이 지났어요. 인증번호를 다시 받아 주세요."}'; end if;
  insert into retail_private.members(phone,name,terms_version,ad_ok,ad_at)
    values (d,n,s.terms_version,coalesce(p_ad,false),case when p_ad then now() end)
    on conflict (phone) do nothing returning id into mid;
  if mid is null then select id into mid from retail_private.members where phone = d;
  else
    perform retail_private.member_log(d,'join','member');
    if p_ad then perform retail_private.member_log(d,'ad_in','member'); end if;
  end if;
  return jsonb_build_object('ok',true,'token',retail_private.member_open(mid));
end $$;

-- ── 5. 손님 화면이 쓰는 함수 ──
create function public.member_shop() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('enabled',enabled,'prices',case when enabled then
    coalesce((select jsonb_object_agg(product_id,price) from retail_private.member_prices),'{}') else '{}'::jsonb end)
  from retail_private.member_settings $$;

create function public.member_me(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m retail_private.members := retail_private.member_of(p_token); addr jsonb; orders jsonb;
begin
  if m.id is null then return '{"ok":false,"code":"member_login"}'; end if;
  -- 주소는 이 회원으로 로그인해 넣은 주문에서만 가져온다
  select jsonb_build_object('addr',o.data->>'addr','zone',o.data->>'zone') into addr from public.retail_orders o
    where o.data->>'memberId' = m.id::text and public.sec_digits(o.data->>'phone') = m.phone and o.data->>'mode' = 'delivery'
      and o.created_at > now() - interval '1 year' order by o.created_at desc limit 1;
  select coalesce(jsonb_agg(x.j order by x.at desc),'[]') into orders from (
    select o.created_at as at, jsonb_build_object('no',o.id,'at',o.created_at,'status',o.status,'mode',o.data->>'mode','total',o.data->'total',
      'items',(select coalesce(jsonb_agg(jsonb_build_object('pid',i->>'pid','oi',i->'oi','qty',i->'qty','name',i->>'name','opt',i->>'opt')),'[]')
        from jsonb_array_elements(case when jsonb_typeof(o.data->'items')='array' then o.data->'items' else '[]' end) i)) as j
    from public.retail_orders o where public.sec_digits(o.data->>'phone') = m.phone and o.created_at > now() - interval '180 days'
    order by o.created_at desc limit 10) x;
  return jsonb_build_object('ok',true,'name',m.name,'phone',m.phone,'ad',m.ad_ok,'adAt',m.ad_at,'since',m.created_at,'last',addr,'orders',orders);
end $$;

create function public.member_update(p_token text, p_name text, p_ad boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m retail_private.members := retail_private.member_of(p_token); n text := btrim(coalesce(p_name,m.name));
begin
  if m.id is null then return '{"ok":false,"code":"member_login"}'; end if;
  if length(n) not between 1 and 40 or n ~ '[<>[:cntrl:]]' then return '{"ok":false,"code":"name","msg":"이름을 확인해 주세요."}'; end if;
  update retail_private.members set name = n,
    ad_ok = coalesce(p_ad,ad_ok), ad_at = case when p_ad then now() else ad_at end,
    ad_off_at = case when p_ad is false and ad_ok then now() else ad_off_at end where id = m.id;
  if p_ad is not null and (p_ad or m.ad_ok) then
    perform retail_private.member_log(m.phone, case when p_ad then 'ad_in' else 'ad_out' end, 'member');
  end if;
  return jsonb_build_object('ok',true,'at',now());
end $$;
create function public.member_logout(p_token text) returns void language sql security definer set search_path = '' as $$
  delete from retail_private.member_sessions where token_hash = retail_private.member_hash(p_token) $$;
create function public.member_leave(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m retail_private.members := retail_private.member_of(p_token);
begin
  if m.id is null then return '{"ok":false,"code":"member_login"}'; end if;
  perform retail_private.member_log(m.phone,'leave','member');
  delete from retail_private.member_codes where phone = m.phone and used_at is not null;
  delete from retail_private.members where id = m.id;
  return '{"ok":true}';
end $$;
create function public.member_link_push(p_token text, p_endpoint text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m retail_private.members := retail_private.member_of(p_token);
begin
  if m.id is null then return '{"ok":false,"code":"member_login"}'; end if;
  insert into retail_private.member_push(subscription_id,member_id)
    select id, m.id from public.push_subscriptions where endpoint = p_endpoint and active
    on conflict (subscription_id) do update set member_id = excluded.member_id;
  return jsonb_build_object('ok',found);
end $$;

-- ── 6. 주문: 회원 확인 → 회원가 표시 켜기 → 기존 주문 함수 ──
create function retail_private.member_place(p_member uuid, p_order jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare r jsonb;
begin
  perform set_config('huns.member_price', case when (select enabled from retail_private.member_settings) then '1' else '' end, true);
  r := public.place_order(p_order || jsonb_build_object('memberId',p_member,'member',true));
  perform set_config('huns.member_price','',true);
  return r;
end $$;
create function public.place_member_order(p_token text, p_order jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m retail_private.members := retail_private.member_of(p_token);
begin
  if m.id is null then
    return '{"ok":false,"code":"member_login","msg":"로그인이 끝났어요. 다시 로그인하거나 일반 가격으로 주문해 주세요."}'; end if;
  if jsonb_typeof(p_order) is distinct from 'object' then return public.place_order(p_order); end if;
  if public.sec_phone_blocked(m.phone) is not null then
    return '{"ok":false,"code":"blocked_phone","msg":"온라인 주문을 받을 수 없어요. 가게(033-765-1531)로 문의해 주세요."}'; end if;
  return retail_private.member_place(m.id, p_order);
end $$;
-- 카드: 결제창을 열기 전에 회원과 금액을 적어 두고, 승인된 뒤 결제 서버가 그 기록으로 접수한다
create function public.member_card_prepare(p_token text, p_order jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m retail_private.members := retail_private.member_of(p_token); r jsonb;
begin
  if m.id is null then return '{"ready":false,"code":"member_login"}'; end if;
  if public.sec_phone_blocked(m.phone) is not null then return '{"ready":false}'; end if;
  perform set_config('huns.member_price', case when (select enabled from retail_private.member_settings) then '1' else '' end, true);
  r := public.retail_card_prepare(p_order);
  perform set_config('huns.member_price','',true);
  if r->'ready' = 'true'::jsonb then
    delete from retail_private.member_card_tickets where created_at < now() - interval '1 day';
    insert into retail_private.member_card_tickets(order_no,member_id,total) values (p_order->>'no',m.id,(p_order->>'total')::bigint)
      on conflict (order_no) do update set total = excluded.total, created_at = excluded.created_at
        where member_card_tickets.member_id = excluded.member_id;
    if not found then return '{"ready":false}'; end if;
  end if;
  return r;
end $$;
create function public.place_member_card_order(p_order jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t retail_private.member_card_tickets;
begin
  select * into t from retail_private.member_card_tickets
    where order_no = p_order->>'no' and total = (p_order->>'total')::bigint and created_at > now() - interval '2 hours';
  if not found then return public.place_order(p_order - 'member' - 'memberId'); end if;
  return retail_private.member_place(t.member_id, p_order);
end $$;

-- ── 7. 문자 ──
-- 야간 광고 금지(밤 9시~아침 8시)에 여유를 둬 저녁 8시 반까지만 보낸다
create function retail_private.sms_closed(p_at timestamptz) returns boolean language sql immutable set search_path = '' as $$
  select (p_at at time zone 'Asia/Seoul')::time < time '08:00' or (p_at at time zone 'Asia/Seoul')::time >= time '20:30' $$;
create function retail_private.sms_text(p_body text) returns text language sql stable set search_path = '' as $$
  select '(광고) 훈이네과일야채 033-765-1531' || E'\n' || btrim(p_body, E' \n\r\t') || E'\nwonjuhunine.com\n무료수신거부 ' || coalesce(optout_080,'080 번호 등록 전')
  from retail_private.member_settings $$;
create function retail_private.sms_bytes(p text) returns int language sql immutable set search_path = '' as $$
  select length(p) + length(regexp_replace(p, '[\x01-\x7f]', '', 'g')) $$;
create function retail_private.sms_people(p_audience text, p_skip_push boolean) returns setof retail_private.members
language sql stable set search_path = '' as $$
  select m.* from retail_private.members m
  where m.ad_ok and m.ad_at > now() - interval '2 years'
    and public.sec_phone_blocked(m.phone) is null
    and (p_audience = 'all' or (p_audience = 'recent') = exists (
      select from public.retail_orders o where o.created_at > now() - interval '30 days' and o.status not in ('canceled','cancelled')
        and public.sec_digits(o.data->>'phone') = m.phone))
    and not (p_skip_push and exists (select from retail_private.member_push x join public.push_subscriptions s on s.id = x.subscription_id
      where x.member_id = m.id and s.active and s.consent_ad)) $$;
create function retail_private.sms_month_cost() returns bigint language sql stable set search_path = '' as $$
  select coalesce(sum(unit_price * (case when status in ('queued','scheduled') then planned else greatest(total - failed, 0) end)),0)::bigint
  from retail_private.sms_sends where status <> 'canceled'
    and date_trunc('month', coalesce(scheduled_at,created_at) at time zone 'Asia/Seoul') = date_trunc('month', now() at time zone 'Asia/Seoul') $$;

create function public.sms_admin_quote(p_body text, p_audience text, p_skip_push boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s retail_private.member_settings; f text; b int; k text; n int;
begin
  perform public.push_require_admin();
  select * into s from retail_private.member_settings;
  if p_audience not in ('all','recent','quiet') then raise invalid_parameter_value; end if;
  f := retail_private.sms_text(coalesce(p_body,'')); b := retail_private.sms_bytes(f);
  k := case when b <= 90 then 'SMS' else 'LMS' end;
  select count(*) into n from retail_private.sms_people(p_audience, coalesce(p_skip_push,false));
  return jsonb_build_object('text',f,'bytes',b,'kind',k,'people',n,'unit',case k when 'SMS' then s.sms_price else s.lms_price end,
    'cost',n * case k when 'SMS' then s.sms_price else s.lms_price end,'month',retail_private.sms_month_cost(),'limit',s.month_limit,
    'closed',retail_private.sms_closed(now()));
end $$;

create function public.sms_admin_create(p_body text, p_audience text, p_skip_push boolean, p_target text, p_when timestamptz default null, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare who text := public.push_require_admin(); s retail_private.member_settings; q jsonb; at timestamptz := coalesce(p_when, now()); rid bigint; n int;
begin
  perform pg_advisory_xact_lock(hashtextextended('sms-create',0));
  select * into s from retail_private.member_settings;
  if p_target not in ('all','test') then raise invalid_parameter_value; end if;
  if length(btrim(coalesce(p_body,''))) < 2 then return '{"ok":false,"code":"empty","msg":"보낼 내용을 써 주세요."}'; end if;
  if p_body ~ '[\U00010000-\U0010FFFF]' then return '{"ok":false,"code":"emoji","msg":"문자에는 그림 문자(이모지)를 쓸 수 없어요."}'; end if;
  if s.optout_080 is null then return '{"ok":false,"code":"optout","msg":"무료수신거부 080 번호를 먼저 넣어 주세요."}'; end if;
  q := public.sms_admin_quote(p_body, p_audience, p_skip_push);
  if (q->>'bytes')::int > 2000 then return '{"ok":false,"code":"long","msg":"내용이 너무 길어요. 한글 900자 안으로 줄여 주세요."}'; end if;
  n := (q->>'people')::int;
  if p_target = 'test' then
    if s.test_phone is null then return '{"ok":false,"code":"test_phone","msg":"시험 문자를 받을 번호를 먼저 넣어 주세요."}'; end if;
    if p_when is not null then raise invalid_parameter_value; end if;
    if (select count(*) from retail_private.sms_sends where target='test' and created_at > now() - interval '1 day') >= 20 then
      return '{"ok":false,"code":"daily","msg":"시험 문자는 하루 20번까지 보낼 수 있어요."}'; end if;
    n := 1;
  else
    if p_when is not null and (p_when < now() - interval '1 minute' or p_when > now() + interval '30 days') then
      return '{"ok":false,"code":"when","msg":"예약 시간을 확인해 주세요. 30일 안까지 예약할 수 있어요."}'; end if;
    if retail_private.sms_closed(at) then
      return '{"ok":false,"code":"night","msg":"광고 문자는 아침 8시부터 저녁 8시 30분 사이에만 보낼 수 있어요."}'; end if;
    if n = 0 then return '{"ok":false,"code":"nobody","msg":"받을 회원이 없어요."}'; end if;
    if (select count(*) from retail_private.sms_sends where target='all' and status not in ('canceled','failed')
        and (coalesce(scheduled_at,created_at) at time zone 'Asia/Seoul')::date = (at at time zone 'Asia/Seoul')::date) >= 2 then
      return '{"ok":false,"code":"daily","msg":"단체 문자는 하루 2번까지만 보낼 수 있어요. 수신거부가 늘지 않게 막아 두었어요."}'; end if;
    if not coalesce(p_force,false) and exists (select from retail_private.sms_sends where target='all' and status <> 'canceled'
        and full_text = q->>'text' and created_at > now() - interval '1 day') then
      return '{"ok":false,"code":"duplicate","msg":"24시간 안에 같은 내용을 이미 보냈거나 예약했어요."}'; end if;
  end if;
  if (q->>'month')::bigint + n * (q->>'unit')::int > s.month_limit then
    return jsonb_build_object('ok',false,'code','budget','msg','한 달 문자 한도 ' || s.month_limit || '원을 넘어요. 한도를 올리거나 다음 달에 보내 주세요.'); end if;
  insert into retail_private.sms_sends(target,audience,skip_push,body,full_text,kind,unit_price,status,scheduled_at,created_by,planned)
    values (p_target,p_audience,coalesce(p_skip_push,false),btrim(p_body),q->>'text',q->>'kind',(q->>'unit')::int,
      case when p_when is null then 'queued' else 'scheduled' end,p_when,who,n) returning id into rid;
  return jsonb_build_object('ok',true,'id',rid,'people',n);
end $$;
create function public.sms_admin_cancel(p_id bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.push_require_admin();
  update retail_private.sms_sends set status='canceled', finished_at=now() where id=p_id and status in ('queued','scheduled');
  return jsonb_build_object('ok',found);
end $$;
create function public.sms_admin_begin(p_id bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r retail_private.sms_sends;
begin
  perform public.push_require_admin();
  -- 만들고 10분이 지난 발송은 사장님이 잊은 뒤 늦게 나가지 않게 다시 만들게 한다
  update retail_private.sms_sends set status='sending', started_at=now()
    where id=p_id and status='queued' and created_at > now() - interval '10 minutes' returning * into r;
  if not found then return '{"ok":false,"code":"not_queued"}'; end if;
  return jsonb_build_object('ok',true,'id',r.id,'kind',r.kind,'text',r.full_text);
end $$;
create function public.sms_claim_due() returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  with due as (select id from retail_private.sms_sends where status='scheduled' and scheduled_at <= now()
      and scheduled_at > now() - interval '1 hour' order by scheduled_at limit 3 for update skip locked),
  got as (update retail_private.sms_sends s set status='sending', started_at=now() from due where s.id=due.id returning s.*)
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'text',full_text)),'[]') into r from got;
  return r;
end $$;
-- 보내기 직전에 받을 사람을 적는다. 중간에 멈추면 '모름'으로 남기고 다시 보내지 않는다 (같은 문자 두 번 방지)
create function public.sms_next_batch(p_send bigint, p_limit int default 200) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s retail_private.sms_sends; r jsonb;
begin
  select * into s from retail_private.sms_sends where id=p_send and status='sending' for update;
  if not found then return '[]'; end if;
  if s.target = 'test' then
    if exists (select from retail_private.sms_deliveries where send_id=p_send) then return '[]'; end if;
    with d as (insert into retail_private.sms_deliveries(send_id) values (p_send) returning id)
    select jsonb_agg(jsonb_build_object('id',d.id,'to',c.test_phone)) into r from d, retail_private.member_settings c where c.test_phone is not null;
    return coalesce(r,'[]');
  end if;
  if retail_private.sms_closed(now()) then return '[]'; end if;
  with pick as (select p.id, p.phone from retail_private.sms_people(s.audience, s.skip_push) p
      where not exists (select from retail_private.sms_deliveries x where x.send_id=p_send and x.member_id=p.id)
      order by p.id limit least(greatest(p_limit,1),500)),
  d as (insert into retail_private.sms_deliveries(send_id,member_id) select p_send, id from pick returning id, member_id)
  select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'to',pick.phone)),'[]') into r from d join pick on pick.id=d.member_id;
  return r;
end $$;
create function public.sms_record(p_send bigint, p_results jsonb) returns void language sql security definer set search_path = '' as $$
  update retail_private.sms_deliveries d set status=x.status, error=left(x.error,200)
  from jsonb_to_recordset(p_results) as x(id bigint, status text, error text)
  where d.id=x.id and d.send_id=p_send and d.status='sending' and x.status in ('accepted','failed','unknown') $$;
create function public.sms_finish(p_send bigint, p_error text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r retail_private.sms_sends;
begin
  update retail_private.sms_deliveries set status='unknown' where send_id=p_send and status='sending';
  update retail_private.sms_sends s set finished_at=now(), total=c.n, accepted=c.a, failed=c.f, unknown=c.u,
    error=coalesce(left(p_error,200), case when c.n=0 then '받을 회원이 없거나 보낼 수 없는 시간이에요' when c.n < s.planned and s.target='all' and retail_private.sms_closed(now()) then '저녁 8시 30분이 되어 나머지는 보내지 않았어요' end),
    status=case when p_error is not null or c.a=0 then 'failed' else 'done' end
  from (select count(*) n, count(*) filter (where status='accepted') a, count(*) filter (where status='failed') f,
    count(*) filter (where status='unknown') u from retail_private.sms_deliveries where send_id=p_send) c
  where s.id=p_send and s.status='sending' returning s.* into r;
  return jsonb_build_object('total',r.total,'accepted',r.accepted,'failed',r.failed,'unknown',r.unknown,'error',r.error);
end $$;
create function public.sms_cron_tick() returns void language plpgsql security definer set search_path = '' as $$
declare stuck record; url text; secret text;
begin
  for stuck in select id from retail_private.sms_sends where status='sending' and started_at < now() - interval '15 minutes' loop
    perform public.sms_finish(stuck.id,'중간에 멈췄어요. 문자 업체의 발송 내역을 확인해 주세요.');
  end loop;
  update retail_private.sms_sends set status='failed', finished_at=now(), error='예약 시간에 보내지 못했어요'
    where status='scheduled' and scheduled_at < now() - interval '1 hour';
  if not exists (select from retail_private.sms_sends where status='scheduled' and scheduled_at <= now()) then return; end if;
  select function_url into url from retail_private.member_settings;
  begin execute 'select decrypted_secret from vault.decrypted_secrets where name = ''sms_cron_secret''' into secret;
  exception when others then secret := null; end;
  if url is null or secret is null or to_regproc('net.http_post') is null then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)' using url, '{"action":"cron"}'::jsonb,
    jsonb_build_object('Content-Type','application/json','x-cron-secret',secret);
end $$;
create function public.member_cleanup() returns void language sql security definer set search_path = '' as $$
  delete from retail_private.member_codes where created_at < now() - interval '2 days';
  delete from retail_private.member_tickets where created_at < now() - interval '1 day';
  delete from retail_private.member_sessions where expires_at < now();
  delete from retail_private.member_card_tickets where created_at < now() - interval '1 day';
  delete from retail_private.sms_deliveries where at < now() - interval '90 days';
  delete from retail_private.member_consent_log where at < now() - interval '3 years';
$$;

-- ── 8. 사장님 화면 ──
create function public.member_admin_home() returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.push_require_admin();
  return (select jsonb_build_object('enabled',s.enabled,'optout',s.optout_080,'testPhone',s.test_phone,'limit',s.month_limit,
    'month',retail_private.sms_month_cost(),'closed',retail_private.sms_closed(now()),
    'members',(select count(*) from retail_private.members),
    'week',(select count(*) from retail_private.members where created_at > now() - interval '7 days'),
    'ad',(select count(*) from retail_private.members where ad_ok and ad_at > now() - interval '2 years'),
    'adOld',(select count(*) from retail_private.members where ad_ok and ad_at <= now() - interval '23 months'),
    'push',(select count(distinct x.member_id) from retail_private.member_push x join public.push_subscriptions p on p.id=x.subscription_id where p.active),
    'codes',(select count(*) from retail_private.member_codes where created_at > now() - interval '1 day'),
    'prices',coalesce((select jsonb_object_agg(product_id,price) from retail_private.member_prices),'{}'),
    'sends',coalesce((select jsonb_agg(to_jsonb(x) - 'full_text' order by x.id desc) from (select * from retail_private.sms_sends order by id desc limit 20) x),'[]'))
    from retail_private.member_settings s);
end $$;
create function public.member_admin_list(p_offset int default 0, p_q text default '') returns jsonb language plpgsql security definer set search_path = '' as $$
declare q text := left(btrim(coalesce(p_q,'')),40); dg text := public.sec_digits(p_q);
begin
  perform public.push_require_admin();
  return coalesce((select jsonb_agg(j) from (
    select jsonb_build_object('id',m.id,'name',m.name,'phone',substr(m.phone,1,3)||'-****-'||right(m.phone,4),'ad',m.ad_ok,'since',m.created_at,
      'orders',o.n,'spent',o.t,'lastOrder',o.l) j
    from retail_private.members m
    left join lateral (select count(*) n, coalesce(sum((r.data->>'total')::numeric),0) t, max(r.created_at) l from public.retail_orders r
      where public.sec_digits(r.data->>'phone')=m.phone and r.status not in ('canceled','cancelled')) o on true
    where q='' or strpos(m.name,q)>0 or (length(dg)>=4 and strpos(m.phone,dg)>0)
    order by m.created_at desc, m.id limit 31 offset greatest(p_offset,0)) z),'[]');
end $$;
create function public.member_admin_ad_off(p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p text;
begin
  perform public.push_require_admin();
  update retail_private.members set ad_ok=false, ad_off_at=now() where id=p_id and ad_ok returning phone into p;
  if p is not null then perform retail_private.member_log(p,'ad_out','owner'); end if;
  return jsonb_build_object('ok',p is not null);
end $$;
create function public.member_admin_price(p_product text, p_price int) returns void language plpgsql security definer set search_path = '' as $$
declare who text := public.push_require_admin(); p jsonb;
begin
  select products->p_product into p from retail_private.price_catalog where singleton;
  if p is null or p ? 'opts' then raise invalid_parameter_value using message='회원가를 넣을 수 없는 상품'; end if;
  if p_price is null then delete from retail_private.member_prices where product_id=p_product; return; end if;
  insert into retail_private.member_prices(product_id,price,updated_by) values(p_product,p_price,who)
    on conflict (product_id) do update set price=excluded.price, updated_at=now(), updated_by=excluded.updated_by;
end $$;
create function public.member_admin_settings(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.push_require_admin();
  if (p ? 'optout' and p->>'optout' <> '' and public.sec_digits(p->>'optout') !~ '^080[0-9]{7,8}$')
    or (p ? 'testPhone' and p->>'testPhone' <> '' and public.sec_digits(p->>'testPhone') !~ '^010[0-9]{8}$')
    or (p ? 'limit' and coalesce(p->>'limit','') !~ '^[0-9]{1,7}$') then
    return '{"ok":false,"msg":"번호나 한도를 확인해 주세요."}'; end if;
  update retail_private.member_settings set
    enabled=case when p ? 'enabled' then (p->>'enabled')::boolean else enabled end,
    optout_080=case when p ? 'optout' then nullif(public.sec_digits(p->>'optout'),'') else optout_080 end,
    test_phone=case when p ? 'testPhone' then nullif(public.sec_digits(p->>'testPhone'),'') else test_phone end,
    month_limit=case when p ? 'limit' then least((p->>'limit')::int,5000000) else month_limit end;
  return '{"ok":true}';
end $$;

-- ── 9. 권한: 새 함수는 모두 닫고 필요한 곳만 연다 ──
do $$ declare f regprocedure; n text; begin
  for f, n in select p.oid::regprocedure, p.proname from pg_proc p where
    (p.pronamespace='public'::regnamespace and (p.proname ~ '^(member|sms)_' or p.proname in ('place_member_order','place_member_card_order')))
    or (p.pronamespace='retail_private'::regnamespace and p.proname ~ '^(member|sms)_') loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    if n in ('member_shop','member_verify','member_join','member_me','member_update','member_logout','member_leave','member_link_push','place_member_order','member_card_prepare') then
      execute format('grant execute on function %s to anon, authenticated', f);
    elsif n ~ '^(member_admin|sms_admin)_' then execute format('grant execute on function %s to authenticated', f);
    elsif n in ('member_code_request','place_member_card_order','sms_claim_due','sms_next_batch','sms_record','sms_finish') then
      execute format('grant execute on function %s to service_role', f);
    end if;
  end loop;
end $$;
do $$ begin
  if exists (select from pg_extension where extname='pg_cron') then
    perform cron.schedule('sms_cron_tick','* * * * *','select public.sms_cron_tick()');
    perform cron.schedule('member_cleanup','37 4 * * *','select public.member_cleanup()');
  end if;
end $$;
commit;
