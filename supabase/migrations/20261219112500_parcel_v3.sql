-- 택배 전용 재고. 배달·픽업 상품표와 재고에는 접근하지 않는다.
-- 구형 관리 화면도 골드키위 자동 접수를 켤 수 없도록 잠근다.
alter table hoonie_parcel_private.settings add constraint legacy_parcel_closed_1219 check (enabled is false);
do $guard$
begin
 if exists(select 1 from hoonie_parcel_private.orders where status in ('received','packing'))
 then raise exception 'Resolve legacy parcel orders first'; end if;
end $guard$;

create table hoonie_parcel_private.gate_v3 (
 singleton boolean primary key check(singleton), enabled boolean not null default false
);
insert into hoonie_parcel_private.gate_v3(singleton) values(true);
create table hoonie_parcel_private.goods_v3 (
 sku uuid primary key default gen_random_uuid(),
 item text not null check(char_length(btrim(item)) between 1 and 60),
 spec text not null check(char_length(btrim(spec)) between 1 and 60),
 price int not null check(price between 1 and 100000000),
 freight int not null check(freight between 0 and 10000000),
 stock int not null check(stock>=0),
 enabled boolean not null default false,
 archived boolean not null default false,
 revision int not null default 1, quote_version int not null default 1,
 updated_at timestamptz not null default now()
);
create unique index parcel_distinct_goods_v3 on hoonie_parcel_private.goods_v3(lower(item),lower(spec)) where not archived;
create table hoonie_parcel_private.orders_v3 (
 id uuid primary key default gen_random_uuid(), request_key uuid unique not null,
 sku uuid not null references hoonie_parcel_private.goods_v3, quote_version int not null,
 item text not null, spec text not null, price int not null, freight int not null,
 receiver text not null, phone text not null, postal text not null, address text not null,
 status text not null default 'received' check(status in ('received','packing','sent','canceled')),
 created_at timestamptz not null default now(), handled_at timestamptz, handled_by uuid
);
create index parcel_recent_v3 on hoonie_parcel_private.orders_v3(created_at desc);
create index parcel_phone_v3 on hoonie_parcel_private.orders_v3(phone,created_at desc);
alter table hoonie_parcel_private.gate_v3 enable row level security;
alter table hoonie_parcel_private.goods_v3 enable row level security;
alter table hoonie_parcel_private.orders_v3 enable row level security;
revoke all on hoonie_parcel_private.gate_v3,hoonie_parcel_private.goods_v3,hoonie_parcel_private.orders_v3 from public,anon,authenticated;

create function public.retail_parcel_catalog_v3() returns jsonb
language sql stable security definer set search_path='' as $$
 with gate as (select exists(select from hoonie_parcel_private.gate_v3 where enabled)
 and not hoonie_parcel_private.maintenance_v1() as opened)
 select jsonb_build_object('enabled',opened,'offers',coalesce((
 select jsonb_agg(jsonb_build_object('sku',sku,'item',item,'spec',spec,'price',price,
 'freight',freight,'total',price+freight,'version',quote_version,'available',stock>0,'enabled',true)
 order by item,spec) from hoonie_parcel_private.goods_v3 where enabled and not archived and opened
 ),'[]'::jsonb)) from gate;
$$;

