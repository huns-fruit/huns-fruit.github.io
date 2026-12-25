-- psql 전용. 별도 로컬 시험 클러스터의 빈 DB에서 한 번만 실행한다.
-- 실제 마이그레이션 두 파일을 사용한다. 인증·가격·주문 진입점은 모형이다.
\set ON_ERROR_STOP on
do $fixture$
begin
  if current_database() <> 'retail_blocks_disposable'
     or (inet_server_addr() is not null and not (inet_server_addr() <<= '127.0.0.0/8'::inet or inet_server_addr()='::1'::inet))
     or to_regnamespace('auth') is not null or to_regnamespace('retail_private') is not null
     or exists (select from pg_class where relnamespace='public'::regnamespace)
     or exists (select from pg_proc where pronamespace='public'::regnamespace)
  then raise exception '빈 로컬 시험 DB만 허용'; end if;
  if not exists (select from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
end $fixture$;
create schema retail_private;
create table public.app_state(key text primary key,value jsonb not null,updated_at timestamptz);
grant select on public.app_state to anon,authenticated;
create table public.sec_settings(id int primary key,enabled boolean);
insert into public.sec_settings values(1,true);
create table public.sec_blocked_phones(phone text primary key,reason text);
create table public.sec_blocked_ips(ip text);
create table public.order_security_log(kind text,result text,actor text,action text);
create table public.retail_claims(id text,data jsonb);
create table public.retail_orders(id text);
create table retail_private.retail_order_blocked_names(name text);
create function public.sec_digits(text) returns text language sql as $$select regexp_replace($1,'[^0-9]','','g')$$;
create function public.sec_phone_hash(text) returns text language sql as $$select encode(sha256(convert_to('fixture/'||$1,'UTF8')),'hex')$$;
create function public.sec_is_admin() returns boolean language sql as $$select coalesce(current_setting('fixture.actor',true)='owner',false)$$;
create function public.sec_require_admin() returns text language plpgsql as $$
begin
  if not public.sec_is_admin() then raise insufficient_privilege; end if;
  return 'fixture-owner';
end $$;
create function public.sec_client_ip() returns text language sql as $$
  select nullif(current_setting('fixture.client_ip',true),'')
$$;
create function retail_private.line_price(text,int,text,jsonb,timestamptz) returns numeric language sql as $$
  select case when $1='fake' then 30000::numeric end
$$;
insert into public.sec_blocked_phones values('00000000003','모의');
insert into public.app_state values('retail_catalog',jsonb_build_object('updatedAt',1,'items',jsonb_build_object(
  'fake',jsonb_build_object('stock',2),'_blocked_phones',jsonb_build_object('list',jsonb_build_array(
  jsonb_build_object('h',public.sec_phone_hash('00000000002'),'label','모의손님','at',1))))),now());
do $fixture$
begin
  execute format($define$
    create function public.sec_phone_blocked(p_digits text) returns text language plpgsql stable security definer as $$
    declare h text;
    begin
      if exists(select from public.sec_blocked_phones where phone=p_digits) then return '거절'; end if;
      h := public.sec_phone_hash(p_digits);
      if h = %L then return '거절'; end if;
      if exists(select from public.app_state a,jsonb_array_elements(a.value#>'{items,_blocked_phones,list}') e
        where key='retail_catalog' and e->>'h'=h) then return '거절'; end if;
      return null;
    end $$
  $define$,public.sec_phone_hash('00000000001'));
end $fixture$;
create function retail_private.assert_orders() returns void language plpgsql as $$
begin
  if public.sec_phone_blocked('00000000001') is null
    or public.sec_phone_blocked('00000000002') is null
    or public.sec_phone_blocked('00000000003') is null
    or public.sec_phone_blocked('00000000004') is not null
  then raise exception '기존 차단 또는 일반 번호 판단 불일치'; end if;
end $$;
do $$begin perform retail_private.assert_orders(); end$$;

\ir ../../../supabase/migrations/20261225140000_retail_private_blocks_a.sql
\ir ../../../supabase/migrations/checks/20261225_retail_private_blocks_a.sql
do $$begin perform retail_private.assert_orders(); end$$;
set fixture.actor = 'owner';
-- A에서 구버전 사장님 추가, 새 화면 상품 저장, 기존 행 해제. 해제만 시험 후 되돌린다.
update public.app_state set value=jsonb_set(value,'{items,_blocked_phones,list}',
  (value#>'{items,_blocked_phones,list}') || jsonb_build_array(jsonb_build_object(
    'h',public.sec_phone_hash('00000000005'),'at',(extract(epoch from clock_timestamp())*1000)::bigint)));
update public.app_state set value=value #- '{items,_blocked_phones}';
begin;
do $$declare target uuid;
begin
  select id into strict target from retail_private.customer_phone_blocks where from_catalog;
  perform public.retail_customer_blocks('release',p_id=>target);
  if public.sec_phone_blocked('00000000002') is not null then raise exception 'A 해제 실패'; end if;
end $$;
rollback;
\ir ../../../supabase/migrations/20261225150000_retail_private_blocks_b.sql
\ir ../../../supabase/migrations/checks/20261225_retail_private_blocks_b.sql
do $$begin
  perform retail_private.assert_orders();
  if public.sec_phone_blocked('00000000005') is null then raise exception '전환 중 추가 누락'; end if;
end$$;
update public.app_state set value=jsonb_set(value,'{items,_blocked_phones}',jsonb_build_object('list',
  jsonb_build_array(jsonb_build_object('h',public.sec_phone_hash('00000000006'),
    'at',(extract(epoch from clock_timestamp())*1000)::bigint))));
do $$begin
  if public.sec_phone_blocked('00000000006') is null then raise exception 'B 구버전 추가 실패'; end if;
  begin
    insert into public.retail_claims values('CL-test',jsonb_build_object('phone','00000000002'));
    raise exception '사진 접수 거절 누락';
  exception when invalid_parameter_value then null; end;
  insert into public.retail_claims values('CL-normal',jsonb_build_object('phone','00000000004'));
  begin
    update public.app_state set value=jsonb_set(value,'{items,_blocked_phones}',jsonb_build_object('list',
      jsonb_build_array(jsonb_build_object('h',public.sec_phone_hash('00000000004'),'at',1))));
    raise exception '오래된 명단 재저장 허용' using errcode='XX000';
  exception when raise_exception then null; end;
  begin
    update public.app_state set value=jsonb_set(value,'{items,_blocked_phones}','{"list":[{}]}');
    raise exception '손상된 값 허용' using errcode='XX000';
  exception when raise_exception then null; end;
  if exists(select from public.app_state where value#>'{items,_blocked_phones}' is not null
    or (value#>>'{items,fake,stock}') is distinct from '2') then raise exception '상품 문서 오류'; end if;
end$$;

set fixture.actor='staff';
set role authenticated;
do $$begin
  begin perform public.retail_customer_blocks(); raise exception '직원 목록 노출';
  exception when insufficient_privilege then null; end;
  begin perform public.retail_customer_blocks('block','00000000004'); raise exception '직원 차단 허용';
  exception when insufficient_privilege then null; end;
  begin perform count(*) from retail_private.customer_phone_blocks; raise exception '직원 직접 조회';
  exception when insufficient_privilege then null; end;
  if exists(select from public.app_state where value#>'{items,_blocked_phones}' is not null)
    then raise exception '직원 상품 문서 노출'; end if;
end$$;
reset role;
set fixture.actor='anon';
set fixture.client_ip='192.0.2.1';
-- 만료된 이력은 두 한도 모두에 영향을 주지 않아야 한다.
insert into retail_private.card_prepare_attempts(phone_key,ip_key,at_time)
select public.sec_phone_hash(lpad('1',9,'0')),hashtextextended('192.0.2.1',0),clock_timestamp()-interval '11 minutes'
from generate_series(1,10);
set role anon;
do $$declare ord jsonb:='{"pay":"카드(토스페이먼츠)","mode":"pickup","no":"HN20991225-000001",
  "name":"모의손님","sub":30000,"total":30000,"phone":"00000000002",
  "items":[{"pid":"fake","qty":1,"price":30000,"sum":30000}]}';
  retry_response constant jsonb := '{"ready":false,"retry":true}';
  proposed jsonb;
begin
  begin perform public.retail_customer_blocks(); raise exception '익명 목록 노출';
  exception when insufficient_privilege then null; end;
  begin perform public.sec_phone_blocked('00000000004'); raise exception '익명 직접 대조';
  exception when insufficient_privilege then null; end;
  begin perform count(*) from retail_private.customer_phone_blocks; raise exception '익명 직접 조회';
  exception when insufficient_privilege then null; end;
  if exists(select from public.app_state where value#>'{items,_blocked_phones}' is not null)
     or public.retail_card_prepare(ord) is distinct from '{"ready":false}'::jsonb
     or public.retail_card_prepare(jsonb_build_object('phone','00000000004')) is distinct from '{"ready":false}'::jsonb
  then raise exception '익명 상품 문서 또는 카드 거절 오류'; end if;
  ord:=jsonb_set(ord,'{phone}','"00000000004"');
  -- 위의 차단 1건은 집계하고 번호만 보낸 잘못된 주문서는 제외한다.
  for n in 1..29 loop
    proposed := ord || jsonb_build_object('phone',lpad(n::text,9,'0'));
    if public.retail_card_prepare(proposed)->>'ready' is distinct from 'true'
      then raise exception '공유 IP %번째 요청 조기 제한',n+1; end if;
  end loop;
  if public.retail_card_prepare(ord) is distinct from retry_response
    then raise exception '같은 IP 31번째 제한 오류'; end if;

  -- 다른 IP는 곧바로 허용하되, 번호 한도는 접속지와 표기 방식이 바뀌어도 같다.
  for n in 1..10 loop
    perform set_config('fixture.client_ip','192.0.2.' || (n+1),true);
    if public.retail_card_prepare(ord)->>'ready' is distinct from 'true'
      then raise exception '같은 번호 %번째 요청 조기 제한',n; end if;
  end loop;
  proposed := ord || jsonb_build_object('phone','-' || (ord->>'phone'));
  if public.retail_card_prepare(proposed) is distinct from retry_response
    then raise exception '같은 번호 11번째 제한 오류'; end if;

  perform set_config('fixture.client_ip','',true);
  if public.retail_card_prepare(ord) is distinct from retry_response
    then raise exception 'IP 누락 시 기존 번호 한도 무시'; end if;
  for n in 101..221 loop
    proposed := ord || jsonb_build_object('phone',lpad(n::text,9,'0'));
    if public.retail_card_prepare(proposed)->>'ready' is distinct from 'true'
      then raise exception 'IP 누락 시 다른 번호까지 제한'; end if;
  end loop;
  for n in 2..10 loop
    if public.retail_card_prepare(proposed)->>'ready' is distinct from 'true'
      then raise exception 'IP 누락 시 번호 조기 제한'; end if;
  end loop;
  if public.retail_card_prepare(proposed) is distinct from retry_response
    then raise exception 'IP 누락 시 같은 번호 11번째 제한 오류'; end if;
end$$;
reset role;
do $$begin
  if (select count(*) from retail_private.card_prepare_attempts
      where ip_key is null and phone_key=public.sec_phone_hash(lpad('221',9,'0'))) <> 10
    or exists(select from retail_private.card_prepare_attempts where phone_key !~ '^[0-9a-f]{64}$')
  then raise exception '카드 준비 번호 해시 또는 IP 누락 처리 오류'; end if;
end$$;
set fixture.actor='owner';
set role authenticated;
do $$declare target uuid; entries jsonb;
begin
  entries:=public.retail_customer_blocks('block','00000000004','시험손님',p_phones=>array['00000000004']);
  if exists(select from jsonb_array_elements(entries) e where e ? 'h') then raise exception '저장값 반환'; end if;
  select (e->>'id')::uuid into strict target from jsonb_array_elements(entries) e where e->>'phone'='00000000004';
  perform public.retail_customer_blocks('release',p_id=>target);
  select (e->>'id')::uuid into strict target from jsonb_array_elements(entries) e where e->>'fixed'='true';
  begin
    perform public.retail_customer_blocks('release',p_id=>target);
    raise exception '기본 차단 해제됨' using errcode='XX000';
  exception when raise_exception then null; end;
end$$;
reset role;
do $$begin perform retail_private.assert_orders(); end$$;
\ir ../../../supabase/migrations/operations/20261225_retail_private_blocks_safe_mode.sql
do $$begin perform retail_private.assert_orders(); end$$;
\echo '로컬 이관 SQL 시험 완료'
