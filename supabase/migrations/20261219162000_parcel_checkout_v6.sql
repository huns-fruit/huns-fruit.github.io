-- Parcel only. Run as one transaction before the frontend, while intake is closed.
do $$begin
 if not exists(select from hoonie_parcel_private.gate_v3 where singleton and not enabled and not card_enabled for update)
 or exists(select from hoonie_parcel_private.settings where enabled) then raise exception 'Parcel not closed';end if;
end$$;
create table hoonie_parcel_private.area6(zip text primary key check(zip~'^[0-9]{5}$'),prefix text not null check(length(prefix)>=2));
create table hoonie_parcel_private.calendar6(id boolean primary key check(id),cutoff time,closed date[] not null default '{}');
insert into hoonie_parcel_private.calendar6(id) values(true);
create sequence hoonie_parcel_private.line6;
create table hoonie_parcel_private.visit6(
 sid uuid primary key default gen_random_uuid(),source text not null,at timestamptz not null default now(),
 seq bigint unique,until_at timestamptz,oid uuid unique references hoonie_parcel_private.orders_v3(id) on delete cascade,
 request uuid unique);
create index parcel_visit_day6 on hoonie_parcel_private.visit6(at);
create index parcel_wait6 on hoonie_parcel_private.visit6(seq) where oid is null and seq is not null;
create table hoonie_parcel_private.claim6(
 oid uuid primary key references hoonie_parcel_private.orders_v3(id) on delete cascade,
 kind text not null,reason text not null,photo bytea not null,at timestamptz not null default now());
create table hoonie_parcel_private.print6(oid uuid primary key references hoonie_parcel_private.orders_v3(id) on delete cascade,at timestamptz default now());
revoke all on hoonie_parcel_private.visit6,hoonie_parcel_private.area6,hoonie_parcel_private.calendar6,hoonie_parcel_private.claim6,hoonie_parcel_private.print6,hoonie_parcel_private.line6 from public,anon,authenticated;
alter table hoonie_parcel_private.visit6 enable row level security;
alter table hoonie_parcel_private.area6 enable row level security;
alter table hoonie_parcel_private.calendar6 enable row level security;
alter table hoonie_parcel_private.claim6 enable row level security;
alter table hoonie_parcel_private.print6 enable row level security;

create function hoonie_parcel_private.zone6(zipcode text,addr text) returns text
language sql stable set search_path='' as $$
 select case when coalesce(zipcode,'')!~'^[0-9]{5}$' or length(coalesce(addr,''))<6 then 'invalid'
 when zipcode~'^(63|402|231)' or regexp_replace(addr,'[[:space:]]','','g')~'(제주|울릉|백령)' then 'blocked'
 when exists(select from hoonie_parcel_private.area6 a where a.zip=zipcode and
 starts_with(regexp_replace(addr,'[[:space:]]','','g'),regexp_replace(a.prefix,'[[:space:]]','','g'))) then 'ok'
 else 'review' end
$$;
revoke all on function hoonie_parcel_private.zone6(text,text) from public,anon,authenticated;

