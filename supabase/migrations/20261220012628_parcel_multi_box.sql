-- 단구점 택배. 기존 주문은 1박스. price와 freight는 결제·환불·매출에서 사용하는 주문 전체 금액이다.
-- 한 트랜잭션에서 설치한다. 실주문·결제·송장 발행, 상품 가격/재고 변경은 실행하지 않는다.
set local lock_timeout='4s';
alter table hoonie_parcel_private.orders_v3
  add column qty integer not null default 1 check(qty between 1 and 999);
comment on column hoonie_parcel_private.orders_v3.qty is '주문 박스 수. 상품가와 운임은 각각 박스 수를 곱한 합계';

-- 기존 첫 송장 열은 구형 조회용으로 유지하고 송장 전체의 중복 방지는 이 표에서 처리한다.
create table hoonie_parcel_private.box_labels7(
 oid uuid not null references hoonie_parcel_private.orders_v3(id) on delete cascade,
 box_no int not null check(box_no between 1 and 999),
 carrier text not null check(carrier in ('logen','cj','post','hanjin','lotte')),
 waybill text not null check(waybill ~ '^[0-9]{9,14}$'),
 primary key(oid,box_no), unique(carrier,waybill)
);
alter table hoonie_parcel_private.box_labels7 enable row level security;
revoke all on hoonie_parcel_private.box_labels7 from public,anon,authenticated;
insert into hoonie_parcel_private.box_labels7(oid,box_no,carrier,waybill)
 select id,1,carrier,waybill from hoonie_parcel_private.orders_v3 where waybill is not null;

create function hoonie_parcel_private.labels7(p_id uuid) returns jsonb
language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(waybill order by box_no),'[]'::jsonb)
 from hoonie_parcel_private.box_labels7 where oid=p_id
$$;
revoke all on function hoonie_parcel_private.labels7(uuid) from public,anon,authenticated;

-- 기존 수량 없는 화면과 재시도는 1박스로 접수한다. 서버에서 단가와 잔여 재고를 잠그고 다시 계산한다.
create function hoonie_parcel_private.order_boxes7(p_sku uuid,p_request uuid,p_version int,
 p_name text,p_phone text,p_postal text,p_address text,p_mainland boolean,p_consented boolean,p_total integer,p_qty integer)
returns jsonb language plpgsql set search_path='' as $$
declare
 g hoonie_parcel_private.goods_v3%rowtype;
 o hoonie_parcel_private.orders_v3%rowtype;
 nm text:=btrim(coalesce(p_name,'')); ph text:=regexp_replace(coalesce(p_phone,''),'[ -]','','g');
 pc text:=btrim(coalesce(p_postal,'')); addr text:=btrim(coalesce(p_address,'')); opened boolean;
