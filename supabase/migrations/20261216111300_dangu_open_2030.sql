-- 단구점 2026-12-16 한국시간 20:30만 조기 재개. 기존 대기 확정 조건과 긴급 정지는 유지.
do $check$
begin
 if (select md5(prosrc) from pg_proc where oid='purchase_wait.is_closed(text,timestamptz)'::regprocedure) is distinct from '0b9f79d04737632190074dec6fe86fb5' then raise exception 'check current wait policy'; end if;
end $check$;

create or replace function purchase_wait.is_closed(p_mode text, p_at timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((select starts_on <= purchase_wait.round_at(p_mode,p_at) and (
    coalesce(p_at < pause_until,false)
    or ((p_at at time zone 'Asia/Seoul')::date = purchase_wait.round_at(p_mode,p_at)
        and (p_at at time zone 'Asia/Seoul')::time <
          case when (p_at at time zone 'Asia/Seoul')::date=date '2026-12-16'
               then time '20:30' else time '21:00' end)
    or not exists(select from purchase_wait.release where day=purchase_wait.round_at(p_mode,p_at)))
    from purchase_wait.settings),false)
$$;

-- 1회 처리 후 예약 제거. 실행이 지연되어도 다른 영업일은 건드리지 않음.
select cron.schedule('dangu-open-20261216-2030','* * * * *',$job$
do $once$
declare
  t timestamptz := clock_timestamp();
  d constant date := date '2026-12-16';
  catalog jsonb;
begin
  if t < timestamptz '2026-12-16 20:30:00+09' then return; end if;
  if t < timestamptz '2026-12-17 00:00:00+09' then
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
  perform cron.unschedule('dangu-open-20261216-2030');
end $once$;
$job$);
