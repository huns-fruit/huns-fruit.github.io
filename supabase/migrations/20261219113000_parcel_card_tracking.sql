-- 택배 전용. 기존 배달 및 픽업 함수, 상품, 재고는 변경하지 않는다.
alter table hoonie_parcel_private.gate_v3 add column card_enabled boolean not null default false;
do $$ begin
 if not exists(select from hoonie_parcel_private.gate_v3 where singleton and not enabled)
 then raise exception 'Parcel gate must be closed'; end if;
end $$;
alter table hoonie_parcel_private.orders_v3
 add column pay_state text not null default 'bank' check(pay_state in ('bank','reserved','confirming','paid','refunding','refunded','void')),
 add column payment_key text unique,
 add column paid_at timestamptz,
 add column carrier text check(carrier in ('logen','cj','post','hanjin','lotte')),
 add column waybill text check(waybill ~ '^[0-9]{9,14}$'),
 add column sent_at timestamptz,
 add column delivered_at timestamptz;
create unique index parcel_waybill_once on hoonie_parcel_private.orders_v3(carrier,waybill) where waybill is not null;

-- 기존 접수와 관리자 함수로 새 결제/송장 절차를 건너뛰지 못하게 한다.
revoke execute on function public.retail_parcel_request_v3(uuid,uuid,int,text,text,text,text,boolean,boolean,int),
 public.retail_parcel_staff_v3(text,uuid,jsonb) from public, anon, authenticated;

create function hoonie_parcel_private.expire_cards() returns void language plpgsql set search_path='' as $$
begin
 with expired as (
  update hoonie_parcel_private.orders_v3 set status='canceled',pay_state='void',handled_at=now()
  where status='received' and pay_state='reserved' and created_at<=now()-interval '15 minutes'
  returning sku
 ), counts as (select sku,count(*)::int as n from expired group by sku)
 update hoonie_parcel_private.goods_v3 g set stock=g.stock+c.n,revision=g.revision+1,updated_at=now()
 from counts c where g.sku=c.sku;
end $$;
revoke all on function hoonie_parcel_private.expire_cards() from public,anon,authenticated;

create function public.retail_parcel_catalog_v4() returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb;
begin
 if exists(select from hoonie_parcel_private.gate_v3 where enabled) then
  perform hoonie_parcel_private.expire_cards();
 end if;
 r:=public.retail_parcel_catalog_v3();
 return r||jsonb_build_object('card',(r->>'enabled')::boolean and exists(select from hoonie_parcel_private.gate_v3 where card_enabled));
end $$;

