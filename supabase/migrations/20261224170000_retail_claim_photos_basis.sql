-- 끝난 날짜 기록이 없는 옛 접수는 접수한 날부터 3개월을 센다 (2026-12-24 사장님 결정).
-- 접수한 날은 끝난 날보다 늦을 수 없으므로 '처리가 끝난 뒤 3개월 안에 삭제' 약속을 늘 지킨다. 스위치는 바꾸지 않는다.
begin;
create or replace function retail_photo_private.closed() returns table(src text,id text,label text,closed_at timestamptz,due_at timestamptz,photos integer,bytes bigint)
language sql stable set search_path='' as $$
  select x.src,x.id,x.label,x.closed_at,x.closed_at+interval '3 months'-interval '2 days',x.photos,x.bytes from (
    select 'claim'::text src,c.id,c.data->>'itemLabel' label,coalesce(r.changed_at,c.created_at) closed_at,p.n photos,octet_length(c.data->>'photos')::bigint bytes
      from public.retail_claims c
      cross join lateral (select case when jsonb_typeof(c.data->'photos')='array' then jsonb_array_length(c.data->'photos') else 0 end n) p
      left join claim_guardian.reviews r on r.claim_id=c.id and r.outcome in ('transfer_recorded','other_recorded','rejected')
      where c.status in ('done','rejected') and p.n>0
    union all
    select 'parcel',c.oid::text,o.item||' · '||c.kind,d.closed_at,1,octet_length(c.photo)::bigint
      from hoonie_parcel_private.claim6 c join retail_photo_private.parcel_closed d on d.oid=c.oid
      join hoonie_parcel_private.orders_v3 o on o.id=c.oid where c.photo is not null
  ) x
$$;
create or replace function retail_photo_private.run() returns integer
language plpgsql security definer set search_path='' as $$
declare t timestamptz := retail_photo_private.clock(); a integer; b integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('retail-claim-photos',0));
  if not (select enabled from retail_photo_private.settings) then return 0; end if;
  begin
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
create or replace function public.retail_claim_photos_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare t timestamptz := retail_photo_private.clock();
begin
  perform claim_guardian.require_owner();
  return (with x as materialized (select * from retail_photo_private.closed())
    select jsonb_build_object('enabled',s.enabled,'lastRun',s.last_run_at,
      'stopped',s.enabled and greatest(s.last_run_at,s.changed_at)<t-interval '26 hours',
      'due',(select count(*) from x where due_at<=t),'duePhotos',(select coalesce(sum(photos),0) from x where due_at<=t),'dueBytes',(select coalesce(sum(bytes),0) from x where due_at<=t),
      'soon',(select count(*) from x where due_at>t and due_at<=t+interval '30 days'),'waiting',(select count(*) from x where due_at>t),
      'unknown',(select count(*) from x where src='claim' and not exists (select from claim_guardian.reviews r where r.claim_id=x.id and r.outcome in ('transfer_recorded','other_recorded','rejected'))),
      'list',(select coalesce(jsonb_agg(jsonb_build_object('src',src,'id',right(id,6),'label',label,'closedAt',closed_at,'photos',photos) order by due_at,id),'[]') from (select * from x where due_at<=t order by due_at,id limit 50) y),
      'runs',(select coalesce(jsonb_agg(jsonb_build_object('at',at,'claims',claims,'parcels',parcels) order by id desc),'[]') from (select * from retail_photo_private.runs order by id desc limit 5) z))
    from retail_photo_private.settings s);
end $$;
drop table retail_photo_private.first_seen;
commit;
