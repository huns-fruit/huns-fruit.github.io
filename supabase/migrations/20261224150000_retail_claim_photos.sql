-- 사진 접수 자료 정리: 처리가 끝난 접수의 사진만 3개월 안에 지운다 (기본 꺼짐). 운영에 실행하기 전 CLAIM-PHOTOS.md 를 먼저 확인한다.
-- 회원·문자 기능과 관계없이 이것만 따로 쓸 수 있다. 예약은 여기서 등록하지 않는다 (db/claim-photos/enable_cron.sql).
-- 접수 내용(품목·사유·이름·연락처)과 처리 기록, 주문은 지우지 않는다.
begin;
create schema retail_photo_private;
revoke all on schema retail_photo_private from public, anon, authenticated;
create table retail_photo_private.settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  changed_at timestamptz not null default now(),
  last_run_at timestamptz
);
insert into retail_photo_private.settings default values;
-- 옛 접수 가운데 언제 끝났는지 기록이 없는 것은 처음 본 날부터 센다
create table retail_photo_private.first_seen (
  claim_id text primary key references public.retail_claims(id) on delete cascade,
  seen_at timestamptz not null
);
-- 택배 교환·환불에는 '처리 끝' 기록이 없어 새로 만든다
create table retail_photo_private.parcel_closed (
  oid uuid primary key references hoonie_parcel_private.claim6(oid) on delete cascade,
  closed_at timestamptz not null,
  closed_by uuid not null
);
create table retail_photo_private.runs (
  id bigint generated always as identity primary key,
  at timestamptz not null, claims integer, parcels integer      -- null 은 지우다 실패
);
alter table hoonie_parcel_private.claim6 alter column photo drop not null;

create function retail_photo_private.clock() returns timestamptz language sql volatile set search_path='' as $$ select clock_timestamp() $$;
-- 처리가 끝났고 사진이 남은 접수. due_at 은 지울 수 있는 때: 3개월이 되기 이틀 전 (하루 한 번 돌고, 한 번 실패해도 약속한 3개월을 지킨다)
create function retail_photo_private.closed() returns table(src text,id text,label text,closed_at timestamptz,due_at timestamptz,photos integer,bytes bigint)
language sql stable set search_path='' as $$
  select x.src,x.id,x.label,x.closed_at,x.closed_at+interval '3 months'-interval '2 days',x.photos,x.bytes from (
    select 'claim'::text src,c.id,c.data->>'itemLabel' label,coalesce(r.changed_at,f.seen_at) closed_at,p.n photos,octet_length(c.data->>'photos')::bigint bytes
      from public.retail_claims c
      cross join lateral (select case when jsonb_typeof(c.data->'photos')='array' then jsonb_array_length(c.data->'photos') else 0 end n) p
      left join claim_guardian.reviews r on r.claim_id=c.id and r.outcome in ('transfer_recorded','other_recorded','rejected')
      left join retail_photo_private.first_seen f on f.claim_id=c.id
      where c.status in ('done','rejected') and p.n>0
    union all
    select 'parcel',c.oid::text,o.item||' · '||c.kind,d.closed_at,1,octet_length(c.photo)::bigint
      from hoonie_parcel_private.claim6 c join retail_photo_private.parcel_closed d on d.oid=c.oid
      join hoonie_parcel_private.orders_v3 o on o.id=c.oid where c.photo is not null
  ) x
$$;
-- 하루 한 번 예약이 부른다. 꺼져 있으면 아무것도 하지 않는다. 한쪽이 실패해도 다른 쪽은 지운다.
create function retail_photo_private.run() returns integer
language plpgsql security definer set search_path='' as $$
declare t timestamptz := retail_photo_private.clock(); a integer; b integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('retail-claim-photos',0));
  if not (select enabled from retail_photo_private.settings) then return 0; end if;
  begin
    insert into retail_photo_private.first_seen select x.id,t from retail_photo_private.closed() x where x.src='claim' and x.closed_at is null on conflict do nothing;
    update public.retail_claims c set data=c.data||jsonb_build_object('photos','[]'::jsonb,'photosDeletedAt',t)
      where c.status in ('done','rejected') and c.id in (select x.id from retail_photo_private.closed() x where x.src='claim' and x.due_at<=t);
    get diagnostics a = row_count;
  exception when others then a := null; end;
  begin
    update hoonie_parcel_private.claim6 c set photo=null
      where c.oid::text in (select x.id from retail_photo_private.closed() x where x.src='parcel' and x.due_at<=t);
    get diagnostics b = row_count;
  exception when others then b := null; end;
  insert into retail_photo_private.runs(at,claims,parcels) values(t,a,b);
  delete from retail_photo_private.runs where at<t-interval '1 year';
  update retail_photo_private.settings set last_run_at=t;
  return coalesce(a,0)+coalesce(b,0);
