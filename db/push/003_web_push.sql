-- ═══════════════════════════════════════════════════════════════════════
-- 003_web_push.sql — 소매몰 웹푸시(특가 알림)
--
-- 손님: 광고 수신에 동의하고 '🔔 특가 알림 받기'를 누르면 이 기기의 구독 정보가 저장된다.
-- 사장님: '📣 푸시 알림' 탭에서 테스트·전체·예약 발송, 통계, 발송 내역.
-- 실제 발송은 Edge Function(supabase/functions/push-send)이 한다. VAPID 비밀키는 그 함수의 비밀값에만 둔다.
--
-- 지키는 것
--   - 구독 정보(주소·키)는 손님·직원 누구도 읽을 수 없다. 사장님 화면도 개수·기기 종류 통계만 본다.
--   - 광고 알림: 제목 앞 '(광고)' 자동, 밤 9시~아침 8시(한국 시간) 발송·예약 거부
--   - 동의·해지 기록(push_consent_log)은 구독이 지워져도 남는다
--   - 같은 발송이 두 번 나가지 않게: 발송 1건을 한 번만 '발송 중'으로 바꿀 수 있고, (발송, 기기) 쌍은 한 번만 기록
--   - 기존 주문·보안 표는 건드리지 않는다
-- 앞으로 문자·카카오톡을 붙일 수 있게 발송(push_sends)에 channel 열을 둔다 (지금은 'webpush' 만).
-- 필요: 002 의 pg_cron · pg_net (예약 발송·정리), supabase_vault (예약 발송용 비밀값)
-- 되돌리기: 003_rollback.sql
-- ═══════════════════════════════════════════════════════════════════════
begin;

-- ── 1. 표 ───────────────────────────────────────────────────────────────

-- 설정 (한 줄). vapid_public_key 는 공개값(손님 화면이 구독할 때 씀). 비밀키는 여기 두지 않는다.
create table if not exists public.push_config (
  id               int primary key default 1 check (id = 1),
  vapid_public_key text,
  function_url     text,            -- 예약 발송 때 pg_cron 이 부를 Edge Function 주소
  night_from       int not null default 21 check (night_from between 0 and 23),   -- 한국 시간
  night_to         int not null default 8  check (night_to between 0 and 23),
  consent_version  text not null default '2026-12-01',
  updated_at       timestamptz not null default now()
);
insert into public.push_config(id) values (1) on conflict (id) do nothing;

create table if not exists public.push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  endpoint        text not null unique,
  p256dh          text not null,
  auth            text not null,
  platform        text not null default 'other' check (platform in ('ios', 'android', 'desktop', 'other')),
  ua              text,
  ip              text,
  consent_ad      boolean not null default true,
  consent_at      timestamptz not null default now(),
  consent_version text,
  is_admin_test   boolean not null default false,     -- 사장님 테스트 기기 (통계에서 뺌)
  admin_email     text,
  active          boolean not null default true,
  fail_count      int not null default 0,
  created_at      timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  last_success_at timestamptz,
  unsubscribed_at timestamptz,
  inactive_reason text
);
create index if not exists push_subs_active_idx on public.push_subscriptions (active, is_admin_test);

-- 광고 수신 동의·해지 기록 — 구독을 지워도 남긴다 (endpoint 원문 대신 해시)
create table if not exists public.push_consent_log (
  id            bigserial primary key,
  at            timestamptz not null default clock_timestamp(),
  action        text not null check (action in ('opt_in', 'opt_out', 'expired')),
  endpoint_hash text not null,
  platform      text,
  consent_version text,
  ip            text,
  ua            text
);
create index if not exists push_consent_at_idx on public.push_consent_log (at desc);

