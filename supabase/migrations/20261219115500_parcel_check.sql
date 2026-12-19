-- Only apply while parcel checkout is locked.
do $$ begin
 if not exists(select from hoonie_parcel_private.gate_v3 where singleton and not enabled and not card_enabled)
 then raise exception 'Parcel gate must be closed'; end if;
end $$;
alter table hoonie_parcel_private.orders_v3
 add column attempts int not null default 0,
 add column due_at timestamptz,
 add column ticket uuid,
 add column valid_until timestamptz;
create index parcel_due_idx on hoonie_parcel_private.orders_v3(due_at)
 where pay_state in ('confirming','refunding');
create index parcel_reserved_idx on hoonie_parcel_private.orders_v3(created_at)
 where pay_state='reserved';

create function hoonie_parcel_private.reset_check_v5() returns trigger language plpgsql set search_path='' as $$
begin
 new.attempts:=0;
 new.ticket:=null;
 new.valid_until:=null;
 new.due_at:=case when new.pay_state in ('confirming','refunding') then now()+interval '1 minute' end;
 return new;
end $$;
revoke all on function hoonie_parcel_private.reset_check_v5() from public,anon,authenticated;
create trigger parcel_reset_check before update of pay_state on hoonie_parcel_private.orders_v3
 for each row when (old.pay_state is distinct from new.pay_state)
 execute function hoonie_parcel_private.reset_check_v5();

create function public.parcel_consume_ticket_v5(p_id uuid,p_ticket uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
begin
 update hoonie_parcel_private.orders_v3 set ticket=null,valid_until=null
 where id=p_id and ticket=p_ticket and valid_until>clock_timestamp() and pay_state in ('confirming','refunding');
 return jsonb_build_object('ok',found);
end $$;
revoke all on function public.parcel_consume_ticket_v5(uuid,uuid) from public,anon,authenticated;
grant execute on function public.parcel_consume_ticket_v5(uuid,uuid) to service_role;

create function hoonie_parcel_private.parcel_tick_v5() returns void language plpgsql security definer set search_path='' as $$
declare q record; token uuid;
begin
 perform hoonie_parcel_private.expire_cards();
 for q in select id,attempts from hoonie_parcel_private.orders_v3
  where pay_state in ('confirming','refunding') and (due_at is null or due_at<=now())
  order by due_at nulls first,id limit 20 for update skip locked
 loop
  begin
   token:=gen_random_uuid();
   update hoonie_parcel_private.orders_v3 set attempts=attempts+1,ticket=token,
    valid_until=now()+interval '50 seconds',
    due_at=now()+case q.attempts when 0 then interval '2 minutes' when 1 then interval '5 minutes' else interval '30 minutes' end
    where id=q.id;
   perform net.http_post(url:='https://hiulxicbowkffoxjtvye.supabase.co/functions/v1/parcel-payment',
    body:=jsonb_build_object('action','reconcile','id',q.id,'ticket',token),timeout_milliseconds:=45000);
  exception when others then
   raise warning 'Parcel lookup dispatch failed (%)',sqlstate;
  end;
 end loop;
end $$;
revoke all on function hoonie_parcel_private.parcel_tick_v5() from public,anon,authenticated;

create or replace function public.retail_parcel_track_v4(p_id uuid,p_phone text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
begin
 if exists(select from hoonie_parcel_private.orders_v3 where id=p_id and phone=regexp_replace(p_phone,'[ -]','','g')
  and pay_state='reserved' and created_at<=now()-interval '15 minutes') then
  perform hoonie_parcel_private.expire_cards();
 end if;
 return coalesce((select jsonb_build_object('ok',true,'item',item,'spec',spec,'status',status,
 'payment',pay_state,'carrier',carrier,'waybill',waybill,'sent_at',sent_at,'delivered_at',delivered_at)
 from hoonie_parcel_private.orders_v3 where id=p_id and phone=regexp_replace(p_phone,'[ -]','','g')),
 '{"code":"missing"}'::jsonb);
end $$;

create or replace function public.retail_parcel_staff_v4(p_action text,p_id uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; o hoonie_parcel_private.orders_v3%rowtype; uid uuid:=auth.uid();
 co text:=p_data->>'carrier'; num text:=regexp_replace(p_data->>'waybill','[ -]','','g');
begin
 if uid is null or coalesce(public.app_role(),'') not in ('admin','staff') then return '{"code":"denied"}'; end if;
 if p_action='list' then
  perform hoonie_parcel_private.expire_cards();
  r:=public.retail_parcel_staff_v3('list');
  return r||jsonb_build_object('pending',case when public.app_role()='admin' then
   coalesce((select jsonb_agg(jsonb_build_object('id',id,'item',item,'spec',spec,'payment',pay_state,
    'total',price+freight,'attempts',attempts) order by created_at)
    from hoonie_parcel_private.orders_v3 where pay_state in ('confirming','refunding')),'[]'::jsonb)
   else '[]'::jsonb end,'orders',coalesce((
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

select cron.schedule('dangu-parcel-reconcile-v5','* * * * *','select hoonie_parcel_private.parcel_tick_v5();');