end $$;

-- 사장님 화면: 지우기 전에 몇 건인지 먼저 보여 준다. 손님 이름·연락처·사진은 내보내지 않는다.
create function public.retail_claim_photos_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare t timestamptz := retail_photo_private.clock();
begin
  perform claim_guardian.require_owner();
  return (with x as materialized (select * from retail_photo_private.closed())
    select jsonb_build_object('enabled',s.enabled,'lastRun',s.last_run_at,
      'stopped',s.enabled and greatest(s.last_run_at,s.changed_at)<t-interval '26 hours',
      'due',(select count(*) from x where due_at<=t),'duePhotos',(select coalesce(sum(photos),0) from x where due_at<=t),'dueBytes',(select coalesce(sum(bytes),0) from x where due_at<=t),
      'soon',(select count(*) from x where due_at>t and due_at<=t+interval '30 days'),'waiting',(select count(*) from x where due_at>t),
      'unknown',(select count(*) from x where closed_at is null),
      'list',(select coalesce(jsonb_agg(jsonb_build_object('src',src,'id',right(id,6),'label',label,'closedAt',closed_at,'photos',photos) order by due_at,id),'[]') from (select * from x where due_at<=t order by due_at,id limit 50) y),
      'runs',(select coalesce(jsonb_agg(jsonb_build_object('at',at,'claims',claims,'parcels',parcels) order by id desc),'[]') from (select * from retail_photo_private.runs order by id desc limit 5) z))
    from retail_photo_private.settings s);
end $$;
-- 켤 때는 화면에서 본 건수를 함께 보낸다. 그 사이 건수가 바뀌었으면 켜지 않고 다시 보게 한다.
create function public.retail_claim_photos_set(p_on boolean, p_expect integer) returns text
language plpgsql security definer set search_path='' as $$
declare t timestamptz := retail_photo_private.clock();
begin
  perform claim_guardian.require_owner();
  if p_on is null then raise invalid_parameter_value using message='invalid'; end if;
  perform pg_advisory_xact_lock(hashtextextended('retail-claim-photos',0));
  if p_on and p_expect is distinct from (select count(*)::int from retail_photo_private.closed() where due_at<=t) then return 'changed'; end if;
  update retail_photo_private.settings set enabled=p_on,changed_at=t where enabled<>p_on;
  return 'saved';
end $$;
create function public.retail_parcel_claims_state() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or public.app_role() is distinct from 'admin' then raise insufficient_privilege using message='admin_only'; end if;
  return (select coalesce(jsonb_object_agg(c.oid,jsonb_build_object('closedAt',d.closed_at,'photo',c.photo is not null)),'{}')
    from hoonie_parcel_private.claim6 c left join retail_photo_private.parcel_closed d on d.oid=c.oid);
end $$;
create function public.retail_parcel_claim_close(p_id uuid, p_closed boolean) returns text
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or public.app_role() is distinct from 'admin' then raise insufficient_privilege using message='admin_only'; end if;
  if p_closed is null then raise invalid_parameter_value using message='invalid'; end if;
  perform pg_advisory_xact_lock(hashtextextended('retail-claim-photos',0));
  if not exists (select from hoonie_parcel_private.claim6 where oid=p_id) then return 'missing'; end if;
  if p_closed then insert into retail_photo_private.parcel_closed values(p_id,retail_photo_private.clock(),auth.uid()) on conflict do nothing;
  elsif exists (select from hoonie_parcel_private.claim6 where oid=p_id and photo is null) then return 'photo_gone';
  else delete from retail_photo_private.parcel_closed where oid=p_id; end if;
  return 'saved';
end $$;
do $$ declare f record; begin
  for f in select tablename n from pg_tables where schemaname='retail_photo_private' loop
    execute format('alter table retail_photo_private.%I enable row level security',f.n);
    execute format('revoke all on table retail_photo_private.%I from public,anon,authenticated,service_role',f.n);
  end loop;
  for f in select p.oid::regprocedure::text sig,n.nspname s from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='retail_photo_private' or (n.nspname='public' and p.proname in ('retail_claim_photos_status','retail_claim_photos_set','retail_parcel_claims_state','retail_parcel_claim_close')) loop
    execute 'revoke all on function '||f.sig||' from public,anon,authenticated,service_role';
    if f.s='public' then execute 'grant execute on function '||f.sig||' to authenticated'; end if;
  end loop;
end $$;
commit;
