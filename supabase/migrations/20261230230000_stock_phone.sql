-- 휴대폰 재고 적기: 사장님 화면과 집 컴퓨터 판매관리 프로그램 사이의 쪽지함.
-- 상품 이름·개수·가격만 오간다. 주문, 손님 정보, 상품 가격표, 판매 수량은 읽지도 바꾸지도 않는다.
-- 되돌리기: drop function public.stock_phone(text,jsonb); drop table retail_private.stock_inbox, retail_private.stock_board;
begin;
set local lock_timeout = '5s';

create table retail_private.stock_board (
  only_one boolean primary key default true check (only_one),
  doc jsonb not null default '{}'::jsonb,
  seen_at timestamptz not null default now()
);
create table retail_private.stock_inbox (
  id uuid primary key,
  at timestamptz not null default now(),
  body jsonb not null,
  done_at timestamptz,
  error text
);
create index stock_inbox_wait on retail_private.stock_inbox(at) where done_at is null;
alter table retail_private.stock_board enable row level security;
alter table retail_private.stock_inbox enable row level security;
revoke all on retail_private.stock_board, retail_private.stock_inbox from public, anon, authenticated;

create function public.stock_phone(p_action text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb; b jsonb := p->'body'; k text := p->'body'->>'kind';
begin
  if public.app_role() is distinct from 'admin' then raise exception '사장님 계정만 쓸 수 있어요'; end if;

  if p_action = 'view' then
    select jsonb_build_object('doc', s.doc, 'seen', s.seen_at) into r from retail_private.stock_board s;
    return coalesce(r, jsonb_build_object('doc', null, 'seen', null)) || jsonb_build_object('now', now(), 'inbox', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'body', x.body, 'done', x.done_at is not null, 'error', x.error) order by x.at desc)
      from (select * from retail_private.stock_inbox order by at desc limit 15) x), '[]'::jsonb));

  elsif p_action = 'add' then
    if jsonb_typeof(b) is distinct from 'object' or length(b::text) > 4000 or coalesce(k,'') not in ('count','in','waste','new')
      or coalesce(b->>'qty','') !~ '^[0-9]{1,6}$' then raise exception '적은 내용을 확인해 주세요'; end if;
    if (select count(*) from retail_private.stock_inbox where done_at is null) >= 300 then raise exception '아직 반영되지 않은 기록이 너무 많아요'; end if;
    insert into retail_private.stock_inbox(id, body) values ((p->>'id')::uuid, b) on conflict (id) do nothing;   -- 다시 보내도 한 번만
    return jsonb_build_object('ok', true);

  elsif p_action = 'sync' then
    update retail_private.stock_inbox i set done_at = now(), error = left(d->>'error', 200)
      from jsonb_array_elements(coalesce(p->'done','[]'::jsonb)) d where i.id = (d->>'id')::uuid and i.done_at is null;
    if jsonb_typeof(p->'doc') = 'object' then
      if length((p->'doc')::text) > 200000 then raise exception '재고표가 너무 커요'; end if;
      insert into retail_private.stock_board(doc) values (p->'doc') on conflict (only_one) do update set doc = excluded.doc, seen_at = now();
    else update retail_private.stock_board set seen_at = now(); end if;
    delete from retail_private.stock_inbox where done_at < now() - interval '14 days';
    return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'body', x.body) order by x.at)
      from (select * from retail_private.stock_inbox where done_at is null order by at limit 100) x), '[]'::jsonb);
  end if;
  raise exception '없는 동작';
end $$;
revoke all on function public.stock_phone(text,jsonb) from public, anon, authenticated;
grant execute on function public.stock_phone(text,jsonb) to authenticated;
commit;
