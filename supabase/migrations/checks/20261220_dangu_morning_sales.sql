-- 단구점 12월 20일 오전 중간 점검. 주문 생성 시각을 기준으로 조회 시점의 상태만 합산한다.
-- 아래 구간은 서로 겹친다. 특정 글에서 발생한 매출로 귀속하지 않는다.
with bounds as (
  select timestamptz '2026-12-20 00:00+09' as day_start,
         least(now(), timestamptz '2026-12-21 00:00+09') as as_of
), periods as (
  select period, t, case when period = 'cf_after' then least(as_of,timestamptz '2026-12-20 11:10:02+09')
                         else as_of end as until_at
  from bounds cross join (values
    ('day', timestamptz '2026-12-20 00:00+09'),
    ('after_first', timestamptz '2026-12-20 09:19+09'),
    ('cf_after', timestamptz '2026-12-20 09:19+09'),
    ('after_cafe', timestamptz '2026-12-20 09:30+09'),
    ('after_ig', timestamptz '2026-12-20 11:04:18+09')
  ) p(period,t)
), orders as (
  select o.created_at,
         case when b.order_id is not null then 'business'
              when o.data->>'mode' in ('pickup','delivery') then o.data->>'mode'
              else 'other' end as kind,
         o.status in ('canceled','cancelled') as canceled,
         (o.data->'paid' = 'true'::jsonb or nullif(o.data#>>'{pg,paymentKey}','') is not null) is true as paid,
         case when o.data->>'total' ~ '^[0-9]+$' then (o.data->>'total')::numeric end as amount,
         0 as boxes
  from public.retail_orders o cross join bounds
  left join retail_private.business_invoices b on b.order_id=o.id
  where o.created_at >= day_start and o.created_at < as_of
  union all
  select o.created_at, 'parcel',
         o.status='canceled' or o.pay_state in ('refunded','void'),
         o.status in ('packing','sent') and o.pay_state in ('paid','bank'),
         o.price::numeric + o.freight, o.qty
  from hoonie_parcel_private.orders_v3 o cross join bounds
  where o.created_at >= day_start and o.created_at < as_of
), sales as (
  select p.period, o.kind, count(*) as total,
         count(*) filter (where canceled) as canceled,
         count(*) filter (where not canceled and paid) as paid_count,
         count(*) filter (where not canceled and not paid) as pending_count,
         count(*) filter (where not canceled and amount is null) as missing_amount,
         coalesce(sum(amount) filter (where not canceled),0) as gross,
         coalesce(sum(amount) filter (where not canceled and paid),0) as paid_amount,
         coalesce(sum(boxes) filter (where not canceled),0) as boxes
  from periods p join orders o on o.created_at >= p.t and o.created_at < p.until_at
  group by p.period, o.kind
), visits as (
  select p.period, case when v.source in ('instagram','threads','navercafe','direct','daangn','soso')
                        then v.source else 'other' end as source_group,
         count(*) as parcel_sessions, count(v.oid) as linked
  from periods p join hoonie_parcel_private.visit6 v on v.at >= p.t and v.at < p.until_at
  group by 1,2
)
select to_char(as_of at time zone 'Asia/Seoul','YYYY-MM-DD HH24:MI:SS') as as_of_kst,
       coalesce((select jsonb_agg(s order by s.period,s.kind) from sales s),'[]') as counts,
       coalesce((select jsonb_agg(v order by v.period,v.source_group) from visits v),'[]') as parcel,
       coalesce((select jsonb_agg(h) from public.hoonie_channel_day(date '2026-12-20') h),'[]') as tagged
from bounds;
