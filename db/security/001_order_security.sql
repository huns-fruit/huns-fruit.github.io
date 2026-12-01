-- ═══════════════════════════════════════════════════════════════════════
-- 001_order_security.sql — 소매몰 주문 보안 1단계
--
-- 하는 일
--   1) place_order(): 손님 주문을 서버에서 받는 함수
--      번호·IP 차단, 주문 횟수 제한, 동시 요청 잠금, 재시도 중복 방지,
--      입금·상태·시각은 서버가 정함, 금액·재고 이상은 '의심' 표시
--   2) order_security_log: 주문 시도(접수·실패·차단)와 사장님 조작 기록
--   3) 보안 설정·차단 명단 표, 사장님 전용 관리 함수
--   4) retail_orders 트리거: 예전 방식(직접 INSERT) 주문 보정, 직원 권한 제한, 조작 기록
--   5) 30일 지난 보안 기록 자동 삭제 (pg_cron 이 있으면 예약)
--
-- 하지 않는 일 (3단계에서 따로)
--   - anon 의 retail_orders INSERT 권한 회수, decrement_catalog_stock 공개 실행 회수
--     → 예전 화면을 캐시로 들고 있는 손님이 주문할 수 없게 되므로, 새 화면 배포 며칠 뒤에 한다.
--
-- 기존 주문 데이터는 지우거나 고치지 않는다. 되돌리기는 001_rollback.sql.
-- 한 트랜잭션으로 실행되므로 중간에 실패하면 아무것도 바뀌지 않는다.
-- ═══════════════════════════════════════════════════════════════════════
begin;

-- ── 1. 표 ───────────────────────────────────────────────────────────────

-- 사장님·직원 계정 (admin.js 의 ADMIN_EMAILS / STAFF_EMAILS 와 같게). 바꾸려면 SQL 편집기에서만.
create table if not exists public.sec_staff (
  email text primary key check (email = lower(email)),
  role  text not null check (role in ('admin', 'staff'))
);
insert into public.sec_staff(email, role) values
  ('admin@huns-fruit.kr', 'admin'),
  ('hhh3350@naver.com', 'admin'),
  ('daon1531@naver.com', 'staff'),
  ('daon1531@huns-fruit.kr', 'staff')
on conflict (email) do nothing;

-- 보안 설정 (한 줄)
create table if not exists public.sec_settings (
  id                 int primary key default 1 check (id = 1),
  enabled            boolean not null default true,              -- 보안 기능 전체 켜기·끄기
  phone_gap_sec      int  not null default 30  check (phone_gap_sec between 0 and 3600),
  phone_max          int  not null default 3   check (phone_max between 1 and 100),
  phone_window_min   int  not null default 10  check (phone_window_min between 1 and 1440),
  ip_max             int  not null default 5   check (ip_max between 1 and 1000),
  ip_window_min      int  not null default 10  check (ip_window_min between 1 and 1440),
  ip_mode            text not null default 'log'  check (ip_mode in ('off', 'log', 'block')),   -- 처음엔 기록만
  dup_window_min     int  not null default 10  check (dup_window_min between 0 and 1440),
  price_mode         text not null default 'flag' check (price_mode in ('off', 'flag')),        -- 1단계는 표시만
  log_retention_days int  not null default 30  check (log_retention_days between 7 and 365),
  notify_topic       text,                                         -- 서버가 보낼 ntfy 주제 (비어 있으면 손님 화면이 보냄)
  updated_at         timestamptz not null default now(),
  updated_by         text
);
insert into public.sec_settings(id) values (1) on conflict (id) do nothing;

create table if not exists public.sec_blocked_phones (
  phone      text primary key check (phone ~ '^[0-9]{9,11}$'),
  reason     text,
  label      text,
  created_at timestamptz not null default now(),
  created_by text
);
create table if not exists public.sec_blocked_ips (
  ip         text primary key check (ip ~ '^[0-9a-fA-F:.]{3,64}$'),
  reason     text,
  created_at timestamptz not null default now(),
  created_by text
);

-- 주문 시도 · 사장님 조작 기록
create table if not exists public.order_security_log (
  id        bigserial primary key,
  at        timestamptz not null default clock_timestamp(),
  kind      text not null check (kind in ('order', 'admin', 'setting')),
  result    text not null check (result in ('ok', 'retry', 'fail', 'blocked', 'done')),
  suspect   boolean not null default false,
  flags     text[]  not null default '{}',
  reason    text,
  order_no  text,
  name      text,
  phone     text,
  ip        text,
  ua        text,
  amount    bigint,
  sig       text,          -- 주문 내용 지문 (같은 주문 중복 확인용)
  actor     text,          -- 사장님 조작: 계정 이메일
  action    text,          -- 사장님 조작: 취소·수정·삭제 등
  detail    jsonb
);
create index if not exists osl_at_idx     on public.order_security_log (at desc);
create index if not exists osl_phone_idx  on public.order_security_log (phone, at desc) where kind = 'order';
create index if not exists osl_ip_idx     on public.order_security_log (ip, at desc) where kind = 'order';
create index if not exists osl_order_idx  on public.order_security_log (order_no);