create function public.retail_parcel_request_v4(p_sku uuid,p_request uuid,p_version int,
 p_name text,p_phone text,p_postal text,p_address text,p_mainland boolean,p_consented boolean,p_total integer,p_card boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; o hoonie_parcel_private.orders_v3%rowtype; gate hoonie_parcel_private.gate_v3%rowtype;
begin
 select * into strict gate from hoonie_parcel_private.gate_v3 where singleton for update;
 if not gate.enabled or (p_card and not gate.card_enabled) then return '{"code":"closed"}'; end if;
 perform hoonie_parcel_private.expire_cards();
 r:=public.retail_parcel_request_v3(p_sku,p_request,p_version,p_name,p_phone,p_postal,p_address,p_mainland,p_consented,p_total);
 if (r->>'ok') is distinct from 'true' then return r; end if;
 select * into strict o from hoonie_parcel_private.orders_v3 where id=(r->>'id')::uuid for update;
 if r ? 'retry' then
  if (o.pay_state<>'bank') is distinct from p_card then return '{"code":"duplicate"}'; end if;
  if p_card and o.pay_state<>'reserved' then return '{"code":"review"}'; end if;
 elsif p_card then
  update hoonie_parcel_private.orders_v3 set pay_state='reserved' where id=o.id;
 end if;
 return r||jsonb_build_object('card',p_card,'item',o.item);
end $$;

create function public.retail_parcel_track_v4(p_id uuid,p_phone text) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce((select jsonb_build_object('ok',true,'item',item,'spec',spec,'status',status,
 'payment',pay_state,'carrier',carrier,'waybill',waybill,'sent_at',sent_at,'delivered_at',delivered_at)
 from hoonie_parcel_private.orders_v3 where id=p_id and phone=regexp_replace(p_phone,'[ -]','','g')),
 '{"code":"missing"}'::jsonb)
$$;

-- 토스 API 호출 전후의 상태 전환은 전용 서버 함수만 실행한다.
create function public.parcel_payment_server_v4(p_action text,p_id uuid,p_key text,p_amount int,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o hoonie_parcel_private.orders_v3%rowtype;
begin
 if p_action='claim' and not exists(select from hoonie_parcel_private.gate_v3 where enabled and card_enabled)
 then return '{"code":"closed"}'; end if;
 select * into o from hoonie_parcel_private.orders_v3 where id=p_id for update;
 if not found or o.pay_state='bank' then return '{"code":"missing"}'; end if;
 if p_action in ('claim','abandon') and o.request_key is distinct from p_request then return '{"code":"missing"}'; end if;
 if p_action='abandon' and o.pay_state='reserved' then
  update hoonie_parcel_private.orders_v3 set pay_state='void',status='canceled',handled_at=now() where id=p_id;
  update hoonie_parcel_private.goods_v3 set stock=stock+1,revision=revision+1,updated_at=now() where sku=o.sku;
  return '{"ok":true}';
 end if;
 if p_action='read' then
  return jsonb_build_object('ok',true,'state',o.pay_state,'key',o.payment_key,'total',o.price+o.freight);
 end if;
 if p_amount is distinct from o.price+o.freight or coalesce(length(p_key),0) not between 1 and 200
 then return '{"code":"invalid"}'; end if;
 if p_action='claim' and o.pay_state='reserved' and o.created_at>now()-interval '15 minutes' then
  update hoonie_parcel_private.orders_v3 set pay_state='confirming',payment_key=p_key where id=p_id;
  return '{"ok":true,"state":"confirming"}';
 end if;
 if o.payment_key is distinct from p_key then return '{"code":"state"}'; end if;
 if p_action='paid' and o.pay_state='confirming' then
  update hoonie_parcel_private.orders_v3 set status='packing',pay_state='paid',paid_at=now() where id=p_id;
  return '{"ok":true,"state":"paid"}';
 elsif (p_action='refunded' and o.pay_state='refunding') or (p_action='failed' and o.pay_state='confirming') then
  update hoonie_parcel_private.orders_v3 set status='canceled',pay_state=case when p_action='refunded' then 'refunded' else 'void' end,handled_at=now() where id=p_id;
  update hoonie_parcel_private.goods_v3 set stock=stock+1,revision=revision+1,updated_at=now() where sku=o.sku;
  return '{"ok":true,"state":"canceled"}';
 elsif p_action in ('claim','paid') and o.pay_state in ('paid','confirming') then
  return jsonb_build_object('ok',true,'state',o.pay_state);
 end if;
 return '{"code":"state"}';
end $$;

create function public.retail_parcel_staff_v4(p_action text,p_id uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; o hoonie_parcel_private.orders_v3%rowtype; uid uuid:=auth.uid();
 co text:=p_data->>'carrier'; num text:=regexp_replace(p_data->>'waybill','[ -]','','g');
begin
 if uid is null or coalesce(public.app_role(),'') not in ('admin','staff') then return '{"code":"denied"}'; end if;
 if p_action='list' then
  perform hoonie_parcel_private.expire_cards();
  r:=public.retail_parcel_staff_v3('list');
  return r||jsonb_build_object('orders',coalesce((
   select jsonb_agg(t.entry||jsonb_build_object('payment',x.pay_state,'carrier',x.carrier,'waybill',x.waybill,
    'sent_at',x.sent_at,'delivered_at',x.delivered_at) order by t.seq)
   from jsonb_array_elements(r->'orders') with ordinality t(entry,seq)
   join hoonie_parcel_private.orders_v3 x on x.id=(t.entry->>'id')::uuid),'[]'::jsonb));
 end if;
 if p_action in ('save','archive','contact') then return public.retail_parcel_staff_v3(p_action,p_id,p_data); end if;
 select * into o from hoonie_parcel_private.orders_v3 where id=p_id for update;
 if not found then return '{"code":"not_found"}'; end if;
 if p_action='slip' and o.pay_state in ('bank','paid') then return public.retail_parcel_staff_v3('slip',p_id); end if;
 if public.app_role() is distinct from 'admin' then return '{"code":"denied"}'; end if;
 if p_action in ('ready','cancel') and o.pay_state='bank' then
  return public.retail_parcel_staff_v3(p_action,p_id,p_data);
 elsif p_action='review' and o.pay_state in ('confirming','refunding') then
  return '{"ok":true}';
 elsif p_action='refund' and o.status='packing' and o.pay_state in ('paid','refunding') then
  update hoonie_parcel_private.orders_v3 set pay_state='refunding',handled_by=uid,handled_at=now() where id=p_id;
  return '{"ok":true}';
 elsif p_action in ('sent','correct') and o.pay_state in ('bank','paid') and
  ((p_action='sent' and o.status='packing') or (p_action='correct' and o.status='sent' and o.delivered_at is null)) then
  if co is null or co not in ('logen','cj','post','hanjin','lotte') or num is null or num !~ '^[0-9]{9,14}$'
    or (co='logen' and length(num)<>11) or (co='post' and length(num)<>13) then return '{"code":"waybill"}'; end if;
  if p_action='correct' and (o.waybill is distinct from (p_data->>'previous') or o.carrier is distinct from (p_data->>'previous_carrier'))
    then return '{"code":"stale"}'; end if;
  update hoonie_parcel_private.orders_v3 set carrier=co,waybill=num,status='sent',sent_at=coalesce(sent_at,now()),
    handled_by=uid,handled_at=now() where id=p_id;
 elsif p_action='delivered' and o.status='sent' and o.delivered_at is null and o.waybill=p_data->>'previous' and o.carrier=p_data->>'previous_carrier' then
  update hoonie_parcel_private.orders_v3 set delivered_at=now(),handled_by=uid,handled_at=now() where id=p_id;
 else return '{"code":"state"}'; end if;
 return '{"ok":true}';
exception when unique_violation then return '{"code":"used"}';
end $$;

revoke all on function public.parcel_payment_server_v4(text,uuid,text,int,uuid) from public,anon,authenticated;
grant execute on function public.parcel_payment_server_v4(text,uuid,text,int,uuid) to service_role;
revoke all on function public.retail_parcel_staff_v4(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.retail_parcel_staff_v4(text,uuid,jsonb) to authenticated;
revoke all on function public.retail_parcel_catalog_v4(),public.retail_parcel_track_v4(uuid,text),public.retail_parcel_request_v4(uuid,uuid,int,text,text,text,text,boolean,boolean,int,boolean) from public,anon,authenticated;
grant execute on function public.retail_parcel_catalog_v4(),public.retail_parcel_track_v4(uuid,text),public.retail_parcel_request_v4(uuid,uuid,int,text,text,text,text,boolean,boolean,int,boolean) to anon,authenticated;
notify pgrst,'reload schema';
select public.retail_parcel_catalog_v4() as catalog,enabled,card_enabled from hoonie_parcel_private.gate_v3;
