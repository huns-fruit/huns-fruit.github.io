-- 두 기기에서 같은 주문을 고쳐도 서로의 내용을 지우지 않게 한다.
-- 1) retail_order_change: 화면이 주문 전체가 아니라 '바꾼 것'만 보낸다. 주문을 잠그고 최신 내용에 그 부분만 합친다.
--    다른 기기가 먼저 상태를 바꿨으면 덮어쓰지 않고 지금 상태를 돌려준다. (권한은 기존 RLS·직원 제한을 그대로 따른다)
-- 2) sec_orders_merge: 새로고침하지 않은 예전 화면이 주문 전체를 보내도, 방금 누른 항목만 반영한다.
begin;
set local lock_timeout='5s';

create function public.retail_order_change(p_no text, p_act text, p_from text default null, p_next text default null, p_info jsonb default '{}'::jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  o public.retail_orders%rowtype; d jsonb; v_code text := 'ok'; v_now text; v_cur text; v_write boolean := true;
begin
  if coalesce(p_act,'') not in ('status','paid','print') or p_no is null
     or (p_act='status' and (p_from is null or coalesce(p_next,'') not in ('received','accepted','delivering','ready','done','canceled')))
     or (p_act='paid' and coalesce(p_next,'') not in ('true','false')) then
    raise exception 'bad request' using errcode='22023';
  end if;
  p_info := coalesce(p_info,'{}'::jsonb);
  select * into o from public.retail_orders where id=p_no for update;
  if not found then
    -- 직원에게 취소된 주문은 읽기만 된다
    select * into o from public.retail_orders where id=p_no;
    if not found then return jsonb_build_object('ok',false,'code','missing'); end if;
    v_code := 'changed'; v_write := false;
  end if;
  d := coalesce(o.data,'{}'::jsonb);
  v_now := to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_cur := case when o.status='preparing' then case when d->>'mode'='pickup' then 'ready' else 'delivering' end else coalesce(o.status,'received') end;

  if v_write and p_act='status' then
    if v_cur = p_next then
      v_write := false;                                   -- 이미 그 상태 (다시 보낸 요청이거나 다른 기기가 먼저 누름)
    elsif v_cur <> p_from then
      v_code := 'changed'; v_write := false;
    else
      d := (d - array['cancelReason','cancelAt','prevStatus'])
        || jsonb_build_object('status',p_next,'statusAt',floor(extract(epoch from clock_timestamp())*1000)::bigint);
      if p_next='canceled' then
        d := d || jsonb_build_object('prevStatus',v_cur,'cancelReason',left(coalesce(p_info->>'cancelReason','기타'),200),'cancelAt',d->'statusAt');
      end if;
    end if;
  elsif v_write and p_act='paid' then
    if (d->'paid' is not distinct from 'true'::jsonb) = (p_next='true') then
      v_write := false;
    elsif p_next='true' then
      d := d || jsonb_build_object('paid',true,'paidAt',v_now,'paidBy',case when p_info->>'paidBy'='auto' then 'auto' else 'manual' end);
    else
      d := d || '{"paid":false,"paidAt":null,"paidBy":null}'::jsonb;
    end if;
  elsif v_write then
    d := d || jsonb_build_object('printReq',floor(extract(epoch from clock_timestamp())*1000)::bigint);
  end if;

  if v_write then
    perform set_config('huns.order_change','1',true);
    update public.retail_orders set data=d, status=case when p_act='status' then p_next else status end, updated_at=clock_timestamp()
      where id=p_no returning * into o;
    perform set_config('huns.order_change','',true);
    if not found then raise exception 'order not writable' using errcode='42501'; end if;
    d := o.data;
  end if;
  return jsonb_build_object('ok',v_code='ok','code',v_code,'status',o.status,
    'data',(select coalesce(jsonb_object_agg(k,d->k),'{}'::jsonb)
      from unnest(array['statusAt','cancelReason','cancelAt','prevStatus','paid','paidAt','paidBy','printReq','refund']) k where d ? k));
end $$;
revoke all on function public.retail_order_change(text,text,text,text,jsonb) from public, anon;
grant execute on function public.retail_order_change(text,text,text,text,jsonb) to authenticated;

-- 예전 화면은 누른 시각과 보낸 시각(updated_at)을 같은 기기 시계로 적는다. 둘이 2분 안이고 저장된 값과 다르면 '방금 누른 것'이다.
create function retail_private.order_merge() returns trigger
language plpgsql set search_path='' as $$
declare
  o jsonb := coalesce(old.data,'{}'::jsonb); n jsonb := coalesce(new.data,'{}'::jsonb);
  v_sent numeric := extract(epoch from new.updated_at)*1000;
  c_status constant text[] := array['status','statusAt','cancelReason','cancelAt','prevStatus']; c_paid constant text[] := array['paid','paidAt','paidBy'];
  f_status boolean; f_paid boolean; f_print boolean; v_paid_ms numeric;
begin
  if coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role','') <> 'authenticated'
     or current_setting('huns.order_change',true)='1' or new.data is not distinct from old.data then return new; end if;
  f_status := n->'statusAt' is distinct from o->'statusAt' and jsonb_typeof(n->'statusAt')='number'
    and abs((n->>'statusAt')::numeric - v_sent) < 120000;
  f_print := n->'printReq' is distinct from o->'printReq' and jsonb_typeof(n->'printReq')='number'
    and abs((n->>'printReq')::numeric - v_sent) < 120000;
  if n->>'paidAt' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$' then
    v_paid_ms := extract(epoch from (n->>'paidAt')::timestamptz)*1000;
  end if;
  f_paid := (n->'paid'='true'::jsonb and n->'paidAt' is distinct from o->'paidAt' and abs(v_paid_ms - v_sent) < 120000)
    or (coalesce(n->'paid','false'::jsonb)='false'::jsonb and not coalesce(f_status,false) and not coalesce(f_print,false));
  if f_status is true then o := o - c_status;
  else n := n - c_status; new.status := old.status; end if;
  if f_paid is true then o := o - c_paid;
  else n := n - c_paid; end if;
  if f_print is not true then n := n - 'printReq'; end if;
  if o ? 'refund' then n := n - 'refund'; end if;
  new.data := o || n;
  new.updated_at := clock_timestamp();
  return new;
end $$;
revoke all on function retail_private.order_merge() from public;
-- 이름순으로 직원 제한(sec_orders_staff_guard)·끝난 주문 비번 삭제(zz_…)보다 먼저 돈다
create trigger sec_orders_merge before update on public.retail_orders
  for each row execute function retail_private.order_merge();
commit;