-- ── 2. 권한: 손님(anon)은 새 표를 전혀 못 본다. 사장님만 읽는다. 쓰기는 함수로만. ──
alter table public.sec_staff          enable row level security;
alter table public.sec_settings       enable row level security;
alter table public.sec_blocked_phones enable row level security;
alter table public.sec_blocked_ips    enable row level security;
alter table public.order_security_log enable row level security;
revoke all on public.sec_staff, public.sec_settings, public.sec_blocked_phones,
              public.sec_blocked_ips, public.order_security_log from public, anon, authenticated;
revoke all on sequence public.order_security_log_id_seq from public, anon, authenticated;
grant select on public.sec_settings, public.sec_blocked_phones,
                public.sec_blocked_ips, public.order_security_log to authenticated;

-- ── 3. 도우미 함수 ──────────────────────────────────────────────────────

create or replace function public.sec_role() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select s.role from sec_staff s where s.email = lower(coalesce(auth.jwt()->>'email', ''))),
    case auth.jwt()->'app_metadata'->>'role' when 'admin' then 'admin' when 'staff' then 'staff' end
  )
$$;
create or replace function public.sec_is_admin() returns boolean
language sql stable as $$ select coalesce(public.sec_role() = 'admin', false) $$;

drop policy if exists sec_admin_read on public.sec_settings;
drop policy if exists sec_admin_read on public.sec_blocked_phones;
drop policy if exists sec_admin_read on public.sec_blocked_ips;
drop policy if exists sec_admin_read on public.order_security_log;
create policy sec_admin_read on public.sec_settings       for select to authenticated using (public.sec_is_admin());
create policy sec_admin_read on public.sec_blocked_phones for select to authenticated using (public.sec_is_admin());
create policy sec_admin_read on public.sec_blocked_ips    for select to authenticated using (public.sec_is_admin());
create policy sec_admin_read on public.order_security_log for select to authenticated using (public.sec_is_admin());

create or replace function public.sec_digits(v text) returns text
language sql immutable as $$
  select case when d like '82%' and length(d) >= 11 then '0' || substr(d, 3) else d end
  from (select regexp_replace(coalesce(v, ''), '[^0-9]', '', 'g') as d) x
$$;

-- 접속 IP: 손님이 보낸 값은 쓰지 않는다. Supabase 앞단(Cloudflare)이 넣는 cf-connecting-ip 를 먼저 쓰고,
-- 없을 때만 x-forwarded-for 의 첫 값. ⚠️ 시험 프로젝트에서 위조 헤더를 보내 실제로 덮이는지 확인한 뒤 운영 반영.
create or replace function public.sec_client_ip() returns text
language plpgsql stable as $$
declare h jsonb; v text;
begin
  begin
    h := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then h := null;
  end;
  if h is null then return null; end if;
  v := coalesce(nullif(trim(h->>'cf-connecting-ip'), ''), nullif(trim(split_part(h->>'x-forwarded-for', ',', 1)), ''));
  if v is null or v !~ '^[0-9a-fA-F:.]{3,64}$' then return null; end if;
  return v;
end $$;

create or replace function public.sec_user_agent() returns text
language plpgsql stable as $$
begin
  return left(nullif(current_setting('request.headers', true), '')::jsonb->>'user-agent', 300);
exception when others then return null;
end $$;

-- 손님 화면 차단 명단(공개 문서의 해시)과 같은 방식으로 번호를 가린다
create or replace function public.sec_phone_hash(p_digits text) returns text
language sql immutable set search_path = public, extensions as $$
  select encode(digest('huns-retail-block-v1:' || p_digits, 'sha256'), 'hex')
$$;

create or replace function public.sec_phone_blocked(p_digits text) returns text
language plpgsql stable security definer set search_path = public, extensions as $$
declare r text; h text;
begin
  select coalesce(reason, '차단된 번호') into r from sec_blocked_phones where phone = p_digits;
  if found then return r; end if;
  h := sec_phone_hash(p_digits);
  -- core.js BLOCKED_PHONES (코드에 적힌 기본 명단)
  if h = 'e0d361bebb6edb5d14a90b2904eda5812b2e50dd52c3d9cbec5f504b506b6d09' then return '기본 차단 명단'; end if;
  -- 사장님 화면에서 막은 번호 (app_state retail_catalog items._blocked_phones.list[].h)
  if exists (
    select 1 from app_state a,
      jsonb_array_elements(coalesce(a.value->'items'->'_blocked_phones'->'list', '[]'::jsonb)) e
    where a.key = 'retail_catalog' and e->>'h' = h
  ) then return '사장님 화면 차단 명단'; end if;
  return null;
end $$;

