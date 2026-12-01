-- 훈이네과일야채 소매몰 · 웹 푸시 알림 (2026-12-01)
-- Supabase 대시보드 → SQL Editor 에 통째로 붙여 넣고 실행한다. 여러 번 실행해도 안전하다(if not exists).
-- 기존 테이블(retail_orders · retail_claims · app_state)은 건드리지 않는다.
--
-- 권한 원칙
--  · 새 테이블은 모두 RLS 를 켜고 정책(policy)을 하나도 만들지 않는다 → 손님(anon)·로그인 사용자 모두 직접 읽기/쓰기 불가.
--  · 손님은 아래 security definer 함수(RPC)로 '자기 구독'만 등록·해제·조회한다 (endpoint + secret 둘 다 맞아야 함).
--  · 목록 조회·발송·통계는 Edge Function(push-send)이 관리자 로그인을 확인한 뒤 service_role 로만 한다.
--  · VAPID 개인키·예약 실행 키는 push_secrets 에 두고, anon·authenticated 권한을 모두 회수한다.

create extension if not exists pgcrypto;

-- ── 구독 기기 ──
create table if not exists public.push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  endpoint        text not null unique,
  p256dh          text not null,
  auth            text not null,
  secret          uuid not null default gen_random_uuid(),   -- 기기만 아는 값 (자기 구독 관리용)
  platform        text,                                       -- android / ios / desktop
  ua              text,
  consent_ad      boolean not null default false,             -- 광고성(특가) 알림 수신 동의
  consent_at      timestamptz,                                -- 마지막 동의(재동의) 시각 — 2년 재확인 기준
  consent_version text,                                       -- 동의 안내 문구 버전
  revoked_at      timestamptz,                                -- 손님이 알림을 해제한 시각
  is_test         boolean not null default false,             -- 사장님 시험 기기
  fail_count      int not null default 0,
  last_ok_at      timestamptz,
  last_fail_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists push_subs_active_idx on public.push_subscriptions (consent_ad) where revoked_at is null;

-- ── 동의·철회 기록 (지우지 않는다) ──
create table if not exists public.push_consent_log (
  id              bigserial primary key,
  subscription_id uuid references public.push_subscriptions(id) on delete set null,
  action          text not null check (action in ('consent','withdraw','reconsent','push_only')),
  consent_version text,
  ua              text,
  at              timestamptz not null default now()
);