create function public.retail_parcel_checkout_v6(op text,x jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 k constant uuid:='7c1ba280-6048-4a13-a797-f2d9314dc13f';
 s hoonie_parcel_private.visit6%rowtype;
 a jsonb:=x->'p'; req uuid; r jsonb; n integer; slots int; ahead int;
 localtime6 timestamp:=now() at time zone 'Asia/Seoul'; ship date; photo6 bytea;
begin
 if op='claim' then
   if (x->>'kind') is null or x->>'kind' not in ('교환','환불') or length(trim(coalesce(x->>'reason',''))) not between 1 and 300
   or length(coalesce(x->>'photo','')) not between 128 and 1350000 then return '{"code":"invalid"}';end if;
   select id into req from hoonie_parcel_private.orders_v3 where id=(x->>'id')::uuid and status='sent'
    and phone=regexp_replace(x->>'phone','[ -]','','g');
   if req is null then return '{"code":"invalid"}';end if;
   photo6:=decode(x->>'photo','base64');
   if octet_length(photo6)>1000000 or substring(photo6 from 1 for 3)<>decode('ffd8ff','hex')
    or substring(photo6 from octet_length(photo6)-1)<>decode('ffd9','hex') then return '{"code":"invalid"}';end if;
   insert into hoonie_parcel_private.claim6(oid,kind,reason,photo) values(req,x->>'kind',trim(x->>'reason'),photo6)
    on conflict do nothing;
   return jsonb_build_object('ok',true,'created',found);
 end if;
 if op='info' then
   select localtime6::date+i into ship from hoonie_parcel_private.calendar6 c cross join generate_series(0,29) i
    where cutoff is not null and localtime6::date+i < date '2028-01-01' and (i>0 or localtime6::time<cutoff)
    and extract(isodow from localtime6::date+i)<6 and not(localtime6::date+i=any(c.closed)) order by i limit 1;
   return jsonb_build_object('ship',ship);
 end if;
 if op='zone' then return jsonb_build_object('zone',hoonie_parcel_private.zone6(x->>'postal',x->>'addr'));end if;
 if op='submit' then perform singleton from hoonie_parcel_private.gate_v3 for update;end if;
 if not exists(select from hoonie_parcel_private.gate_v3 where enabled) or hoonie_parcel_private.maintenance_v1()
 then return '{"code":"closed"}';end if;
 if op='visit' then
   select * into s from hoonie_parcel_private.visit6 where sid=(x->>'sid')::uuid and at>now()-interval '24 hours';
   if not found then
     if (select count(*) from hoonie_parcel_private.visit6 where at>now()-interval '1 minute')>=300 then return '{"code":"busy"}';end if;
     insert into hoonie_parcel_private.visit6(source) values(case when x->>'source' in ('threads','instagram','navercafe')
       then x->>'source' else 'direct' end) returning * into s;
   end if;
   return jsonb_build_object('sid',s.sid);
 end if;
 if op is null or op not in ('poll','submit','leave') then return '{"code":"invalid"}';end if;
 select * into s from hoonie_parcel_private.visit6 where sid=(x->>'sid')::uuid and at>now()-interval '24 hours' for update;
 if not found then return '{"code":"expired"}';end if;
 if op='leave' then
  update hoonie_parcel_private.visit6 set seq=null,until_at=null where sid=s.sid and oid is null;
  return '{"ok":true}';
 end if;
 if op='submit' then
   req:=(a->>'p_request')::uuid;
   if req is null or (a->>'p_sku')::uuid is distinct from k or (a->>'p_version')::int is null
    or (a->>'p_total')::int is null or (a->>'p_card')::boolean is null or (a->>'p_consented')::boolean is not true
    or (a->>'p_mainland')::boolean is not true then return '{"code":"invalid"}';end if;
   if hoonie_parcel_private.zone6(a->>'p_postal',a->>'p_address')<>'ok' then return '{"code":"address"}';end if;
   if (s.oid is not null and req is distinct from s.request) or exists(select from hoonie_parcel_private.orders_v3
     where request_key=req and id is distinct from s.oid) then return '{"code":"duplicate"}';end if;
   perform hoonie_parcel_private.expire_cards();
 elsif s.oid is not null then return '{"code":"done"}';
 end if;
 if s.oid is null then
  select stock into n from hoonie_parcel_private.goods_v3 where sku=k and enabled and not archived;
  if n is null then return '{"code":"closed"}';end if;
  if n<1 then return '{"code":"stock"}';end if;
  if s.seq is null or s.until_at<=now() then
   if op='poll' then return '{"code":"expired"}';end if;
   update hoonie_parcel_private.visit6 set seq=nextval('hoonie_parcel_private.line6'),until_at=now()+interval '90 seconds'
     where sid=s.sid returning * into s;
  elsif s.until_at<now()+interval '40 seconds' then
   update hoonie_parcel_private.visit6 set until_at=now()+interval '90 seconds' where sid=s.sid;
  end if;
  select count(*) into ahead from hoonie_parcel_private.visit6 where oid is null and seq<s.seq and until_at>now();
  slots:=least(n,4-(select count(*) from hoonie_parcel_private.orders_v3 where created_at>now()-interval '1 minute'),
    5-(select count(*) from hoonie_parcel_private.orders_v3 where status='received'));
  if ahead>=slots then return jsonb_build_object('code','waiting','ahead',ahead);end if;
  if op='poll' then return '{"code":"turn"}';end if;
 end if;
 r:=public.retail_parcel_request_v4(k,req,(a->>'p_version')::int,a->>'p_name',a->>'p_phone',
   a->>'p_postal',a->>'p_address',true,true,(a->>'p_total')::int,(a->>'p_card')::boolean);
 if s.oid is null then
  update hoonie_parcel_private.visit6 set oid=(r->>'id')::uuid,request=case when r->>'ok'='true' then req end,
    seq=null,until_at=null where sid=s.sid;
 end if;
 return r;
exception when invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value then return '{"code":"invalid"}';
end$$;
revoke all on function public.retail_parcel_checkout_v6(text,jsonb) from public,anon,authenticated;
grant execute on function public.retail_parcel_checkout_v6(text,jsonb) to anon,authenticated;
revoke execute on function public.retail_parcel_request_v4(uuid,uuid,int,text,text,text,text,boolean,boolean,int,boolean) from public,anon,authenticated;
update hoonie_parcel_private.calendar6 set cutoff='14:00',closed=array[
'2026-12-25','2027-01-01','2027-02-08','2027-02-09','2027-03-01','2027-05-03','2027-05-05','2027-05-13',
'2027-07-19','2027-08-16','2027-09-14','2027-09-15','2027-09-16','2027-10-04','2027-10-11','2027-12-27']::date[];
create unique index parcel_logen_unique6 on hoonie_parcel_private.orders_v3(waybill) where carrier='logen' and waybill is not null;
create function public.retail_parcel_owner_v6(op text,x jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 o hoonie_parcel_private.orders_v3%rowtype;
 v jsonb; r jsonb; items jsonb:='[]'; k uuid;
begin
 if auth.uid() is null or public.app_role() is distinct from 'admin' then return '{"code":"denied"}'; end if;
 if op='zone_set' and coalesce(x->>'zip','')~'^[0-9]{5}$' and (x->>'zip')!~'^(63|402|231)' then
  if x->>'remove'='true' then
   delete from hoonie_parcel_private.area6 where zip=x->>'zip';
  elsif length(trim(x->>'prefix')) between 2 and 50 and x->>'confirmed'='true' then
   insert into hoonie_parcel_private.area6(zip,prefix) values(x->>'zip',trim(x->>'prefix'))
     on conflict(zip) do update set prefix=excluded.prefix;
  else return '{"code":"invalid"}'; end if;
  return '{"ok":true}';
 end if;
 if op='dashboard' then
   return jsonb_build_object('ok',true,
   'zones',(select count(*) from hoonie_parcel_private.area6),
   'orders',coalesce((select jsonb_agg(to_jsonb(z)) from
     (select id,item,spec,price,freight,pay_state,created_at,
      hoonie_parcel_private.zone6(postal,address)='ok' as ready from hoonie_parcel_private.orders_v3
      where status='packing' and pay_state in ('paid','bank') and waybill is null order by created_at limit 100) z),'[]'),
   'claims',coalesce((select jsonb_agg(to_jsonb(z)) from
    (select oid as id,kind,reason,'확인 대기'::text stage from hoonie_parcel_private.claim6 order by at desc limit 100) z),'[]'),
   'report',coalesce((select jsonb_agg(to_jsonb(z)) from
    (select source,count(*) visits,count(oid) orders,count(*) filter(where paid) paid,
     count(*) filter(where status='canceled') canceled,coalesce(sum(price) filter(where paid),0) sales,
     coalesce(sum(freight) filter(where paid),0) shipping from
     (select s.source,s.oid,p.price,p.freight,p.status,p.status in ('packing','sent') and p.pay_state in ('bank','paid') paid
      from hoonie_parcel_private.visit6 s left join hoonie_parcel_private.orders_v3 p on p.id=s.oid
      where s.at>=date_trunc('day',now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul') b group by source) z),'[]'));
 end if;
 if op='pulse' then
   return jsonb_build_object('ok',true,'active',(select enabled from hoonie_parcel_private.gate_v3),
     'events',coalesce((select jsonb_agg(to_jsonb(z)) from
        (select id,status,pay_state,created_at from hoonie_parcel_private.orders_v3
         where status in ('packing','received') and pay_state in ('bank','paid') order by created_at desc limit 100) z),'[]'),
     'claims',coalesce((select jsonb_agg(oid) from hoonie_parcel_private.claim6),'[]'));
 end if;
 if op='photo' then
   return (select jsonb_build_object('ok',true,'photo',encode(photo,'base64')) from hoonie_parcel_private.claim6 where oid=(x->>'id')::uuid);
 end if;
 if op='print' then
   k:=(x->>'id')::uuid;
   select * into o from hoonie_parcel_private.orders_v3 where id=k for update;
   if not found or hoonie_parcel_private.zone6(o.postal,o.address)<>'ok' then return '{"code":"hold"}';end if;
   r:=public.retail_parcel_staff_v4('slip',k,'{}');
   if r->>'ok'='true' then
    insert into hoonie_parcel_private.print6 values(k,now()) on conflict do nothing;
    if found then return r;end if;
   end if;
   return '{"code":"skip"}';
 end if;
 if op in ('batch','export') and jsonb_typeof(x)='array' and jsonb_array_length(x) between 1 and 100 then
  for v in select value from jsonb_array_elements(x) order by value->>'id' loop
    k:=(v->>'id')::uuid;
    select * into o from hoonie_parcel_private.orders_v3 where id=k for update;
    if not found or o.status<>'packing' or o.pay_state not in ('bank','paid') or o.waybill is not null
      or hoonie_parcel_private.zone6(o.postal,o.address)<>'ok' then raise exception 'hold';end if;
    if op='batch' then
     if coalesce(v->>'waybill','')!~'^[0-9]{11}$' then raise exception 'waybill';end if;
     r:=public.retail_parcel_staff_v4('sent',k,jsonb_build_object('carrier','logen','waybill',v->>'waybill'));
     if r->>'ok' is distinct from 'true' then raise exception 'hold';end if;
    else
     items:=items||jsonb_build_array(jsonb_build_array(k,o.receiver,o.phone,o.postal,o.address,o.item,o.spec,1,o.price,o.freight));
    end if;
  end loop;
  return jsonb_build_object('ok',true,'rows',items,'count',jsonb_array_length(x));
 end if;
 return '{"code":"invalid"}';
exception when raise_exception or invalid_text_representation or unique_violation then return '{"code":"hold"}';
end$$;
revoke all on function public.retail_parcel_owner_v6(text,jsonb) from public,anon,authenticated;
grant execute on function public.retail_parcel_owner_v6(text,jsonb) to authenticated;
select cron.schedule('parcel-visit6-clean','17 18 * * *',$cleanup$
delete from hoonie_parcel_private.visit6 where at<now()-interval '8 days';
$cleanup$);
notify pgrst,'reload schema';
