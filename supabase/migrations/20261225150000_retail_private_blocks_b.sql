-- B. A의 건수와 화면 교체를 확인한 뒤에만 별도 적용한다.
begin;
set local lock_timeout = '5s';
lock table public.app_state in share row exclusive mode;
lock table retail_private.customer_phone_blocks in share row exclusive mode;

-- 트리거 제거도 같은 트랜잭션 안에서만 유효하다. 실패하면 A가 그대로 남는다.
drop trigger zz_retail_block_guard on public.app_state;
drop trigger remove_legacy_block on retail_private.customer_phone_blocks;
drop function retail_private.remove_legacy_block();

do $verify$
declare doc jsonb; source_count bigint; copied_count bigint; matched_count bigint;
begin
  if not exists (select from public.sec_settings where id=1 and enabled) then
    raise exception '주문 보안 설정 확인 필요';
  end if;
  select value into strict doc from public.app_state where key='retail_catalog' for update;
  select count(*) into source_count from retail_private.catalog_blocks(doc);
  select count(*) into copied_count from retail_private.customer_phone_blocks where from_catalog;
  select count(*) into matched_count from retail_private.catalog_blocks(doc) s
    join retail_private.customer_phone_blocks b on b.h=s.h and b.from_catalog
    and b.label is not distinct from s.label and b.added_ms is not distinct from s.added_ms;
  if source_count <> copied_count or matched_count <> source_count or
     (select count(*) from retail_private.customer_phone_blocks where fixed) <> 1 then
    raise exception '기본 또는 기존 차단 이관 불일치. B 중단';
  end if;
  update public.app_state set
    value=jsonb_set(doc #- '{items,_blocked_phones}', '{updatedAt}',
       to_jsonb(greatest((doc->>'updatedAt')::bigint+1,(extract(epoch from clock_timestamp())*1000)::bigint))),
    updated_at=clock_timestamp()
    where key='retail_catalog';
  if not found or exists (select from public.app_state
    where key='retail_catalog' and value #> '{items,_blocked_phones}' is not null) then
    raise exception '상품 문서 정리 실패. B 중단';
  end if;
end $verify$;

-- 전화번호 보안 표와 비공개 표만 사용한다. 상품 문서를 읽지 않는다.
create or replace function public.sec_phone_blocked(p_digits text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare reason_text text;
begin
  select coalesce(reason,'차단된 번호') into reason_text from public.sec_blocked_phones where phone=p_digits;
  if found then return reason_text; end if;
  if exists (select from retail_private.customer_phone_blocks where h=public.sec_phone_hash(p_digits))
    then return '주문 차단'; end if;
  return null;
end $$;
revoke all on function public.sec_phone_blocked(text), public.sec_phone_hash(text)
  from public, anon, authenticated;

-- INSERT와 UPDATE 모두 검사한다. 정상적인 상품·재고 쓰기에는 관여하지 않는다.
create or replace function retail_private.guard_catalog_blocks() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.key='retail_catalog' and new.value #> '{items,_blocked_phones}' is not null then
    perform retail_private.accept_legacy_block(new.value,'{"items":{}}');
    new.value := new.value #- '{items,_blocked_phones}';
  end if;
  return new;
end $$;
revoke all on function retail_private.guard_catalog_blocks() from public, anon, authenticated;
create trigger zz_retail_block_guard before insert or update on public.app_state
for each row execute function retail_private.guard_catalog_blocks();
alter table public.app_state add constraint retail_catalog_no_block_list
  check (key <> 'retail_catalog' or value #> '{items,_blocked_phones}' is null);

notify pgrst,'reload schema';
commit;