create table if not exists public.push_sends (
  id           bigserial primary key,
  channel      text not null default 'webpush' check (channel in ('webpush')),   -- 나중에 sms·kakao 추가
  kind         text not null default 'ad' check (kind in ('ad', 'info')),
  target       text not null default 'all' check (target in ('all', 'test')),
  title        text not null check (length(title) between 1 and 80),
  body         text not null check (length(body) between 1 and 300),
  url          text not null default '/',
  status       text not null default 'queued' check (status in ('queued', 'scheduled', 'sending', 'done', 'canceled', 'failed')),
  scheduled_at timestamptz,
  created_by   text,
  created_at   timestamptz not null default now(),
  started_at   timestamptz,
  finished_at  timestamptz,
  total        int not null default 0,
  success      int not null default 0,
  fail         int not null default 0,
  clicks       int not null default 0,
  error        text
);
create index if not exists push_sends_due_idx on public.push_sends (status, scheduled_at);

create table if not exists public.push_deliveries (
  send_id         bigint not null references public.push_sends(id) on delete cascade,
  subscription_id uuid   not null references public.push_subscriptions(id) on delete cascade,
  status          text not null check (status in ('ok', 'fail', 'gone')),
  http_status     int,
  error           text,
  at              timestamptz not null default now(),
  clicked_at      timestamptz,
  primary key (send_id, subscription_id)          -- 같은 기기에 같은 발송은 한 번만
);

-- ── 2. 권한: 손님·직원은 어떤 표도 직접 못 본다. 사장님은 발송·설정 표만 읽는다(구독 원문은 함수로 통계만). ──
alter table public.push_config        enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.push_consent_log   enable row level security;
alter table public.push_sends         enable row level security;
alter table public.push_deliveries    enable row level security;
revoke all on public.push_config, public.push_subscriptions, public.push_consent_log,
              public.push_sends, public.push_deliveries from public, anon, authenticated;
revoke all on sequence public.push_sends_id_seq, public.push_consent_log_id_seq from public, anon, authenticated;
grant select on public.push_sends, public.push_config to authenticated;
drop policy if exists push_admin_read on public.push_sends;
drop policy if exists push_admin_read on public.push_config;
create policy push_admin_read on public.push_sends  for select to authenticated using (public.app_role() = 'admin');
create policy push_admin_read on public.push_config for select to authenticated using (public.app_role() = 'admin');

-- ── 3. 도우미 ───────────────────────────────────────────────────────────

-- 지금이 광고 금지 시간(한국 시간 밤 9시~아침 8시)인가
create or replace function public.push_is_night(p_at timestamptz) returns boolean
language sql stable set search_path = public as $$
  select case when c.night_from > c.night_to
              then extract(hour from p_at at time zone 'Asia/Seoul') >= c.night_from
                or extract(hour from p_at at time zone 'Asia/Seoul') <  c.night_to
              else extract(hour from p_at at time zone 'Asia/Seoul') >= c.night_from
               and extract(hour from p_at at time zone 'Asia/Seoul') <  c.night_to end
  from push_config c where c.id = 1
$$;

-- 알림 클릭 시 열 주소: 이 사이트 안의 경로만 (다른 사이트로 보내는 피싱 방지)
create or replace function public.push_clean_url(p text) returns text
language sql immutable as $$
  select case when coalesce(p, '') = '' then '/'
              when p ~ '^/[A-Za-z0-9._~!$&''()*+,;=:@%/?#-]*$' and p !~ '^//' then p
              else '/' end
$$;

create or replace function public.push_require_admin() returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if public.app_role() is distinct from 'admin' then
    raise exception '사장님 계정만 할 수 있어요' using errcode = '42501';
  end if;
  return lower(auth.jwt()->>'email');
end $$;

-- ── 4. 손님용 함수 (로그인 없이) ────────────────────────────────────────

create or replace function public.push_public_key() returns text
language sql stable security definer set search_path = public as $$
  select vapid_public_key from push_config where id = 1
$$;