create function public.retail_parcel_request_v3(p_sku uuid,p_request uuid,p_version int,
 p_name text,p_phone text,p_postal text,p_address text,p_mainland boolean,p_consented boolean,p_total integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 g hoonie_parcel_private.goods_v3%rowtype;
 o hoonie_parcel_private.orders_v3%rowtype;
 nm text:=btrim(coalesce(p_name,'')); ph text:=regexp_replace(coalesce(p_phone,''),'[ -]','','g');
 pc text:=btrim(coalesce(p_postal,'')); addr text:=btrim(coalesce(p_address,'')); opened boolean;
begin
 if p_request is null or p_sku is null or p_version is null or p_total is null
 or p_consented is not true or p_mainland is not true then return '{"code":"invalid"}'; end if;
 if length(nm) not between 1 and 35 or ph !~ '^0[0-9]{8,10}$' or pc !~ '^[0-9]{5}$'
 or length(addr) not between 6 and 150 or (addr||nm) ~ '[[:cntrl:]]'
 or pc ~ '^(63|402|231)' or addr ~ '(제주|울릉|백령)' then return '{"code":"address"}'; end if;
 -- 한 시점에 한 접수만 처리해 요청키와 접수 상한을 함께 보호한다.
 select enabled into opened from hoonie_parcel_private.gate_v3 where singleton for update;
 select * into o from hoonie_parcel_private.orders_v3 where request_key=p_request;
 if found then
  if (o.sku,o.quote_version,o.receiver,o.phone,o.postal,o.address,o.price+o.freight)
    is distinct from (p_sku,p_version,nm,ph,pc,addr,p_total) then return '{"code":"duplicate"}'; end if;
  if o.status='canceled' then return '{"code":"canceled"}'; end if;
  return jsonb_build_object('ok',true,'id',o.id,'total',p_total,'retry',true);
 end if;
 if opened is not true or hoonie_parcel_private.maintenance_v1() then return '{"code":"closed"}'; end if;
 select * into g from hoonie_parcel_private.goods_v3 where sku=p_sku for update;
 if not found or not g.enabled or g.archived then return '{"code":"closed"}'; end if;
 if g.quote_version<>p_version or g.price+g.freight<>p_total then return '{"code":"changed"}'; end if;
 if g.stock<1 then return '{"code":"stock"}'; end if;
 if exists(select from hoonie_parcel_private.orders_v3 where phone=ph and status<>'canceled'
 and created_at>now()-interval '1 day') then return '{"code":"already"}'; end if;
 if (select count(*) from hoonie_parcel_private.orders_v3 where status='received')>=5
 or (select count(*) from hoonie_parcel_private.orders_v3 where created_at>now()-interval '1 minute')>=4
 then return '{"code":"busy"}'; end if;
 insert into hoonie_parcel_private.orders_v3(request_key,sku,quote_version,item,spec,price,freight,receiver,phone,postal,address)
 values(p_request,g.sku,g.quote_version,g.item,g.spec,g.price,g.freight,nm,ph,pc,addr) returning * into o;
 update hoonie_parcel_private.goods_v3 set stock=stock-1,revision=revision+1,updated_at=now() where sku=g.sku;
 return jsonb_build_object('ok',true,'id',o.id,'total',p_total);
end $$;

create function public.retail_parcel_staff_v3(p_action text,p_id uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 uid uuid:=auth.uid(); owner_ok boolean:=coalesce(public.app_role()='admin',false);
 g hoonie_parcel_private.goods_v3%rowtype; o hoonie_parcel_private.orders_v3%rowtype;
 nm text:=btrim(p_data->>'item'); spec_in text:=btrim(p_data->>'spec');
begin
 if uid is null or (not owner_ok and public.app_role() is distinct from 'staff') then return '{"code":"denied"}'; end if;
 if p_action='list' then
  return jsonb_build_object('ok',true,'owner',owner_ok,
   'enabled',exists(select from hoonie_parcel_private.gate_v3 where enabled),
   'goods',case when owner_ok then (select coalesce(jsonb_agg(to_jsonb(x) order by x.item,x.spec),'[]')
     from hoonie_parcel_private.goods_v3 x where not x.archived) else '[]'::jsonb end,
   'orders',(select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc),'[]') from
     (select id,created_at as at,receiver as name,item,spec,status,price,freight
       from hoonie_parcel_private.orders_v3 where owner_ok or status='packing'
       order by (status in ('received','packing')) desc,created_at desc limit 100) x));
 end if;
 if p_action='slip' then
  select * into o from hoonie_parcel_private.orders_v3 where id=p_id and status='packing';
  if not found then return '{"code":"not_ready"}'; end if;
  return jsonb_build_object('ok',true,'mode','parcel','status','packing','name',o.receiver,
   'phone',o.phone,'postal',o.postal,'addr',o.address,'items',jsonb_build_array(
   jsonb_build_object('name',o.item,'unit',o.spec,'packUnit','박스','qty',1)));
 end if;
 if not owner_ok then return '{"code":"denied"}'; end if;
 if p_action in ('save','archive') then
  if p_id is not null then
   select * into g from hoonie_parcel_private.goods_v3 where sku=p_id and not archived for update;
   if not found or (p_data->>'revision') is distinct from g.revision::text then return '{"code":"stale"}'; end if;
  end if;
  if p_action='archive' then
   if p_id is null then return '{"code":"invalid"}'; end if;
   if exists(select from hoonie_parcel_private.orders_v3 where sku=p_id and status in ('received','packing'))
     then return '{"code":"in_use"}'; end if;
   update hoonie_parcel_private.goods_v3 set archived=true,enabled=false,revision=revision+1,updated_at=now() where sku=p_id;
   return '{"ok":true}';
  end if;
  if nm is null or spec_in is null or (nm||spec_in) ~ '[[:cntrl:]]'
    or jsonb_typeof(p_data->'enabled') is distinct from 'boolean'
    or not coalesce((p_data->>'price') ~ '^[0-9]{1,9}$' and (p_data->>'freight') ~ '^[0-9]{1,8}$'
      and (p_data->>'stock') ~ '^[0-9]{1,7}$',false) then return '{"code":"invalid"}'; end if;
  if p_id is null then
   insert into hoonie_parcel_private.goods_v3(item,spec,price,freight,stock,enabled)
    values(nm,spec_in,(p_data->>'price')::int,(p_data->>'freight')::int,(p_data->>'stock')::int,
     (p_data->>'enabled')::boolean) returning * into g;
  else
   if (nm,spec_in) is distinct from (g.item,g.spec) and exists(select from hoonie_parcel_private.orders_v3
      where sku=p_id and status in ('received','packing')) then return '{"code":"in_use"}'; end if;
   update hoonie_parcel_private.goods_v3 set item=nm,spec=spec_in,price=(p_data->>'price')::int,
     freight=(p_data->>'freight')::int,stock=(p_data->>'stock')::int,enabled=(p_data->>'enabled')::boolean,
     revision=revision+1,quote_version=quote_version+1,updated_at=now() where sku=p_id returning * into g;
  end if;
  return jsonb_build_object('ok',true,'sku',g.sku);
 end if;
 select * into o from hoonie_parcel_private.orders_v3 where id=p_id for update;
 if not found then return '{"code":"not_found"}'; end if;
 if p_action='contact' and o.status in ('received','packing') then return jsonb_build_object('ok',true,'phone',o.phone);
 elsif p_action='ready' and o.status='received' then
  update hoonie_parcel_private.orders_v3 set status='packing',handled_at=now(),handled_by=uid where id=p_id;
 elsif p_action='sent' and o.status='packing' then
  update hoonie_parcel_private.orders_v3 set status='sent',handled_at=now(),handled_by=uid where id=p_id;
 elsif p_action='cancel' and o.status in ('received','packing') then
  if o.status='packing' and (p_data->'refund_checked') is distinct from 'true'::jsonb then return '{"code":"refund"}'; end if;
  update hoonie_parcel_private.orders_v3 set status='canceled',handled_at=now(),handled_by=uid where id=p_id;
  update hoonie_parcel_private.goods_v3 set stock=stock+1,revision=revision+1,updated_at=now() where sku=o.sku;
 else return '{"code":"state"}'; end if;
 return '{"ok":true}';
exception when unique_violation then return '{"code":"duplicate"}';
 when check_violation or not_null_violation or invalid_text_representation then return '{"code":"invalid"}';
end $$;

revoke all on function public.retail_parcel_staff_v3(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.retail_parcel_staff_v3(text,uuid,jsonb) to authenticated;
revoke all on function public.retail_parcel_catalog_v3(),public.retail_parcel_request_v3(uuid,uuid,int,text,text,text,text,boolean,boolean,int) from public,anon,authenticated;
grant execute on function public.retail_parcel_catalog_v3(),public.retail_parcel_request_v3(uuid,uuid,int,text,text,text,text,boolean,boolean,int) to anon,authenticated;
notify pgrst,'reload schema';
select public.retail_parcel_catalog_v3() as parcel,enabled as legacy from hoonie_parcel_private.settings where id;
