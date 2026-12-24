-- 1) 끝난 주문(완료·취소)에는 공동현관 비밀번호를 남기지 않는다. 다른 기기가 옛 내용을 덮어써도 서버가 지운다.
-- 2) 카드 결제가 확인되지 않거나 자동 환불이 실패하면 보안 기록에 남기고 사장님 폰에 알린다 (손님 정보는 알림에 넣지 않는다).
begin;
create function retail_private.finished_order_gate() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.status in ('done','canceled') and new.data ? 'gate' then
    new.data := (new.data - 'gate') || case when coalesce(new.data->>'gate','') in ('','없음') then '{}'::jsonb else '{"gateCleared":true}'::jsonb end;
  end if;
  return new;
end $$;
revoke all on function retail_private.finished_order_gate() from public;
create trigger zz_finished_order_gate before insert or update on public.retail_orders
  for each row execute function retail_private.finished_order_gate();
update public.retail_orders set updated_at=clock_timestamp()
  where status in ('done','canceled') and coalesce(data->>'gate','') not in ('','없음');

create function public.retail_payment_alert(p_no text, p_amount bigint, p_reason text) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_topic text; v_reason text := case p_reason when 'refund_failed' then '카드 자동 환불 실패 · 토스에서 확인 필요' when 'uncertain' then '카드 승인 결과 모름 · 토스에서 확인 필요' end;
begin
  if v_reason is null or p_no is null or p_no !~ '^HN[0-9]{8}-[0-9]{6}$' then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('payment-alert:'||p_no,0));
  if exists (select 1 from public.order_security_log where order_no=p_no and reason=v_reason) then return false; end if;
  insert into public.order_security_log(kind,result,suspect,reason,order_no,amount) values('order','fail',true,v_reason,p_no,p_amount);
  select notify_topic into v_topic from public.sec_settings where id=1;
  if v_topic ~ '^[A-Za-z0-9_-]{8,64}$' and to_regproc('net.http_post') is not null then
    begin
      execute 'select net.http_post(url := $1, body := $2, headers := $3)' using 'https://ntfy.sh/',
        jsonb_build_object('topic',v_topic,'title','카드 결제 확인 필요','priority',5,'tags',jsonb_build_array('warning'),
          'message','주문번호 '||p_no||' · '||v_reason||'. 토스 상점관리자에서 이 주문번호를 찾아 주세요.'),
        jsonb_build_object('Content-Type','application/json');
    exception when others then null; end;
  end if;
  return true;
end $$;
revoke all on function public.retail_payment_alert(text,bigint,text) from public, anon, authenticated;
grant execute on function public.retail_payment_alert(text,bigint,text) to service_role;
commit;