begin
 if p_qty is null or p_qty not between 1 and 999 or p_request is null or p_sku is null or p_version is null or p_total is null
 or p_consented is not true or p_mainland is not true then return '{"code":"invalid"}'; end if;
 if length(nm) not between 1 and 35 or ph !~ '^0[0-9]{8,10}$' or pc !~ '^[0-9]{5}$'
 or length(addr) not between 6 and 150 or (addr||nm) ~ '[[:cntrl:]]'
 or hoonie_parcel_private.zone6(pc,addr)<>'ok' then return '{"code":"address"}'; end if;
 -- 한 시점에 한 접수만 처리해 요청키와 접수 상한을 함께 보호한다.
 select enabled into opened from hoonie_parcel_private.gate_v3 where singleton for update;
 select * into o from hoonie_parcel_private.orders_v3 where request_key=p_request;
 if found then
  if (o.sku,o.quote_version,o.receiver,o.phone,o.postal,o.address,o.price+o.freight,o.qty)
    is distinct from (p_sku,p_version,nm,ph,pc,addr,p_total,p_qty) then return '{"code":"duplicate"}'; end if;
  if o.status='canceled' then return '{"code":"canceled"}'; end if;
  return jsonb_build_object('ok',true,'id',o.id,'total',p_total,'retry',true);
 end if;
 if opened is not true or hoonie_parcel_private.maintenance_v1() then return '{"code":"closed"}'; end if;
 select * into g from hoonie_parcel_private.goods_v3 where sku=p_sku for update;
 if not found or not g.enabled or g.archived then return '{"code":"closed"}'; end if;
 if g.quote_version<>p_version or (g.price::bigint+g.freight)*p_qty<>p_total then return '{"code":"changed"}'; end if;
 if g.stock<p_qty then return '{"code":"stock"}'; end if;
 if (select count(*) from hoonie_parcel_private.orders_v3 where status='received')>=5
 or (select count(*) from hoonie_parcel_private.orders_v3 where created_at>now()-interval '1 minute')>=4
 then return '{"code":"busy"}'; end if;
 insert into hoonie_parcel_private.orders_v3(request_key,sku,quote_version,item,spec,price,freight,qty,receiver,phone,postal,address)
 values(p_request,g.sku,g.quote_version,g.item,g.spec,g.price*p_qty,g.freight*p_qty,p_qty,nm,ph,pc,addr) returning * into o;
 update hoonie_parcel_private.goods_v3 set stock=stock-p_qty,revision=revision+1,updated_at=now() where sku=g.sku;
 return jsonb_build_object('ok',true,'id',o.id,'total',p_total);
end $$;

create function hoonie_parcel_private.pay_boxes7(p_sku uuid,p_request uuid,p_version int,
 p_name text,p_phone text,p_postal text,p_address text,p_mainland boolean,p_consented boolean,p_total integer,p_card boolean,p_qty integer)
returns jsonb language plpgsql set search_path='' as $$
declare r jsonb; o hoonie_parcel_private.orders_v3%rowtype; gate hoonie_parcel_private.gate_v3%rowtype;
begin
 select * into strict gate from hoonie_parcel_private.gate_v3 where singleton for update;
 if not gate.enabled or (p_card and not gate.card_enabled) then return '{"code":"closed"}'; end if;
 perform hoonie_parcel_private.expire_cards();
 r:=hoonie_parcel_private.order_boxes7(p_sku,p_request,p_version,p_name,p_phone,p_postal,p_address,p_mainland,p_consented,p_total,p_qty);
 if (r->>'ok') is distinct from 'true' then return r; end if;
 select * into strict o from hoonie_parcel_private.orders_v3 where id=(r->>'id')::uuid for update;
 if r ? 'retry' then
  if (o.pay_state<>'bank') is distinct from p_card then return '{"code":"duplicate"}'; end if;
  if p_card and o.pay_state<>'reserved' then return '{"code":"review"}'; end if;
 elsif p_card then
  update hoonie_parcel_private.orders_v3 set pay_state='reserved' where id=o.id;
 end if;
 return r||jsonb_build_object('card',p_card,'item',o.item,'qty',o.qty);
end $$;
revoke all on function hoonie_parcel_private.order_boxes7(uuid,uuid,int,text,text,text,text,boolean,boolean,int,int),
 hoonie_parcel_private.pay_boxes7(uuid,uuid,int,text,text,text,text,boolean,boolean,int,boolean,int) from public,anon,authenticated;

-- 구버전 비공개 함수도 동일한 재고/금액 검사를 사용한다.
create or replace function public.retail_parcel_request_v3(p_sku uuid,p_request uuid,p_version int,
 p_name text,p_phone text,p_postal text,p_address text,p_mainland boolean,p_consented boolean,p_total integer)
returns jsonb language sql security definer set search_path='' as $$
 select hoonie_parcel_private.order_boxes7(p_sku,p_request,p_version,p_name,p_phone,p_postal,p_address,p_mainland,p_consented,p_total,1)
$$;
create or replace function public.retail_parcel_request_v4(p_sku uuid,p_request uuid,p_version int,
 p_name text,p_phone text,p_postal text,p_address text,p_mainland boolean,p_consented boolean,p_total integer,p_card boolean)
