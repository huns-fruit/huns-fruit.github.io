-- 시험 전용: 로컬 PostgreSQL 에 Supabase 와 비슷한 역할·스키마를 흉내 낸다.
-- 운영 DB 에서는 절대 실행하지 않는다 (운영에는 이미 auth 스키마와 테이블이 있다).
-- 운영 테이블 구조는 shop.js·admin.js 가 쓰는 열을 보고 추정했다. 운영 반영 전 실제 구조와 대조한다.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema auth;
create schema extensions;
create extension pgcrypto schema extensions;
grant usage on schema auth, extensions, public to anon, authenticated, service_role;

-- PostgREST 가 요청마다 넣어 주는 값(request.jwt.claims, request.headers)을 읽는 Supabase 함수 흉내
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt()->>'sub', '')::uuid
$$;
create function auth.role() returns text language sql stable as $$
  select auth.jwt()->>'role'
$$;
grant execute on all functions in schema auth to anon, authenticated;

-- Supabase 기본 권한 흉내: public 에 새로 만든 테이블·함수는 anon·authenticated 에게 자동으로 열린다.
-- (그래서 마이그레이션이 권한을 직접 회수하는지 시험할 수 있다)
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

-- 기존 운영 테이블 (추정 구조)
create table public.retail_orders (
  id text primary key,
  data jsonb,
  status text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table public.retail_claims (
  id text primary key,
  data jsonb,
  status text,
  created_at timestamptz default now()
);
create table public.app_state (
  key text primary key,
  value jsonb,
  updated_at timestamptz default now()
);

-- 운영에서 확인한 권한: anon 은 주문·접수 INSERT 만, app_state SELECT 만
alter table public.retail_orders enable row level security;
alter table public.retail_claims enable row level security;
alter table public.app_state enable row level security;
revoke all on public.retail_orders, public.retail_claims, public.app_state from anon, authenticated;
grant insert on public.retail_orders, public.retail_claims to anon;
grant select on public.app_state to anon;
grant all on public.retail_orders, public.retail_claims, public.app_state to authenticated;
create policy anon_insert on public.retail_orders for insert to anon with check (true);
create policy anon_insert on public.retail_claims for insert to anon with check (true);
create policy anon_read on public.app_state for select to anon using (true);
create policy auth_all on public.retail_orders for all to authenticated using (true) with check (true);
create policy auth_all on public.retail_claims for all to authenticated using (true) with check (true);
create policy auth_all on public.app_state for all to authenticated using (true) with check (true);

-- 기존 공개 재고 함수 흉내 (운영 본문은 아직 모름)
create function public.decrement_catalog_stock(patch jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update app_state set value = jsonb_set(value, '{updatedAt}', to_jsonb((extract(epoch from now())*1000)::bigint))
  where key = 'retail_catalog';
end $$;

insert into public.app_state(key, value) values
 ('retail_catalog', jsonb_build_object('updatedAt', 1, 'items', jsonb_build_object(
    'apple', jsonb_build_object('price', 10000, 'stock', 5),
    'pear',  jsonb_build_object('price', 20000),
    '_blocked_phones', jsonb_build_object('list', jsonb_build_array(
        -- 01077778888 을 손님 화면과 같은 방식(SHA-256, 공개 솔트)으로 가린 값
        jsonb_build_object('h', encode(extensions.digest('huns-retail-block-v1:01077778888', 'sha256'), 'hex'), 'label', '테*트')
    ))
 )));
