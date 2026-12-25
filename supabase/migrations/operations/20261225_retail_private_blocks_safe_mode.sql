-- A 또는 B 커밋 뒤 장애 시에만 사용한다. 공개 데이터 복구나 기존 목록 삭제는 하지 않는다.
-- 신규 관리자 기능과 카드 준비를 일시 중지하고 비공개 주문 거절만 유지한다.
begin;
set local lock_timeout = '5s';
lock table public.app_state in share row exclusive mode;
lock table retail_private.customer_phone_blocks in share row exclusive mode;
do $safety$
declare doc jsonb;
begin
  select value into strict doc from public.app_state where key='retail_catalog';
  if (select count(*) from retail_private.customer_phone_blocks where fixed) <> 1 or
    exists (select h from retail_private.catalog_blocks(doc)
            except select h from retail_private.customer_phone_blocks)
    or not exists (select from public.sec_settings where id=1 and enabled)
    or not exists (select from pg_trigger where tgrelid='public.app_state'::regclass
        and tgname='zz_retail_block_guard' and tgenabled in ('O','A'))
  then raise exception '차단 보존을 확인할 수 없어 중단'; end if;
end $safety$;
revoke all on function public.retail_customer_blocks(text,text,text,uuid,text[]),
 public.retail_card_prepare(jsonb) from public, anon, authenticated;
create or replace function public.sec_phone_blocked(p_digits text) returns text
language sql stable security definer set search_path = '' as $$
  select case when exists (select from public.sec_blocked_phones where phone=p_digits)
    or exists (select from retail_private.customer_phone_blocks where h=public.sec_phone_hash(p_digits))
    then '주문 차단'::text end
$$;
revoke all on function public.sec_phone_blocked(text), public.sec_phone_hash(text) from public, anon, authenticated;
notify pgrst,'reload schema';
commit;