returns jsonb language sql security definer set search_path='' as $$
 select hoonie_parcel_private.pay_boxes7(p_sku,p_request,p_version,p_name,p_phone,p_postal,p_address,p_mainland,p_consented,p_total,p_card,1)
$$;
revoke all on function public.retail_parcel_request_v3(uuid,uuid,int,text,text,text,text,boolean,boolean,int),
 public.retail_parcel_request_v4(uuid,uuid,int,text,text,text,text,boolean,boolean,int,boolean) from public,anon,authenticated;

create or replace function hoonie_parcel_private.expire_cards() returns void language plpgsql set search_path='' as $$
begin
 with expired as (
  update hoonie_parcel_private.orders_v3 set status='canceled',pay_state='void',handled_at=now()
  where status='received' and pay_state='reserved' and created_at<=now()-interval '15 minutes'
  returning sku,qty
 ), counts as (select sku,sum(qty)::int as n from expired group by sku)
 update hoonie_parcel_private.goods_v3 g set stock=g.stock+c.n,revision=g.revision+1,updated_at=now()
 from counts c where g.sku=c.sku;
end $$;

create or replace function public.parcel_payment_server_v4(p_action text,p_id uuid,p_key text,p_amount int,p_request uuid)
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
  update hoonie_parcel_private.goods_v3 set stock=stock+o.qty,revision=revision+1,updated_at=now() where sku=o.sku;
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
  update hoonie_parcel_private.goods_v3 set stock=stock+o.qty,revision=revision+1,updated_at=now() where sku=o.sku;
  return '{"ok":true,"state":"canceled"}';
 elsif p_action in ('claim','paid') and o.pay_state in ('paid','confirming') then
  return jsonb_build_object('ok',true,'state',o.pay_state);
 end if;
 return '{"code":"state"}';
end $$;

create or replace function public.retail_parcel_checkout_v6(op text,x jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 k constant uuid:='7c1ba280-6048-4a13-a797-f2d9314dc13f';
 s hoonie_parcel_private.visit6%rowtype;
 a jsonb:=x->'p'; boxes integer:=1; req uuid; r jsonb; n integer; slots int; ahead int;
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
   -- 접수된 세션을 재방문하면 새 주문용 세션을 만든다. 기존 접수키 재시도는 계속 기존 주문으로 연결한다.
   if not found or s.oid is not null then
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
   if a ? 'p_qty' then
     if jsonb_typeof(a->'p_qty') is distinct from 'number' or (a->>'p_qty') !~ '^[1-9][0-9]{0,2}$'
     then return '{"code":"invalid"}'; end if;
     boxes:=(a->>'p_qty')::int;
   end if;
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
  if n<boxes then
   update hoonie_parcel_private.visit6 set seq=null,until_at=null where sid=s.sid;
   return '{"code":"stock"}';
  end if;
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
 r:=hoonie_parcel_private.pay_boxes7(k,req,(a->>'p_version')::int,a->>'p_name',a->>'p_phone',
   a->>'p_postal',a->>'p_address',true,true,(a->>'p_total')::int,(a->>'p_card')::boolean,boxes);
 if s.oid is null then
  update hoonie_parcel_private.visit6 set oid=(r->>'id')::uuid,request=case when r->>'ok'='true' then req end,
    seq=null,until_at=null where sid=s.sid;
 end if;
 return r;
exception when invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value then return '{"code":"invalid"}';
end$$;

create or replace function public.retail_parcel_staff_v3(p_action text,p_id uuid default null,p_data jsonb default '{}')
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
     (select id,created_at as at,receiver as name,item,spec,status,price,freight,qty
       from hoonie_parcel_private.orders_v3 where owner_ok or status='packing'
       order by (status in ('received','packing')) desc,created_at desc limit 100) x));
 end if;
 if p_action='slip' then
  select * into o from hoonie_parcel_private.orders_v3 where id=p_id and status='packing';
  if not found then return '{"code":"not_ready"}'; end if;
  return jsonb_build_object('ok',true,'mode','parcel','status','packing','name',o.receiver,
   'phone',o.phone,'postal',o.postal,'addr',o.address,'items',jsonb_build_array(
   jsonb_build_object('name',o.item,'unit',o.spec,'packUnit','박스','qty',o.qty)));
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
  update hoonie_parcel_private.goods_v3 set stock=stock+o.qty,revision=revision+1,updated_at=now() where sku=o.sku;
 else return '{"code":"state"}'; end if;
 return '{"ok":true}';