create or replace function public.sec_log(
  p_result text, p_reason text, p_no text, p_name text, p_phone text, p_ip text, p_ua text,
  p_amount bigint, p_sig text default null, p_flags text[] default '{}', p_detail jsonb default null
) returns void language sql security definer set search_path = public as $$
  insert into order_security_log(kind, result, suspect, flags, reason, order_no, name, phone, ip, ua, amount, sig, detail)
  values ('order', p_result, coalesce(array_length(p_flags, 1), 0) > 0, coalesce(p_flags, '{}'), p_reason,
          left(p_no, 40), left(p_name, 40), left(p_phone, 20), p_ip, p_ua, p_amount, p_sig, p_detail)
$$;

-- ── 4. 손님 주문 함수 ───────────────────────────────────────────────────
-- 돌려주는 값: {ok, code, no, msg, flags}
--   ok=true  code: 'ok'(새 접수) | 'retry'(이미 접수된 같은 주문 — 재시도)
--   ok=false code: 'blocked_phone' | 'blocked_ip' | 'too_fast' | 'too_many' | 'duplicate' | 'invalid' | 'conflict' | 'error'
-- 차단·실패도 예외로 끝내지 않고 값을 돌려준다 → 기록이 같은 트랜잭션에서 지워지지 않는다.
create or replace function public.place_order(p_order jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s        sec_settings;
  v_ip     text := sec_client_ip();
  v_ua     text := sec_user_agent();
  v_no     text;
  v_phone  text;
  v_name   text;
  v_total  bigint;
  v_sub    bigint;
  v_items  jsonb;
  v_sig    text;
  v_flags  text[] := '{}';
  v_reason text;
  v_cnt    int;
  v_last   timestamptz;
  v_exist  jsonb;
  v_data   jsonb;
  v_now    timestamptz := clock_timestamp();
  v_ms     bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_sum    bigint := 0;
  v_cat    jsonb;
  v_patch  jsonb := '{}'::jsonb;
  it       jsonb;
  v_q      int;
  v_p      bigint;
  v_cp     numeric;
  v_st     numeric;
  v_notified boolean := false;
  c_msg_block constant text := '죄송해요, 이 번호로는 온라인 주문을 받을 수 없어요. 가게(033-765-1531)로 문의해 주세요.';
begin
  select * into s from sec_settings where id = 1;

  -- 4-1. 형식 확인 (이상한 요청도 기록은 남긴다)
  if jsonb_typeof(p_order) is distinct from 'object' then
    perform sec_log('fail', '주문 형식 오류', null, null, null, v_ip, v_ua, null);
    return jsonb_build_object('ok', false, 'code', 'invalid', 'msg', '주문 내용을 읽을 수 없어요. 다시 시도해 주세요.');
  end if;
  v_no    := left(p_order->>'no', 40);
  v_phone := sec_digits(p_order->>'phone');
  v_name  := left(btrim(coalesce(p_order->>'name', '')), 40);
  v_items := p_order->'items';
  begin
    v_total := round((p_order->>'total')::numeric);
    v_sub   := round(coalesce(p_order->>'sub', p_order->>'total')::numeric);
  exception when others then v_total := null;
  end;

  v_reason := case
    when v_no is null or v_no !~ '^HN[0-9]{8}-[0-9]{6}$' then '주문번호 형식 오류'
    when length(v_phone) not between 9 and 11 then '전화번호 형식 오류'
    when v_name = '' then '이름 없음'
    when jsonb_typeof(v_items) is distinct from 'array' then '상품 목록 오류'
    when jsonb_array_length(v_items) not between 1 and 80 then '상품 목록 오류'
    when v_total is null or v_total < 0 or v_total > 10000000 then '금액 오류'
    when coalesce(p_order->>'mode', '') not in ('delivery', 'pickup') then '주문 방식 오류'
  end;
  if v_reason is null then
    for it in select * from jsonb_array_elements(v_items) loop
      begin
        v_q := (it->>'qty')::int;
        v_p := round((it->>'price')::numeric);
      exception when others then v_q := null;
      end;
      if v_q is null or v_q < 1 or v_q > 999 or v_p is null or v_p < 0 or coalesce(it->>'pid', '') = '' then
        v_reason := '상품 수량·가격 오류'; exit;
      end if;
      v_sum := v_sum + v_q * v_p;
    end loop;
  end if;
  if v_reason is not null then
    perform sec_log('fail', v_reason, v_no, v_name, v_phone, v_ip, v_ua, v_total);
    return jsonb_build_object('ok', false, 'code', 'invalid', 'msg', '주문 내용을 확인해 주세요. (' || v_reason || ')');
  end if;

  -- 주문 내용 지문: 방식 + 상품·옵션·수량(정렬) + 금액
  select md5((p_order->>'mode') || '|' || v_total || '|' ||
             coalesce(string_agg((e->>'pid') || ':' || coalesce(e->>'oi', '') || ':' || (e->>'qty'), ',' order by e->>'pid', e->>'oi'), ''))
    into v_sig from jsonb_array_elements(v_items) e;

  -- 4-2. 동시 요청 잠금: 같은 번호·같은 IP 의 주문은 한 줄로 세워 처리한다 (트랜잭션 끝에 풀림).
  --      항상 번호 → IP 순서로 잡아 서로 기다리다 멈추는 일이 없게 한다.
  perform pg_advisory_xact_lock(hashtextextended('order-phone:' || v_phone, 0));
  if v_ip is not null then
    perform pg_advisory_xact_lock(hashtextextended('order-ip:' || v_ip, 0));
  end if;

  -- 4-3. 재시도: 같은 주문번호가 이미 들어가 있으면 새로 세지 않고 '이미 접수됨'
  select data into v_exist from retail_orders where id = v_no;
  if found then
    if sec_digits(v_exist->>'phone') = v_phone then
      perform sec_log('retry', '재시도 (이미 접수된 주문)', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      -- 첫 요청의 응답만 끊긴 경우: 서버 알림을 쓰지 않는 설정이면 손님 화면이 알림을 보내야 사장님이 놓치지 않는다
      return jsonb_build_object('ok', true, 'code', 'retry', 'no', v_no,
        'notified', s.notify_topic is not null and s.notify_topic ~ '^[A-Za-z0-9_-]{8,64}$'
                    and to_regproc('net.http_post') is not null);
    end if;
    perform sec_log('fail', '주문번호 충돌', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
    return jsonb_build_object('ok', false, 'code', 'conflict', 'msg', '주문번호가 겹쳤어요. 다시 눌러 주세요.');
  end if;

  -- 4-4. 차단·횟수 제한 (보안 기능이 꺼져 있으면 건너뛰고 기록만)
  if s.enabled then
    v_reason := sec_phone_blocked(v_phone);
    if v_reason is not null then
      perform sec_log('blocked', '차단 번호: ' || v_reason, v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'blocked_phone', 'msg', c_msg_block);
    end if;
    if v_ip is not null then
      select coalesce(reason, '차단된 IP') into v_reason from sec_blocked_ips where ip = v_ip;
      if found then
        perform sec_log('blocked', '차단 IP: ' || v_reason, v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
        return jsonb_build_object('ok', false, 'code', 'blocked_ip', 'msg', c_msg_block);
      end if;
    end if;

    select max(at) into v_last from order_security_log
     where kind = 'order' and result = 'ok' and phone = v_phone and at > v_now - make_interval(secs => s.phone_gap_sec);
    if v_last is not null then
      perform sec_log('blocked', s.phone_gap_sec || '초 이내 연속 주문', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'too_fast',
        'msg', '방금 이 번호로 주문이 접수됐어요. ' || s.phone_gap_sec || '초 뒤에 다시 주문해 주세요.');
    end if;

    if s.dup_window_min > 0 and exists (
      select 1 from order_security_log
       where kind = 'order' and result = 'ok' and phone = v_phone and sig = v_sig
         and at > v_now - make_interval(mins => s.dup_window_min)) then
      perform sec_log('blocked', '같은 주문 중복', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'duplicate',
        'msg', '같은 내용의 주문이 이미 접수됐어요. 주문 내역을 확인해 주세요. 더 주문하시려면 가게로 전화 주세요.');
    end if;

    select count(*) into v_cnt from order_security_log
     where kind = 'order' and result = 'ok' and phone = v_phone and at > v_now - make_interval(mins => s.phone_window_min);
    if v_cnt >= s.phone_max then
      perform sec_log('blocked', s.phone_window_min || '분 ' || s.phone_max || '회 초과', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'too_many',
        'msg', '짧은 시간에 주문이 많아 잠시 막혔어요. 잠시 뒤 다시 주문하시거나 가게(033-765-1531)로 전화 주세요.');
    end if;

    if v_ip is not null and s.ip_mode <> 'off' then
      select count(*) into v_cnt from order_security_log
       where kind = 'order' and result = 'ok' and ip = v_ip and at > v_now - make_interval(mins => s.ip_window_min);
      if v_cnt >= s.ip_max then
        if s.ip_mode = 'block' then
          perform sec_log('blocked', '같은 IP ' || s.ip_window_min || '분 ' || s.ip_max || '회 초과', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
          return jsonb_build_object('ok', false, 'code', 'too_many',
            'msg', '짧은 시간에 주문이 많아 잠시 막혔어요. 잠시 뒤 다시 주문하시거나 가게(033-765-1531)로 전화 주세요.');
        end if;
        v_flags := array_append(v_flags, 'ip_many');
      end if;
    end if;
  end if;

  -- 4-5. 금액·가격·재고 점검 (1단계: 막지 않고 '의심' 표시만)
  select value into v_cat from app_state where key = 'retail_catalog';
  if s.price_mode <> 'off' then
    if v_sum <> v_sub then v_flags := array_append(v_flags, 'sum_mismatch'); end if;           -- 상품 합계 ≠ 소계
    if v_total > v_sub then v_flags := array_append(v_flags, 'total_over_sub'); end if;
    for it in select * from jsonb_array_elements(v_items) loop
      -- 사장님이 정한 가격(옵션 없는 상품)보다 절반 넘게 싼 줄
      if coalesce(it->>'oi', '') in ('', 'null', '0') and jsonb_typeof(v_cat->'items'->(it->>'pid')->'price') = 'number' then
        v_cp := (v_cat->'items'->(it->>'pid')->>'price')::numeric;
        if (it->>'price')::numeric < v_cp * 0.5 then
          v_flags := array_append(v_flags, 'price_low:' || (it->>'pid')); end if;
      end if;
    end loop;
  end if;

  -- 재고: 상품별 주문 수량을 합쳐 남은 수량에서 뺀다.
  --   DB(사장님 화면)에 수량이 있으면 그 값만 쓴다. 없을 때만 손님 화면이 알던 수량(stockHint)을 쓴다
  --   (catalog.js 코드에만 수량이 적힌 상품 — 2단계에서 DB 로 옮기면 없어진다). 어느 쪽이든 줄이기만 한다.
  for it in select jsonb_build_object('pid', e->>'pid', 'qty', sum((e->>'qty')::int)) from jsonb_array_elements(v_items) e group by e->>'pid' loop
    v_st := null;
    if jsonb_typeof(v_cat->'items'->(it->>'pid')->'stock') = 'number' then
      v_st := (v_cat->'items'->(it->>'pid')->>'stock')::numeric;
    elsif jsonb_typeof(p_order->'stockHint'->(it->>'pid')) = 'number' then
      v_st := least(greatest((p_order->'stockHint'->>(it->>'pid'))::numeric, 0), 9999);
    end if;
    if v_st is not null then
      if s.price_mode <> 'off' and (it->>'qty')::int > v_st then
        v_flags := array_append(v_flags, 'stock_short:' || (it->>'pid')); end if;
      v_patch := v_patch || jsonb_build_object(it->>'pid', greatest(0, v_st - (it->>'qty')::int));
    end if;
  end loop;

  -- 4-6. 주문 저장 — 입금·상태·시각은 서버가 정한다. 실패해도 위의 기록은 남도록 이 부분만 따로 되돌린다.
  v_data := (p_order - 'stockHint' - 'paid' - 'paidAt' - 'paidBy' - 'printReq' - 'cancelReason' - 'cancelAt' - 'prevStatus' - 'keepLocal')
            || jsonb_build_object('no', v_no, 'phone', p_order->>'phone', 'name', v_name, 'total', v_total,
                                  'status', 'received', 'statusAt', v_ms, 'at', v_ms, 'paid', false,
                                  'serverAt', v_now);
  if array_length(v_flags, 1) > 0 then v_data := v_data || jsonb_build_object('secFlags', to_jsonb(v_flags)); end if;
  perform set_config('huns.place_order', '1', true);   -- 아래 트리거가 '예전 화면 주문'으로 착각하지 않게
  begin
    insert into retail_orders(id, data, status, created_at, updated_at)
    values (v_no, v_data, 'received', v_now, v_now);
    -- 재고: 서버에 수량이 있는 상품만 서버 값에서 줄인다 (손님이 보낸 숫자는 쓰지 않는다)
    if v_patch <> '{}'::jsonb then
      update app_state a
         set value = jsonb_set(
               jsonb_set(a.value, '{items}',
                 coalesce(a.value->'items', '{}'::jsonb) || (
                   select coalesce(jsonb_object_agg(k, coalesce(a.value->'items'->k, '{}'::jsonb) || jsonb_build_object('stock', v)), '{}'::jsonb)
                   from jsonb_each(v_patch) as p(k, v))),
               '{updatedAt}', to_jsonb(greatest(v_ms, coalesce((a.value->>'updatedAt')::bigint, 0) + 1))),
             updated_at = v_now
       where a.key = 'retail_catalog';
    end if;
  exception
    when unique_violation then
      perform sec_log('fail', '주문번호 충돌(동시)', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'conflict', 'msg', '주문번호가 겹쳤어요. 다시 눌러 주세요.');
    when others then
      perform sec_log('fail', '저장 실패: ' || left(sqlerrm, 200), v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig, v_flags);
      return jsonb_build_object('ok', false, 'code', 'error', 'msg', '주문을 저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.');
  end;

  -- 4-7. 사장님 폰 알림 (pg_net 과 알림 주제가 있을 때만. 실패해도 주문은 그대로)
  if s.notify_topic is not null and s.notify_topic ~ '^[A-Za-z0-9_-]{8,64}$'
     and to_regproc('net.http_post') is not null then
    begin
      -- ntfy 는 JSON 으로 보낼 때 주제 주소가 아니라 https://ntfy.sh/ 로 보내고 topic 을 본문에 넣는다
      execute 'select net.http_post(url := $1, body := $2, headers := $3)'
        using 'https://ntfy.sh/',
              jsonb_build_object('topic', s.notify_topic, 'title', '훈이네 단구점 새 주문', 'priority', 4,
                                 'tags', jsonb_build_array('bell', 'strawberry'),
                                 'message', '새 주문이 접수됐어요. 사장님 페이지에서 확인해 주세요.'),
              jsonb_build_object('Content-Type', 'application/json');
      v_notified := true;
    exception when others then v_notified := false;
    end;
  end if;

  perform sec_log('ok', case when array_length(v_flags, 1) > 0 then '접수 (확인 필요)' else '접수' end,
                  v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig, v_flags);
  return jsonb_build_object('ok', true, 'code', 'ok', 'no', v_no, 'notified', v_notified, 'flags', to_jsonb(v_flags));
end $$;

-- ── 5. retail_orders 트리거 ─────────────────────────────────────────────

-- 5-1. 예전 화면(직접 INSERT)으로 들어온 손님 주문 보정 — 3단계에서 INSERT 권한을 회수할 때까지 쓴다.
--      입금 표시·상태·시각을 서버 값으로 바꾸고, 차단 번호·횟수 초과는 거부한다(이 경우 기록은 남지 않는다).
create or replace function public.sec_orders_legacy_insert() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare s sec_settings; v_phone text; v_ip text := sec_client_ip(); v_cnt int; v_ms bigint;
begin
  -- 손님(anon) 요청이 테이블에 직접 넣을 때만. place_order 안에서 넣는 주문·사장님 쓰기는 손대지 않는다.
  -- (SECURITY DEFINER 안에서는 current_user 가 함수 소유자라서, 요청의 JWT 역할로 판단한다)
  if coalesce(auth.jwt()->>'role', '') <> 'anon' or current_setting('huns.place_order', true) = '1' then return new; end if;
  -- 예전 화면의 재전송(같은 주문번호): 손대지 않고 넘기면 기본키 중복(409)이 나고, 예전 화면은 그걸 '이미 접수됨'으로 본다.
  if exists (select 1 from retail_orders where id = new.id) then return new; end if;
  select * into s from sec_settings where id = 1;
  v_phone := sec_digits(new.data->>'phone');
  v_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  if s.enabled then
    perform pg_advisory_xact_lock(hashtextextended('order-phone:' || v_phone, 0));
    if sec_phone_blocked(v_phone) is not null then
      raise exception 'order blocked' using errcode = '42501';
    end if;
    select count(*) into v_cnt from order_security_log
     where kind = 'order' and result = 'ok' and phone = v_phone and at > clock_timestamp() - make_interval(secs => s.phone_gap_sec);
    if v_cnt > 0 then raise exception 'too fast' using errcode = '42501'; end if;
    select count(*) into v_cnt from order_security_log
     where kind = 'order' and result = 'ok' and phone = v_phone and at > clock_timestamp() - make_interval(mins => s.phone_window_min);
    if v_cnt >= s.phone_max then raise exception 'too many' using errcode = '42501'; end if;
  end if;
  new.data := (coalesce(new.data, '{}'::jsonb) - 'paid' - 'paidAt' - 'paidBy' - 'printReq')
              || jsonb_build_object('status', 'received', 'paid', false, 'statusAt', v_ms, 'serverAt', clock_timestamp(),
                                    'secFlags', jsonb_build_array('legacy'));
  new.status := 'received';
  new.created_at := clock_timestamp();
  new.updated_at := clock_timestamp();
  insert into order_security_log(kind, result, suspect, flags, reason, order_no, name, phone, ip, ua, amount)
  values ('order', 'ok', false, array['legacy'], '접수 (예전 화면)', left(new.id, 40), left(new.data->>'name', 40),
          v_phone, v_ip, sec_user_agent(), round((new.data->>'total')::numeric));
  return new;
end $$;
drop trigger if exists sec_orders_legacy_insert on public.retail_orders;
create trigger sec_orders_legacy_insert before insert on public.retail_orders
  for each row execute function public.sec_orders_legacy_insert();

-- 5-2. 직원 계정 제한 (화면에서만 막던 것을 DB 에서도): 취소·되돌리기·입금 표시·주문 내용 수정·삭제 불가
create or replace function public.sec_orders_staff_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.jwt()->>'role', '') <> 'authenticated' or public.sec_role() is distinct from 'staff' then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    raise exception '직원 계정은 주문을 지울 수 없어요' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if (new.status = 'canceled' and old.status is distinct from 'canceled')
       or (old.status = 'canceled' and new.status is distinct from 'canceled') then
      raise exception '직원 계정은 주문을 취소하거나 되돌릴 수 없어요' using errcode = '42501';
    end if;
    if (new.data->'paid') is distinct from (old.data->'paid') then
      raise exception '입금 확인은 사장님 계정에서 해 주세요' using errcode = '42501';
    end if;
    if (new.data->'items') is distinct from (old.data->'items') or (new.data->'total') is distinct from (old.data->'total')
       or (new.data->'phone') is distinct from (old.data->'phone') or (new.data->'name') is distinct from (old.data->'name')
       or (new.data->'addr') is distinct from (old.data->'addr') then
      raise exception '직원 계정은 주문 내용을 고칠 수 없어요' using errcode = '42501';
    end if;
  end if;
  -- 사장님 화면은 상태를 바꿀 때 '있으면 고치고 없으면 넣기'(INSERT … ON CONFLICT DO UPDATE)로 보낸다.
  -- 이때도 INSERT 트리거가 먼저 불리므로, 이미 있는 주문이면 통과시키고 아래 UPDATE 검사에 맡긴다.
  if tg_op = 'INSERT' and not exists (select 1 from retail_orders where id = new.id) then
    raise exception '직원 계정은 주문을 새로 넣을 수 없어요' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists sec_orders_staff_guard on public.retail_orders;
create trigger sec_orders_staff_guard before insert or update or delete on public.retail_orders
  for each row execute function public.sec_orders_staff_guard();

-- 5-3. 사장님·직원 조작 기록 (주문 수정·취소·삭제·입금 확인, 조작한 계정)
create or replace function public.sec_orders_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare acts text[] := '{}'; o jsonb := coalesce(old.data, '{}'::jsonb); n jsonb := coalesce(new.data, '{}'::jsonb); r record;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'authenticated' or current_setting('huns.place_order', true) = '1' then return null; end if;
  if tg_op = 'DELETE' then
    acts := array['주문 삭제'];
    r := old;
  elsif tg_op = 'INSERT' then
    acts := array['주문 다시 넣기'];
    r := new;
  else
    r := new;
    if new.status = 'canceled' and old.status is distinct from 'canceled' then
      acts := array_append(acts, '주문 취소' || coalesce(' (' || (n->>'cancelReason') || ')', ''));
    elsif old.status = 'canceled' and new.status is distinct from 'canceled' then
      acts := array_append(acts, '취소 되돌리기');
    elsif new.status is distinct from old.status then
      acts := array_append(acts, '상태 변경 ' || coalesce(old.status, '-') || '→' || coalesce(new.status, '-'));
    end if;
    if (n->'paid') is distinct from (o->'paid') then
      acts := array_append(acts, case when n->>'paid' = 'true' then '입금 확인' else '입금 확인 취소' end);
    end if;
    if (n->'items') is distinct from (o->'items') or (n->'total') is distinct from (o->'total')
       or (n->'name') is distinct from (o->'name') or (n->'phone') is distinct from (o->'phone')
       or (n->'addr') is distinct from (o->'addr') or (n->'memo') is distinct from (o->'memo') then
      acts := array_append(acts, '주문 내용 수정');
    end if;
  end if;
  if coalesce(array_length(acts, 1), 0) = 0 then return null; end if;   -- 인쇄 요청 같은 표시만 바뀐 것은 기록하지 않는다
  insert into order_security_log(kind, result, reason, order_no, name, phone, ip, ua, amount, actor, action, detail)
  values ('admin', 'done', array_to_string(acts, ' · '), left(r.id, 40), left(r.data->>'name', 40),
          sec_digits(r.data->>'phone'), sec_client_ip(), sec_user_agent(),
          round(nullif(r.data->>'total', '')::numeric), lower(auth.jwt()->>'email'), array_to_string(acts, ' · '),
          case when tg_op = 'UPDATE' then jsonb_build_object('before', jsonb_build_object('status', old.status, 'total', o->'total', 'paid', o->'paid'),
                                                             'after',  jsonb_build_object('status', new.status, 'total', n->'total', 'paid', n->'paid'))
               when tg_op = 'DELETE' then jsonb_build_object('deleted', old.data) end);
  return null;
end $$;
drop trigger if exists sec_orders_audit on public.retail_orders;
create trigger sec_orders_audit after insert or update or delete on public.retail_orders
  for each row execute function public.sec_orders_audit();

-- ── 6. 사장님 전용 관리 함수 ────────────────────────────────────────────

create or replace function public.sec_require_admin() returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.sec_is_admin() then raise exception '사장님 계정만 할 수 있어요' using errcode = '42501'; end if;
  return lower(auth.jwt()->>'email');
end $$;

create or replace function public.sec_admin_set_settings(p jsonb) returns public.sec_settings
language plpgsql security definer set search_path = public as $$
declare who text := sec_require_admin(); r sec_settings; before sec_settings;
begin
  select * into before from sec_settings where id = 1;
  update sec_settings set
    enabled            = coalesce((p->>'enabled')::boolean, enabled),
    phone_gap_sec      = coalesce((p->>'phone_gap_sec')::int, phone_gap_sec),
    phone_max          = coalesce((p->>'phone_max')::int, phone_max),
    phone_window_min   = coalesce((p->>'phone_window_min')::int, phone_window_min),
    ip_max             = coalesce((p->>'ip_max')::int, ip_max),
    ip_window_min      = coalesce((p->>'ip_window_min')::int, ip_window_min),
    ip_mode            = coalesce(p->>'ip_mode', ip_mode),
    dup_window_min     = coalesce((p->>'dup_window_min')::int, dup_window_min),
    price_mode         = coalesce(p->>'price_mode', price_mode),
    log_retention_days = coalesce((p->>'log_retention_days')::int, log_retention_days),
    notify_topic       = case when p ? 'notify_topic' then nullif(btrim(p->>'notify_topic'), '') else notify_topic end,
    updated_at = now(), updated_by = who
  where id = 1 returning * into r;
  insert into order_security_log(kind, result, reason, actor, action, detail)
  values ('setting', 'done', '보안 설정 변경', who, '보안 설정 변경',
          jsonb_build_object('before', to_jsonb(before) - 'notify_topic', 'after', to_jsonb(r) - 'notify_topic'));
  return r;
end $$;

create or replace function public.sec_admin_block(p_type text, p_value text, p_reason text default null, p_label text default null)
returns void language plpgsql security definer set search_path = public as $$
declare who text := sec_require_admin(); v text;
begin
  if p_type = 'phone' then
    v := sec_digits(p_value);
    insert into sec_blocked_phones(phone, reason, label, created_by) values (v, left(p_reason, 200), left(p_label, 60), who)
    on conflict (phone) do update set reason = excluded.reason, label = coalesce(excluded.label, sec_blocked_phones.label),
                                      created_by = excluded.created_by, created_at = now();
  elsif p_type = 'ip' then
    v := btrim(p_value);
    insert into sec_blocked_ips(ip, reason, created_by) values (v, left(p_reason, 200), who)
    on conflict (ip) do update set reason = excluded.reason, created_by = excluded.created_by, created_at = now();
  else
    raise exception 'p_type 은 phone 또는 ip';
  end if;
  insert into order_security_log(kind, result, reason, phone, ip, actor, action)
  values ('setting', 'done', coalesce(p_reason, ''), case when p_type = 'phone' then v end, case when p_type = 'ip' then v end,
          who, case when p_type = 'phone' then '번호 차단' else 'IP 차단' end);
end $$;

create or replace function public.sec_admin_unblock(p_type text, p_value text)
returns void language plpgsql security definer set search_path = public as $$
declare who text := sec_require_admin(); v text;
begin
  if p_type = 'phone' then
    v := sec_digits(p_value);
    delete from sec_blocked_phones where phone = v;
  elsif p_type = 'ip' then
    v := btrim(p_value);
    delete from sec_blocked_ips where ip = v;
  else
    raise exception 'p_type 은 phone 또는 ip';
  end if;
  insert into order_security_log(kind, result, phone, ip, actor, action)
  values ('setting', 'done', case when p_type = 'phone' then v end, case when p_type = 'ip' then v end,
          who, case when p_type = 'phone' then '번호 차단 해제' else 'IP 차단 해제' end);
end $$;

-- ── 7. 오래된 보안 기록 정리 ─────────────────────────────────────────────
-- 주문 시도 기록: 설정한 보관 일수(기본 30일) · 사장님 조작·설정 기록: 1년.
-- 거래 기록 자체(retail_orders)는 지우지 않는다 (전자상거래법 계약·결제 기록 5년 보관).
create or replace function public.sec_purge_logs() returns int
language plpgsql security definer set search_path = public as $$
declare d int; n int;
begin
  select log_retention_days into d from sec_settings where id = 1;
  delete from order_security_log
   where (kind = 'order' and at < now() - make_interval(days => coalesce(d, 30)))
      or (kind <> 'order' and at < now() - interval '365 days');
  get diagnostics n = row_count;
  return n;
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'sec_purge_logs';
    perform cron.schedule('sec_purge_logs', '17 4 * * *', 'select public.sec_purge_logs()');
  else
    raise notice 'pg_cron 이 없어 자동 삭제 예약을 건너뜀 — Database → Extensions 에서 pg_cron 을 켠 뒤 이 블록만 다시 실행';
  end if;
end $$;

-- ── 8. 함수 실행 권한: Supabase 는 새 함수를 anon 에게 자동으로 열어 주므로 직접 정리한다 ──
revoke execute on function
  public.sec_role(), public.sec_is_admin(), public.sec_digits(text), public.sec_client_ip(), public.sec_user_agent(),
  public.sec_phone_hash(text), public.sec_phone_blocked(text),
  public.sec_log(text, text, text, text, text, text, text, bigint, text, text[], jsonb),
  public.place_order(jsonb), public.sec_orders_legacy_insert(), public.sec_orders_staff_guard(), public.sec_orders_audit(),
  public.sec_require_admin(), public.sec_admin_set_settings(jsonb), public.sec_admin_block(text, text, text, text),
  public.sec_admin_unblock(text, text), public.sec_purge_logs()
from public, anon, authenticated;

grant execute on function public.place_order(jsonb) to anon, authenticated;
grant execute on function public.sec_is_admin(), public.sec_role() to authenticated;   -- RLS 정책이 쓴다
grant execute on function public.sec_admin_set_settings(jsonb), public.sec_admin_block(text, text, text, text),
                          public.sec_admin_unblock(text, text) to authenticated;       -- 안에서 사장님인지 다시 확인

commit;