-- ── 발송 건 ──
create table if not exists public.push_campaigns (
  id             uuid primary key default gen_random_uuid(),
  kind           text not null default 'ad' check (kind in ('ad','restock','interest','test')),
  target         text not null default 'all' check (target in ('all','test','watchers')),
  title          text not null,
  body           text not null,
  url            text,
  image          text,
  product_id     text,
  price_snapshot int,                                   -- 작성할 때 본 가격 (예약 발송 직전 재검증용)
  status         text not null default 'draft'
                 check (status in ('draft','scheduled','sending','sent','canceled','failed','blocked')),
  status_note    text,
  scheduled_at   timestamptz,
  sent_at        timestamptz,
  dedupe_key     text unique,                           -- 같은 날 같은 문구 중복 발송 방지
  created_by     text,
  target_count   int not null default 0,
  sent_count     int not null default 0,
  fail_count     int not null default 0,
  click_count    int not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists push_campaigns_sched_idx on public.push_campaigns (scheduled_at) where status = 'scheduled';

-- ── 재입고·관심 상품 신청 ──
create table if not exists public.push_product_watch (
  id              bigserial primary key,
  subscription_id uuid not null references public.push_subscriptions(id) on delete cascade,
  product_id      text not null,
  kind            text not null check (kind in ('restock','interest')),
  created_at      timestamptz not null default now(),
  notified_at     timestamptz,
  unique (subscription_id, product_id, kind)
);

-- ── 알림 클릭 ──
create table if not exists public.push_clicks (
  id          bigserial primary key,
  campaign_id uuid references public.push_campaigns(id) on delete cascade,
  at          timestamptz not null default now()
);

-- ── 비밀값 (VAPID 키·예약 실행 키) — 발송 함수가 처음 실행될 때 스스로 채운다 ──
create table if not exists public.push_secrets (
  id            int primary key default 1 check (id = 1),
  vapid_public  text not null,
  vapid_private text not null,
  cron_key      text not null,
  created_at    timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;
alter table public.push_consent_log   enable row level security;
alter table public.push_campaigns     enable row level security;
alter table public.push_product_watch enable row level security;
alter table public.push_clicks        enable row level security;
alter table public.push_secrets       enable row level security;

revoke all on public.push_subscriptions, public.push_consent_log, public.push_campaigns,
              public.push_product_watch, public.push_clicks, public.push_secrets
  from anon, authenticated;

-- ═══════════════ 손님용 함수 (RPC) ═══════════════

-- 공개키만 돌려준다 (개인키는 절대 내보내지 않음)
create or replace function public.push_public_key()
returns text language sql security definer set search_path = public stable as $$
  select vapid_public from public.push_secrets where id = 1;
$$;

-- 구독 등록 · 동의 갱신. 같은 endpoint 면 갱신. 돌려준 secret 을 기기에 저장해 두고 관리에 쓴다.
create or replace function public.push_subscribe(
  p_endpoint text, p_p256dh text, p_auth text,
  p_platform text default null, p_ua text default null,
  p_consent_ad boolean default false, p_consent_version text default null,
  p_is_test boolean default false, p_secret uuid default null   -- p_is_test 는 무시(예전 호출 호환용)
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r public.push_subscriptions;
  was_consent boolean;
begin
  if p_endpoint is null or p_endpoint !~ '^https://' or length(p_endpoint) > 1000
     or coalesce(length(p_p256dh),0) not between 40 and 200 or coalesce(length(p_auth),0) not between 10 and 60 then
    raise exception 'bad subscription';
  end if;
  select * into r from public.push_subscriptions where endpoint = p_endpoint;
  if found then
    -- 이미 있는 구독을 바꾸려면 그 기기의 secret 이 맞아야 한다 (남의 구독 덮어쓰기 방지)
    if p_secret is null or p_secret <> r.secret then
      -- secret 을 잃어버린 같은 기기(브라우저 데이터 삭제 등)는 키가 똑같을 때만 인정
      if r.p256dh <> p_p256dh or r.auth <> p_auth then raise exception 'not owner'; end if;
    end if;
    was_consent := r.consent_ad and r.revoked_at is null;
    update public.push_subscriptions set
      p256dh = p_p256dh, auth = p_auth,
      platform = coalesce(p_platform, platform), ua = left(coalesce(p_ua, ua), 300),
      consent_ad = p_consent_ad or (consent_ad and revoked_at is null),
      consent_at = case when p_consent_ad then now() else consent_at end,
      consent_version = case when p_consent_ad then p_consent_version else consent_version end,
      revoked_at = null, fail_count = 0, updated_at = now()   -- is_test 는 손님 쪽에서 못 바꾼다(관리자 함수만)
    where id = r.id returning * into r;
    if p_consent_ad then
      insert into public.push_consent_log(subscription_id, action, consent_version, ua)
      values (r.id, case when was_consent then 'reconsent' else 'consent' end, p_consent_version, left(p_ua,300));
    end if;
  else
    insert into public.push_subscriptions(endpoint, p256dh, auth, platform, ua, consent_ad, consent_at, consent_version)
    values (p_endpoint, p_p256dh, p_auth, p_platform, left(p_ua,300), p_consent_ad,
            case when p_consent_ad then now() end, case when p_consent_ad then p_consent_version end)
    returning * into r;
    insert into public.push_consent_log(subscription_id, action, consent_version, ua)
    values (r.id, case when p_consent_ad then 'consent' else 'push_only' end, p_consent_version, left(p_ua,300));
  end if;
  return jsonb_build_object('secret', r.secret, 'consent_ad', r.consent_ad, 'consent_at', r.consent_at, 'is_test', r.is_test);
end $$;

-- 광고 알림만 끄기(재입고 신청은 유지) 또는 전체 해제
create or replace function public.push_unsubscribe(p_endpoint text, p_secret uuid, p_all boolean default true)
returns boolean language plpgsql security definer set search_path = public as $$
declare r public.push_subscriptions;
begin
  select * into r from public.push_subscriptions where endpoint = p_endpoint and secret = p_secret;
  if not found then return false; end if;
  if p_all then
    update public.push_subscriptions set consent_ad = false, revoked_at = now(), updated_at = now() where id = r.id;
    delete from public.push_product_watch where subscription_id = r.id;
  else
    update public.push_subscriptions set consent_ad = false, updated_at = now() where id = r.id;
  end if;
  if r.consent_ad then
    insert into public.push_consent_log(subscription_id, action, consent_version) values (r.id, 'withdraw', r.consent_version);
  end if;
  return true;
end $$;

-- 내 구독 상태 (기기에서 설정 화면 보여 줄 때)
create or replace function public.push_my_status(p_endpoint text, p_secret uuid)
returns jsonb language sql security definer set search_path = public stable as $$
  select jsonb_build_object(
    'active', s.revoked_at is null, 'consent_ad', s.consent_ad, 'consent_at', s.consent_at, 'is_test', s.is_test,
    'watch', coalesce((select jsonb_agg(jsonb_build_object('product_id', w.product_id, 'kind', w.kind))
                       from public.push_product_watch w where w.subscription_id = s.id and w.notified_at is null), '[]'::jsonb))
  from public.push_subscriptions s where s.endpoint = p_endpoint and s.secret = p_secret;
$$;

-- 재입고·관심 알림 신청/취소 (기기당 최대 30개)
create or replace function public.push_watch(p_endpoint text, p_secret uuid, p_product_id text, p_kind text, p_on boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if p_kind not in ('restock','interest') or p_product_id !~ '^[a-z0-9-]{1,80}$' then raise exception 'bad watch'; end if;
  select id into sid from public.push_subscriptions where endpoint = p_endpoint and secret = p_secret and revoked_at is null;
  if sid is null then return false; end if;
  if p_on then
    if (select count(*) from public.push_product_watch where subscription_id = sid and notified_at is null) >= 30 then
      raise exception 'too many';
    end if;
    insert into public.push_product_watch(subscription_id, product_id, kind) values (sid, p_product_id, p_kind)
    on conflict (subscription_id, product_id, kind) do update set notified_at = null, created_at = now();
  else
    delete from public.push_product_watch where subscription_id = sid and product_id = p_product_id and kind = p_kind;
  end if;
  return true;
end $$;

-- 알림 클릭 기록 (발송된 건만 · 기기 쪽에서 한 번만 부름)
create or replace function public.push_click(p_campaign uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.push_campaigns where id = p_campaign and status = 'sent'
             and sent_at > now() - interval '14 days') then
    insert into public.push_clicks(campaign_id) values (p_campaign);
    update public.push_campaigns set click_count = click_count + 1 where id = p_campaign;
  end if;
end $$;

revoke all on function public.push_public_key(), public.push_subscribe(text,text,text,text,text,boolean,text,boolean,uuid),
  public.push_unsubscribe(text,uuid,boolean), public.push_my_status(text,uuid),
  public.push_watch(text,uuid,text,text,boolean), public.push_click(uuid) from public;
grant execute on function public.push_public_key(), public.push_subscribe(text,text,text,text,text,boolean,text,boolean,uuid),
  public.push_unsubscribe(text,uuid,boolean), public.push_my_status(text,uuid),
  public.push_watch(text,uuid,text,text,boolean), public.push_click(uuid) to anon, authenticated;

-- ═══════════════ 예약 발송 (1분마다) ═══════════════
-- Database → Extensions 에서 pg_cron, pg_net 을 켠 뒤 아래를 실행한다.
-- 실행 키(cron_key)는 발송 함수가 처음 실행될 때 push_secrets 에 만든다 → 그 뒤에 이 부분을 실행한다.
--
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
-- select cron.schedule('push-run-scheduled', '* * * * *', $cron$
--   select net.http_post(
--     url     := 'https://hiulxicbowkffoxjtvye.supabase.co/functions/v1/push-send',
--     headers := jsonb_build_object('Content-Type','application/json',
--                  'x-cron-key', (select cron_key from public.push_secrets where id = 1)),
--     body    := '{"action":"run-scheduled"}'::jsonb)
--   where exists (select 1 from public.push_campaigns where status = 'scheduled' and scheduled_at <= now());
-- $cron$);