exception when unique_violation then return '{"code":"duplicate"}';
 when check_violation or not_null_violation or invalid_text_representation then return '{"code":"invalid"}';
end $$;

create or replace function public.retail_parcel_track_v4(p_id uuid,p_phone text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
begin
 if exists(select from hoonie_parcel_private.orders_v3 where id=p_id and phone=regexp_replace(p_phone,'[ -]','','g')
  and pay_state='reserved' and created_at<=now()-interval '15 minutes') then
  perform hoonie_parcel_private.expire_cards();
 end if;
 return coalesce((select jsonb_build_object('ok',true,'item',item,'spec',spec,'qty',qty,'waybills',hoonie_parcel_private.labels7(id),'status',status,
 'payment',pay_state,'carrier',carrier,'waybill',waybill,'sent_at',sent_at,'delivered_at',delivered_at)
 from hoonie_parcel_private.orders_v3 where id=p_id and phone=regexp_replace(p_phone,'[ -]','','g')),
 '{"code":"missing"}'::jsonb);
end $$;

create or replace function public.retail_parcel_staff_v4(p_action text,p_id uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; o hoonie_parcel_private.orders_v3%rowtype; uid uuid:=auth.uid();
 labels jsonb; prev jsonb;
 co text:=p_data->>'carrier'; num text:=regexp_replace(p_data->>'waybill','[ -]','','g');
begin
 if uid is null or coalesce(public.app_role(),'') not in ('admin','staff') then return '{"code":"denied"}'; end if;
 if p_action='list' then
  perform hoonie_parcel_private.expire_cards();
  r:=public.retail_parcel_staff_v3('list');
  return r||jsonb_build_object('pending',case when public.app_role()='admin' then
   coalesce((select jsonb_agg(jsonb_build_object('id',id,'item',item,'spec',spec,'qty',qty,'payment',pay_state,
    'total',price+freight,'attempts',attempts) order by created_at)
    from hoonie_parcel_private.orders_v3 where pay_state in ('confirming','refunding')),'[]'::jsonb)
   else '[]'::jsonb end,'orders',coalesce((
   select jsonb_agg(t.entry||jsonb_build_object('payment',x.pay_state,'carrier',x.carrier,'waybill',x.waybill,'waybills',hoonie_parcel_private.labels7(x.id),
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
  labels:=coalesce(p_data->'waybills',jsonb_build_array(num));
  if co is null or co not in ('logen','cj','post','hanjin','lotte') or jsonb_typeof(labels)<>'array'
   then return '{"code":"waybill"}'; end if;
  if jsonb_array_length(labels)<>o.qty or exists(
    select from jsonb_array_elements(labels) t(val)
     where jsonb_typeof(val)<>'string' or (val#>>'{}') !~ (case co when 'logen' then '^[0-9]{11}$'
       when 'post' then '^[0-9]{13}$' else '^[0-9]{9,14}$' end))
   then return '{"code":"waybill"}'; end if;
  prev:=coalesce(p_data->'previous_waybills',jsonb_build_array(p_data->>'previous'));
  if p_action='correct' and (prev is distinct from hoonie_parcel_private.labels7(p_id)
    or o.carrier is distinct from (p_data->>'previous_carrier')) then return '{"code":"stale"}'; end if;
  -- 등록·정정은 모든 박스를 함께 반영한다. 송장 중복 시 예외 블록에서 전체를 원복한다.
  delete from hoonie_parcel_private.box_labels7 where oid=p_id;
  insert into hoonie_parcel_private.box_labels7(oid,box_no,carrier,waybill)
    select p_id,ord::int,co,val from jsonb_array_elements_text(labels) with ordinality t(val,ord);
  update hoonie_parcel_private.orders_v3 set carrier=co,waybill=labels->>0,status='sent',sent_at=coalesce(sent_at,now()),
    handled_by=uid,handled_at=now() where id=p_id;
 elsif p_action='delivered' and o.status='sent' and o.delivered_at is null and
  hoonie_parcel_private.labels7(p_id)=coalesce(p_data->'previous_waybills',jsonb_build_array(p_data->>'previous')) and o.carrier=p_data->>'previous_carrier' then
  update hoonie_parcel_private.orders_v3 set delivered_at=now(),handled_by=uid,handled_at=now() where id=p_id;
 else return '{"code":"state"}'; end if;
 return '{"ok":true}';
exception when unique_violation then return '{"code":"used"}';
end $$;

create or replace function public.retail_parcel_owner_v6(op text,x jsonb default '{}') returns jsonb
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
     (select id,item,spec,price,freight,qty,pay_state,created_at,
      hoonie_parcel_private.zone6(postal,address)='ok' as ready from hoonie_parcel_private.orders_v3
      where status='packing' and pay_state in ('paid','bank') and waybill is null order by created_at limit 100) z),'[]'),
   'claims',coalesce((select jsonb_agg(to_jsonb(z)) from
    (select oid as id,kind,reason,'확인 대기'::text stage from hoonie_parcel_private.claim6 order by at desc limit 100) z),'[]'),
   'report',coalesce((select jsonb_agg(to_jsonb(z)) from
    (select source,count(*) visits,count(oid) orders,count(*) filter(where paid) paid,coalesce(sum(qty) filter(where paid),0) boxes,
     count(*) filter(where status='canceled') canceled,coalesce(sum(price) filter(where paid),0) sales,
     coalesce(sum(freight) filter(where paid),0) shipping from
     (select s.source,s.oid,p.price,p.freight,p.qty,p.status,p.status in ('packing','sent') and p.pay_state in ('bank','paid') paid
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

     r:=public.retail_parcel_staff_v4('sent',k,jsonb_strip_nulls(jsonb_build_object('carrier','logen','waybill',v->>'waybill','waybills',v->'waybills')));
     if r->>'ok' is distinct from 'true' then raise exception 'hold';end if;
    else
     -- 출고 엑셀은 송장별 한 줄. 금액 합산 시 주문 합계와 같도록 박스당 금액을 적는다.
     items:=items||(select jsonb_agg(jsonb_build_array(k,o.receiver,o.phone,o.postal,o.address,
       o.item,o.spec,1,o.price/o.qty,o.freight/o.qty,b,o.qty) order by b) from generate_series(1,o.qty) b);
    end if;
  end loop;
  return jsonb_build_object('ok',true,'rows',items,'count',jsonb_array_length(x));
 end if;
 return '{"code":"invalid"}';
exception when raise_exception or invalid_text_representation or unique_violation then return '{"code":"hold"}';
end$$;

-- 기존 권한을 유지한다. 새 내부 전용 함수와 송장 테이블은 외부 역할로 직접 호출할 수 없다.
do $verify$
begin
 if has_function_privilege('anon','hoonie_parcel_private.pay_boxes7(uuid,uuid,int,text,text,text,text,boolean,boolean,int,boolean,int)','execute')
   or has_function_privilege('authenticated','hoonie_parcel_private.labels7(uuid)','execute')
   or has_table_privilege('anon','hoonie_parcel_private.box_labels7','select')
   or has_function_privilege('anon','public.retail_parcel_staff_v4(text,uuid,jsonb)','execute')
   or has_function_privilege('authenticated','public.parcel_payment_server_v4(text,uuid,text,int,uuid)','execute')
   or not has_function_privilege('anon','public.retail_parcel_checkout_v6(text,jsonb)','execute')
 then raise exception 'Review parcel role grants'; end if;
end $verify$;
notify pgrst,'reload schema';