-- 구독 저장(광고 수신 동의 포함). p = {endpoint, keys:{p256dh, auth}, platform, consent:true}
create or replace function public.push_subscribe(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_ep text := p->>'endpoint';
  v_k1 text := p->'keys'->>'p256dh';
  v_k2 text := p->'keys'->>'auth';
  v_pf text := coalesce(nullif(p->>'platform', ''), 'other');
  v_ip text := sec_client_ip();
  v_ua text := sec_user_agent();
  v_ver text;
  v_cnt int;
begin
  if coalesce((p->>'consent')::boolean, false) is not true then
    return jsonb_build_object('ok', false, 'code', 'no_consent');
  end if;
  -- 알려진 푸시 서비스 주소만 (구글·애플·모질라·마이크로소프트·삼성은 구글 FCM 사용)
  if v_ep is null or length(v_ep) > 800
     or v_ep !~ '^https://(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/' then
    return jsonb_build_object('ok', false, 'code', 'bad_endpoint');
  end if;
  if v_k1 !~ '^[A-Za-z0-9_-]{80,100}={0,2}$' or v_k2 !~ '^[A-Za-z0-9_-]{16,30}={0,2}$' then
    return jsonb_build_object('ok', false, 'code', 'bad_keys');
  end if;
  if v_pf not in ('ios', 'android', 'desktop', 'other') then v_pf := 'other'; end if;
  -- 같은 IP 에서 1시간에 30번 넘게 신청하면 거절 (명단 부풀리기 방지)
  if v_ip is not null then
    select count(*) into v_cnt from push_consent_log
     where ip = v_ip and action = 'opt_in' and at > now() - interval '1 hour';
    if v_cnt >= 30 then return jsonb_build_object('ok', false, 'code', 'too_many'); end if;
  end if;
  select consent_version into v_ver from push_config where id = 1;
  insert into push_subscriptions(endpoint, p256dh, auth, platform, ua, ip, consent_ad, consent_at, consent_version)
  values (v_ep, v_k1, v_k2, v_pf, v_ua, v_ip, true, now(), v_ver)
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth, platform = excluded.platform, ua = excluded.ua, ip = excluded.ip,
        consent_ad = true, consent_at = case when push_subscriptions.active then push_subscriptions.consent_at else now() end,
        consent_version = excluded.consent_version, active = true, fail_count = 0,
        unsubscribed_at = null, inactive_reason = null, last_seen_at = now();
  insert into push_consent_log(action, endpoint_hash, platform, consent_version, ip, ua)
  values ('opt_in', encode(digest(v_ep, 'sha256'), 'hex'), v_pf, v_ver, v_ip, v_ua);
  return jsonb_build_object('ok', true, 'at', now());
end $$;

-- 해지: 이 기기 구독을 끈다(기록은 남김)
create or replace function public.push_unsubscribe(p_endpoint text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_pf text;
begin
  update push_subscriptions set active = false, consent_ad = false, unsubscribed_at = now(), inactive_reason = 'opt_out'
   where endpoint = p_endpoint and active returning platform into v_pf;
  if found then
    insert into push_consent_log(action, endpoint_hash, platform, ip, ua)
    values ('opt_out', encode(digest(p_endpoint, 'sha256'), 'hex'), v_pf, sec_client_ip(), sec_user_agent());
  end if;
  return jsonb_build_object('ok', true, 'at', now());
end $$;

-- 알림을 눌렀을 때 (서비스 워커가 부름) — 발송·기기 쌍마다 한 번만 센다
create or replace function public.push_click(p_send bigint, p_endpoint text) returns void
language plpgsql security definer set search_path = public as $$
declare v_sub uuid;
begin
  select id into v_sub from push_subscriptions where endpoint = p_endpoint;
  if v_sub is null then return; end if;
  update push_deliveries set clicked_at = now()
   where send_id = p_send and subscription_id = v_sub and clicked_at is null;
  if found then update push_sends set clicks = clicks + 1 where id = p_send; end if;
  update push_subscriptions set last_seen_at = now() where id = v_sub;
end $$;

-- ── 5. 사장님용 함수 ────────────────────────────────────────────────────

create or replace function public.push_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform push_require_admin();
  return (select jsonb_build_object(
    'total',   count(*) filter (where active and not is_admin_test),
    'ios',     count(*) filter (where active and not is_admin_test and platform = 'ios'),
    'android', count(*) filter (where active and not is_admin_test and platform = 'android'),
    'desktop', count(*) filter (where active and not is_admin_test and platform = 'desktop'),
    'other',   count(*) filter (where active and not is_admin_test and platform = 'other'),
    'test',    count(*) filter (where active and is_admin_test),
    'opt_out_30d', (select count(*) from push_consent_log where action = 'opt_out' and at > now() - interval '30 days'),
    'reconfirm_due', count(*) filter (where active and not is_admin_test and consent_at < now() - interval '23 months'),
    'night_now', push_is_night(now()))
  from push_subscriptions);
end $$;

-- 이 기기를 사장님 테스트 기기로 등록 (사장님 화면에서 구독한 뒤 부름)
create or replace function public.push_register_test_device(p_endpoint text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text := push_require_admin();
begin
  update push_subscriptions set is_admin_test = true, admin_email = who, active = true where endpoint = p_endpoint;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_subscribed'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- 발송 만들기: 즉시(queued) 또는 예약(scheduled). 광고는 '(광고)' 붙이고 야간이면 거절.
-- 같은 제목·내용·주소를 30분 안에 또 보내려 하면 'duplicate' (p_force=true 면 통과)
create or replace function public.push_create_send(p_title text, p_body text, p_url text, p_kind text, p_target text,
                                                   p_scheduled_at timestamptz default null, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare who text := push_require_admin(); v_title text; v_id bigint; v_when timestamptz;
begin
  p_kind := coalesce(p_kind, 'ad'); p_target := coalesce(p_target, 'all');
  if p_kind not in ('ad', 'info') or p_target not in ('all', 'test') then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'msg', '종류·대상 값이 잘못됐어요');
  end if;
  v_title := btrim(coalesce(p_title, ''));
  if p_kind = 'ad' then
    v_title := '(광고) ' || regexp_replace(v_title, '^\(광고\)\s*', '');
  end if;
  if length(v_title) < 1 or length(v_title) > 80 or length(btrim(coalesce(p_body, ''))) not between 1 and 300 then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'msg', '제목(80자)·내용(300자)을 확인해 주세요');
  end if;
  v_when := coalesce(p_scheduled_at, now());
  if p_scheduled_at is not null and p_scheduled_at < now() - interval '1 minute' then
    return jsonb_build_object('ok', false, 'code', 'past', 'msg', '예약 시간이 이미 지났어요');
  end if;
  if p_kind = 'ad' and p_target = 'all' and push_is_night(v_when) then
    return jsonb_build_object('ok', false, 'code', 'night',
      'msg', '밤 9시~아침 8시에는 광고 알림을 보낼 수 없어요 (정보통신망법). 아침 8시 이후로 예약해 주세요.');
  end if;
  if not p_force and p_target = 'all' and exists (
      select 1 from push_sends where target = 'all' and status <> 'canceled' and title = v_title and body = btrim(p_body)
         and url = push_clean_url(p_url) and created_at > now() - interval '30 minutes') then
    return jsonb_build_object('ok', false, 'code', 'duplicate', 'msg', '30분 안에 같은 알림을 이미 보냈거나 예약했어요');
  end if;
  insert into push_sends(kind, target, title, body, url, status, scheduled_at, created_by)
  values (p_kind, p_target, v_title, btrim(p_body), push_clean_url(p_url),
          case when p_scheduled_at is null then 'queued' else 'scheduled' end, p_scheduled_at, who)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'title', v_title);
end $$;

create or replace function public.push_cancel_send(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform push_require_admin();
  update push_sends set status = 'canceled', finished_at = now() where id = p_id and status in ('queued', 'scheduled');
  return jsonb_build_object('ok', found);
end $$;

-- 사장님 화면이 '지금 보내기'를 누른 발송을 Edge Function 이 가져간다 (사장님 로그인으로 부름).
-- 한 발송은 한 번만 '발송 중'으로 바뀐다 → 두 번 눌러도 두 번 안 나감
create or replace function public.push_begin_send(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r push_sends;
begin
  perform push_require_admin();
  update push_sends set status = 'sending', started_at = now()
   where id = p_id and status = 'queued' returning * into r;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_queued'); end if;
  return jsonb_build_object('ok', true, 'send', to_jsonb(r));
end $$;

-- ── 6. 발송 함수(Edge Function, service_role) 전용 ────────────────────────
-- service_role 만 실행할 수 있다 (손님·사장님 화면에서 못 부름)

-- 예약 시간이 된 발송을 가져간다 (예약 시간이 야간이 되도록 바뀌었으면 보내지 않고 실패 처리)
create or replace function public.push_claim_due() returns setof public.push_sends
language plpgsql security definer set search_path = public as $$
begin
  update push_sends set status = 'failed', finished_at = now(), error = '야간 광고 제한 시간'
   where status = 'scheduled' and scheduled_at <= now() and kind = 'ad' and target = 'all' and push_is_night(now());
  return query
    update push_sends set status = 'sending', started_at = now()
     where id in (select id from push_sends where status = 'scheduled' and scheduled_at <= now()
                   order by scheduled_at for update skip locked limit 5)
    returning *;
end $$;

-- 보낼 기기 목록 (아직 이 발송을 받지 않은 기기만 — 함수가 중간에 멈췄다 다시 돌아도 중복 없음)
create or replace function public.push_targets(p_send bigint) returns table(id uuid, endpoint text, p256dh text, auth text)
language sql stable security definer set search_path = public as $$
  select s.id, s.endpoint, s.p256dh, s.auth
  from push_subscriptions s, push_sends d
  where d.id = p_send and s.active
    and (case when d.target = 'test' then s.is_admin_test else not s.is_admin_test and (d.kind <> 'ad' or s.consent_ad) end)
    and not exists (select 1 from push_deliveries x where x.send_id = d.id and x.subscription_id = s.id)
$$;

-- 결과 기록: [{id, status:'ok'|'fail'|'gone', http_status, error}]
create or replace function public.push_record(p_send bigint, p_results jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb;
begin
  for r in select * from jsonb_array_elements(p_results) loop
    insert into push_deliveries(send_id, subscription_id, status, http_status, error)
    values (p_send, (r->>'id')::uuid, r->>'status', nullif(r->>'http_status', '')::int, left(r->>'error', 300))
    on conflict (send_id, subscription_id) do nothing;
    if r->>'status' = 'ok' then
      update push_subscriptions set fail_count = 0, last_success_at = now() where id = (r->>'id')::uuid;
    elsif r->>'status' = 'gone' then          -- 404·410: 손님이 알림을 끄거나 앱을 지움 → 구독 끄기
      update push_subscriptions set active = false, inactive_reason = 'expired', unsubscribed_at = now()
       where id = (r->>'id')::uuid and active;
      insert into push_consent_log(action, endpoint_hash, platform)
      select 'expired', encode(digest(endpoint, 'sha256'), 'hex'), platform from push_subscriptions where id = (r->>'id')::uuid;
    else                                      -- 그 밖의 실패 5번 연속이면 끄기
      update push_subscriptions set fail_count = fail_count + 1,
             active = case when fail_count + 1 >= 5 then false else active end,
             inactive_reason = case when fail_count + 1 >= 5 then 'failing' else inactive_reason end
       where id = (r->>'id')::uuid;
    end if;
  end loop;
end $$;

create or replace function public.push_finish(p_send bigint, p_error text default null) returns void
language sql security definer set search_path = public as $$
  update push_sends d set
    status = case when p_error is null then 'done' else 'failed' end, finished_at = now(), error = left(p_error, 300),
    total = (select count(*) from push_deliveries x where x.send_id = d.id),
    success = (select count(*) from push_deliveries x where x.send_id = d.id and x.status = 'ok'),
    fail = (select count(*) from push_deliveries x where x.send_id = d.id and x.status <> 'ok')
  where d.id = p_send
$$;

-- ── 7. 예약 발송 깨우기 · 정리 (pg_cron) ─────────────────────────────────
-- 1분마다: 예약 시간이 된 발송이 있을 때만 Edge Function 을 부른다.
-- 함수 주소는 push_config.function_url, 비밀 헤더 값은 Vault 의 'push_cron_secret'.
create or replace function public.push_cron_tick() returns void
language plpgsql security definer set search_path = public as $$
declare v_url text; v_secret text;
begin
  if not exists (select 1 from push_sends where status = 'scheduled' and scheduled_at <= now()) then return; end if;
  select function_url into v_url from push_config where id = 1;
  begin
    execute 'select decrypted_secret from vault.decrypted_secrets where name = ''push_cron_secret''' into v_secret;
  exception when others then v_secret := null;
  end;
  if v_url is null or v_secret is null or to_regproc('net.http_post') is null then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    using v_url, '{"mode":"cron"}'::jsonb, jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret);
end $$;

-- 매일: 꺼진 지 30일 지난 구독 원문 삭제, 90일 지난 기기별 발송 결과 삭제(발송 합계는 남음), 3년 지난 동의·해지 기록 삭제
create or replace function public.push_cleanup() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from push_subscriptions where not active and coalesce(unsubscribed_at, last_seen_at) < now() - interval '30 days';
  get diagnostics n = row_count;
  delete from push_deliveries where at < now() - interval '90 days';
  delete from push_consent_log where at < now() - interval '3 years';   -- 개인정보처리방침: 동의·해지 기록 3년 보관
  return n;
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('push_cron_tick', 'push_cleanup');
    perform cron.schedule('push_cron_tick', '* * * * *', 'select public.push_cron_tick()');
    perform cron.schedule('push_cleanup', '29 4 * * *', 'select public.push_cleanup()');
  else
    raise notice 'pg_cron 이 없어 예약 발송·정리 예약을 건너뜀 (002_enable_extensions.sql 먼저)';
  end if;
end $$;

-- ── 8. 함수 실행 권한 ────────────────────────────────────────────────────
revoke execute on function
  public.push_is_night(timestamptz), public.push_clean_url(text), public.push_require_admin(),
  public.push_public_key(), public.push_subscribe(jsonb), public.push_unsubscribe(text), public.push_click(bigint, text),
  public.push_stats(), public.push_register_test_device(text),
  public.push_create_send(text, text, text, text, text, timestamptz, boolean), public.push_cancel_send(bigint),
  public.push_begin_send(bigint), public.push_claim_due(), public.push_targets(bigint), public.push_record(bigint, jsonb),
  public.push_finish(bigint, text), public.push_cron_tick(), public.push_cleanup()
from public, anon, authenticated;

grant execute on function public.push_public_key(), public.push_subscribe(jsonb), public.push_unsubscribe(text),
                          public.push_click(bigint, text) to anon, authenticated;
grant execute on function public.push_stats(), public.push_register_test_device(text),
                          public.push_create_send(text, text, text, text, text, timestamptz, boolean),
                          public.push_cancel_send(bigint), public.push_begin_send(bigint) to authenticated;
grant execute on function public.push_claim_due(), public.push_targets(bigint), public.push_record(bigint, jsonb),
                          public.push_finish(bigint, text) to service_role;
grant select on public.push_sends, public.push_config to service_role;

commit;
