-- 시험 전용: 로컬 PostgreSQL 에 Supabase 와 비슷한 역할·스키마를 흉내 낸다.
-- 운영 DB 에서는 절대 실행하지 않는다 (운영에는 이미 auth 스키마와 테이블이 있다).
-- 테이블·정책·함수·트리거는 2026-12-01 운영 DB 조회 결과(사장님 실행)를 그대로 옮겼다.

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

-- ── 운영 DB 구조 (2026-12-01 사장님이 실행한 조회 결과 그대로) ──
create table public.retail_orders (
  id text primary key,
  data jsonb,
  status text default '접수'::text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table public.retail_claims (
  id text primary key,
  data jsonb,
  status text default '접수'::text,
  created_at timestamptz default now()
);
create table public.app_state (
  key text primary key,
  value jsonb default '{}'::jsonb,
  updated_at timestamptz default now()
);

create or replace function public.app_role() returns text language sql stable set search_path to 'public' as $function$
 select case
 when coalesce(auth.jwt()->'app_metadata'->>'role','') in ('admin','staff') then auth.jwt()->'app_metadata'->>'role'
 when lower(coalesce(auth.jwt()->>'email','')) in ('admin@huns-fruit.kr','hhh3350@naver.com') then 'admin'
 when lower(coalesce(auth.jwt()->>'email','')) in ('daon1531@naver.com','daon1531@huns-fruit.kr') then 'staff'
 else null end
$function$;

alter table public.retail_orders enable row level security;
alter table public.retail_claims enable row level security;
alter table public.app_state enable row level security;
revoke all on public.retail_orders, public.retail_claims, public.app_state from anon, authenticated;
grant insert on public.retail_orders, public.retail_claims to anon;
grant select on public.app_state to anon;
grant all on public.retail_orders, public.retail_claims, public.app_state to authenticated;

create policy as_staff_read_bangok on public.app_state for select to authenticated using ((app_role() = 'staff'::text) and (key = 'bangok_catalog_v1'::text));
create policy bangok_anon_read on public.app_state for select to anon using (key = any (array['bangok_catalog_v1'::text, 'bangok_recommend_v1'::text]));
create policy as_staff_update on public.app_state for update to authenticated using ((app_role() = 'staff'::text) and (key = 'retail_catalog'::text)) with check ((app_role() = 'staff'::text) and (key = 'retail_catalog'::text));
create policy as_staff_insert on public.app_state for insert to authenticated with check ((app_role() = 'staff'::text) and (key = 'retail_catalog'::text));
create policy as_staff_read on public.app_state for select to authenticated using ((app_role() = 'staff'::text) and (key = 'retail_catalog'::text));
create policy as_admin_all on public.app_state for all to authenticated using (app_role() = 'admin'::text) with check (app_role() = 'admin'::text);
create policy as_anon_read on public.app_state for select to anon using (key = 'retail_catalog'::text);
create policy ro_staff_update on public.retail_orders for update to authenticated using ((app_role() = 'staff'::text) and (status is distinct from 'canceled'::text)) with check ((app_role() = 'staff'::text) and (status is distinct from 'canceled'::text));
create policy ro_staff_insert on public.retail_orders for insert to authenticated with check ((app_role() = 'staff'::text) and (status is distinct from 'canceled'::text));
create policy ro_staff_read on public.retail_orders for select to authenticated using (app_role() = 'staff'::text);
create policy ro_admin_all on public.retail_orders for all to authenticated using (app_role() = 'admin'::text) with check (app_role() = 'admin'::text);
create policy ro_anon_insert on public.retail_orders for insert to anon with check (true);
create policy rc_admin_all on public.retail_claims for all to authenticated using (app_role() = 'admin'::text) with check (app_role() = 'admin'::text);
create policy rc_anon_insert on public.retail_claims for insert to anon with check (true);

create or replace function public.decrement_catalog_stock(patch jsonb) returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
 cur jsonb; items jsonb; k text; v int;
begin
 if patch is null or jsonb_typeof(patch) <> 'object' then return null; end if;
 select value into cur from public.app_state where key = 'retail_catalog' for update;
 if cur is null then return null; end if;
 items := coalesce(cur->'items', '{}'::jsonb);
 for k, v in select e.key, (e.value #>> '{}')::int from jsonb_each(patch) e loop
 if v is null then continue; end if;
 if items ? k and (items->k ? 'stock') then
 v := least(greatest(0, v), greatest(0, (items->k->>'stock')::int));
 else
 v := greatest(0, v);
 end if;
 items := jsonb_set(items, array[k], coalesce(items->k, '{}'::jsonb) || jsonb_build_object('stock', v), true);
 end loop;
 cur := jsonb_set(cur, '{items}', items) || jsonb_build_object('updatedAt', (extract(epoch from now()) * 1000)::bigint);
 update public.app_state set value = cur, updated_at = now() where key = 'retail_catalog';
 return jsonb_build_object('ok', true);
end $function$;

create or replace function public.staff_catalog_guard() returns trigger language plpgsql set search_path to 'public' as $function$
declare k text; it jsonb; items_old jsonb; items_new jsonb; result jsonb := '{}'::jsonb;
begin
 if public.app_role() is distinct from 'staff' then return new; end if;
 if tg_op = 'INSERT' then
 if new.key = 'retail_catalog' and exists (select 1 from public.app_state where key = new.key) then return new; end if;
 raise exception 'staff cannot create app_state %', new.key;
 end if;
 if old.key <> 'retail_catalog' or new.key <> 'retail_catalog' then raise exception 'staff cannot write %', new.key; end if;
 items_old := coalesce(old.value->'items', '{}'::jsonb);
 items_new := coalesce(new.value->'items', '{}'::jsonb);
 for k in select jsonb_object_keys(items_old || items_new) loop
 it := coalesce(items_old->k, '{}'::jsonb) - 'soldout' - 'stock';
 if items_new ? k then
 if (items_new->k) ? 'soldout' then it := it || jsonb_build_object('soldout', items_new->k->'soldout'); end if;
 if (items_new->k) ? 'stock' then it := it || jsonb_build_object('stock', items_new->k->'stock'); end if;
 end if;
 if it <> '{}'::jsonb then result := result || jsonb_build_object(k, it); end if;
 end loop;
 new.value := (old.value - 'items') || jsonb_build_object('items', result, 'updatedAt', coalesce(new.value->'updatedAt', old.value->'updatedAt'));
 return new;
end $function$;
create trigger staff_catalog_guard before insert on public.app_state for each row execute function staff_catalog_guard();
create trigger staff_catalog_guard_u before update on public.app_state for each row execute function staff_catalog_guard();

insert into public.app_state(key, value) values
 ('retail_catalog', jsonb_build_object('updatedAt', 1, 'items', jsonb_build_object(
    'apple', jsonb_build_object('price', 10000, 'stock', 5),
    'pear',  jsonb_build_object('price', 20000),
    '_blocked_phones', jsonb_build_object('list', jsonb_build_array(
        -- 01077778888 을 손님 화면과 같은 방식(SHA-256, 공개 솔트)으로 가린 값
        jsonb_build_object('h', encode(extensions.digest('huns-retail-block-v1:01077778888', 'sha256'), 'hex'), 'label', '테*트')
    ))
 )));
