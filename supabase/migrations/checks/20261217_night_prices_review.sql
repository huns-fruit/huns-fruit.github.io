-- 단구점 12/17 21시 행사 전 조회 전용. 시작·종료 예약, 적용 조건, 품목별 금액 대조.
with jobs as (
  select jobname, active, schedule, command from cron.job
  where jobname in ('dangu-1217-start','dangu-1217-end','dangu-1217-catalog')
), plan as (
  select jobname, x[1] as id, x[2]::int as was, x[3]::int as promo, x[4]::int as final
  from jobs cross join lateral regexp_matches(command, $re$\('([a-z0-9-]+)',([0-9]+),([0-9]+),(-?[0-9]+)\)$re$,'g') as x
), live as (
  select p.id, p.was, p.promo, p.final, e.promo as end_check, e.final as end_price,
    r.products->p.id->>'price' as base, a.value->'items'->p.id as item
  from plan p left join plan e on e.jobname='dangu-1217-end' and e.id=p.id
  cross join retail_private.price_catalog r cross join public.app_state a
  where p.jobname='dangu-1217-start' and r.singleton and r.price_revision='20261129-retail2' and a.key='retail_catalog'
)
select now() at time zone 'Asia/Seoul' as kst,
  (select jsonb_agg(jsonb_build_array(jobname,active,schedule,md5(replace(command,chr(13),'')))) from jobs) as reservations,
  exists(select 1 from purchase_wait.settings where starts_on<=date '2026-12-17' and not push_enabled and (pause_until is null or pause_until<=timestamptz '2026-12-17 21:00+09')) as ready,
  (select jsonb_agg(jsonb_build_array(id,base,item->>'price',item->>'pickup',item->>'stock',item->>'soldout',promo,end_check,end_price,
    coalesce((item->>'price')::int,base::int)=coalesce(nullif(was,0),case when final>0 then final else promo end)
      and coalesce((item->>'pickup')::int,0)<=0 and base is not null, item->>'priceRevision') order by id) from live) as items;
