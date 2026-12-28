-- 관리자 계정 주소 정리 + 손님이 보낸 카드 결제 표시 제거 (2026-12-25)
-- 운영 적용 전 확인: 사장님 네이버 계정으로 관리자 화면 로그인이 되는지. 확인이 안 되면 아래에서 스스로 멈춘다.
begin;

-- 1) 남이 살 수 있는 인터넷 주소의 이메일에는 어떤 권한도 주지 않는다.
do $$
begin
  if not exists (select 1 from auth.users where lower(email)='hhh3350@naver.com'
      and email_confirmed_at is not null and last_sign_in_at is not null) then
    raise exception '사장님 네이버 관리자 계정의 로그인 기록이 없어 멈춥니다. 바뀐 것은 없습니다.';
  end if;
end $$;

create or replace function public.app_role() returns text
language sql stable set search_path to 'public' as $$
  select case
    when split_part(lower(btrim(coalesce(auth.jwt()->>'email',''))),'@',2) = 'huns-fruit.kr' then null
    when coalesce(auth.jwt()->'app_metadata'->>'role','') in ('admin','staff') then auth.jwt()->'app_metadata'->>'role'
    when lower(coalesce(auth.jwt()->>'email','')) = 'hhh3350@naver.com' then 'admin'
    when lower(coalesce(auth.jwt()->>'email','')) = 'daon1531@naver.com' then 'staff'
    else null end
$$;

-- 2) 카드 승인 정보는 결제 서버(service_role)만 남길 수 있다.
--    place_order 본문은 고치지 않는다 — 사업자 주문이 본문 지문(guest_checkout_hash)에 묶여 있다.
create or replace function retail_private.untrusted_payment() returns trigger
language plpgsql set search_path to '' as $$
begin
  if coalesce(auth.jwt()->>'role','') not in ('anon','authenticated')
     or coalesce(public.app_role(),'') in ('admin','staff') then return new; end if;
  new.data := (coalesce(new.data,'{}'::jsonb) - 'pg' - 'refund' - 'paidAt' - 'paidBy') || jsonb_build_object('paid',false);
  if coalesce(new.data->>'pay','') not in ('무통장입금','계좌이체') then
    new.data := new.data || jsonb_build_object('pay','무통장입금');
  end if;
  return new;
end $$;
revoke all on function retail_private.untrusted_payment() from public, anon, authenticated;
create or replace trigger aa_untrusted_payment before insert on public.retail_orders
  for each row execute function retail_private.untrusted_payment();
commit;
