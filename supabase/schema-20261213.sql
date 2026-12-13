-- Supabase hoonie-shop (ref hiulxicbowkffoxjtvye) 서버 구조 보관본 — 2026-12-13 (KST)
-- 받은 방법: supabase db dump --remote=hiulxicbowkffoxjtvye --dry-run 스크립트를 pg_dump 17.12 로 실행 (schema-only, 데이터 없음)
-- 대상 스키마: public, retail_private, retail_claim_private, claim_guardian, hoonie_parcel_private
-- 비밀값: 키·토큰·ntfy 주제·푸시 비밀은 vault / 설정 테이블(sec_settings, push_config)에 있어 이 파일에 값이 없다.
--
-- ⚠️ 참고·비교용 보관본이다. 운영 DB 에 그대로 실행하지 않는다.
--    (CREATE OR REPLACE 가 들어 있어 실행하면 운영 함수가 이 시점 내용으로 덮어써진다)
--
-- 맨 아래에 pg_cron 작업 목록(cron.job)을 주석으로 붙였다.




SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "claim_guardian";


ALTER SCHEMA "claim_guardian" OWNER TO "postgres";


CREATE SCHEMA IF NOT EXISTS "hoonie_parcel_private";


ALTER SCHEMA "hoonie_parcel_private" OWNER TO "postgres";


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE SCHEMA IF NOT EXISTS "retail_claim_private";


ALTER SCHEMA "retail_claim_private" OWNER TO "postgres";


CREATE SCHEMA IF NOT EXISTS "retail_private";


ALTER SCHEMA "retail_private" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "claim_guardian"."admin_list"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare result jsonb;
begin
  perform claim_guardian.require_owner();
  select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc, q.id desc),'[]'::jsonb) into result
  from (
    select c.id,c.status,c.created_at,
      jsonb_build_object('itemLabel',c.data->'itemLabel','reason',c.data->'reason','name',c.data->'name',
        'phone',c.data->'phone','orderNo',c.data->'orderNo','pid',c.data->'pid',
        'affectedQty',c.data->'affectedQty','memo',c.data->'memo','photos',c.data->'photos') as data,
      greatest(coalesce(claim_guardian.bank_limit(c.data,o.data,o.status),0),0) as bank_limit,
      (a.account_data is not null and a.account_expires > now()) is true as account_ready,
      case when a.account_data is not null and a.account_expires > now() then a.last4 end as last4,
      (a.submitted_at is null and a.code_expires > now()) is true as code_pending,
      r.outcome,r.amount
    from public.retail_claims c left join claim_guardian.accounts a on a.claim_id=c.id
    left join claim_guardian.reviews r on r.claim_id=c.id
    left join public.retail_orders o on o.id=c.data->>'orderNo'
    order by c.created_at desc,c.id desc limit 50
  ) q;
  return result;
end $$;


ALTER FUNCTION "claim_guardian"."admin_list"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "claim_guardian"."admin_review"("rid" "text", "action" "text", "verified" boolean, "won" integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare owner uuid := claim_guardian.require_owner(); c public.retail_claims%rowtype;
  o public.retail_orders%rowtype; a claim_guardian.accounts%rowtype; r claim_guardian.reviews%rowtype;
  lim integer; used_order bigint; used_item bigint; code text; expires timestamptz; result jsonb;
begin
  if rid is null or length(rid)>70 or action is null or action not in ('request_account','approve_transfer','record_transfer','record_other','reject','cancel_approval') then
    raise invalid_parameter_value using message='invalid_review';
  end if;
  select * into c from public.retail_claims where id=rid for update;
  if not found then raise no_data_found using message='claim_not_found'; end if;
  if c.status is distinct from 'checking' then raise exception using errcode='55000',message='claim_already_closed'; end if;
  select * into r from claim_guardian.reviews where claim_id=rid;
  select * into a from claim_guardian.accounts where claim_id=rid for update;
  if action in ('request_account','approve_transfer','record_transfer') then
    if verified is distinct from true then raise invalid_parameter_value using message='owner_verification_required'; end if;
    select * into o from public.retail_orders where id=c.data->>'orderNo' for update;
    lim := coalesce(claim_guardian.bank_limit(c.data,o.data,o.status),0);
    if lim<=0 then raise exception using errcode='55000',message='paid_bank_order_required'; end if;
  end if;
  result := jsonb_build_object('v',2,'id',rid,'result','saved','action',action);
  if action='request_account' then
    if r.outcome='transfer_approved' then
      raise exception using errcode='55000',message='approved_transfer_must_be_resolved';
    end if;
    if a.account_data is not null and a.account_expires > now() then
      raise exception using errcode='55000',message='account_already_received';
    end if;
    perform claim_guardian.secret(); -- fail before creating a code if setup is missing.
    code := encode(extensions.gen_random_bytes(16),'hex'); expires := now()+interval '24 hours';
    -- Re-issue invalidates old code and expired data, never an existing approval.
    delete from claim_guardian.accounts where claim_id=rid;
    insert into claim_guardian.accounts(claim_id,code_hash,code_expires)
      values(rid,extensions.digest(code,'sha256'),expires);
    result := result || jsonb_build_object('code',code,'expires_at',expires);
  elsif action='approve_transfer' then
    if a.account_data is null or a.account_expires<=now() or won is null or won<1 or won>lim then
      raise exception using errcode='55000',message='account_or_amount_invalid';
    end if;
    select coalesce(sum(m.amount),0),
      coalesce(sum(m.amount) filter (where m.product_id=c.data->>'pid'),0)
      into used_order,used_item from claim_guardian.reviews m where m.order_id=o.id and m.claim_id<>rid
      and m.outcome in ('transfer_approved','transfer_recorded');
    if used_order+won>(o.data->>'total')::int or used_item+won>lim then
      raise exception using errcode='55000',message='amount_exceeds_order_balance';
    end if;
    insert into claim_guardian.reviews(claim_id,outcome,amount,order_id,product_id)
      values(rid,'transfer_approved',won,o.id,c.data->>'pid')
      on conflict(claim_id) do update set outcome=excluded.outcome,amount=excluded.amount,
        order_id=excluded.order_id,product_id=excluded.product_id,changed_at=now();
  elsif action='record_transfer' then
    if r.outcome is distinct from 'transfer_approved' or r.amount is null or r.amount>lim
      or r.order_id is distinct from o.id or r.product_id is distinct from (c.data->>'pid') then
      raise exception using errcode='55000',message='owner_approval_required';
    end if;
    update claim_guardian.reviews set outcome='transfer_recorded',changed_at=now() where claim_id=rid;
    -- Administrative record of a transfer the owner already made elsewhere; no bank/PG integration.
    update public.retail_claims set status='done' where id=rid;
    delete from claim_guardian.accounts where claim_id=rid;
  elsif action='cancel_approval' then
    if verified is distinct from true or r.outcome is distinct from 'transfer_approved' then
      raise exception using errcode='55000',message='owner_approval_required';
    end if;
    delete from claim_guardian.reviews where claim_id=rid;
  else
    if r.outcome='transfer_approved' then
      raise exception using errcode='55000',message='approved_transfer_must_be_resolved';
    end if;
    if verified is distinct from true then raise invalid_parameter_value using message='owner_verification_required'; end if;
    insert into claim_guardian.reviews(claim_id,outcome)
      values(rid,case when action='reject' then 'rejected' else 'other_recorded' end)
      on conflict(claim_id) do update set outcome=excluded.outcome,changed_at=now();
    update public.retail_claims set status=case when action='reject' then 'rejected' else 'done' end where id=rid;
    delete from claim_guardian.accounts where claim_id=rid;
  end if;
  insert into claim_guardian.audit(claim_id,owner_id,action) values(rid,owner,action);
  return result;
end $$;


ALTER FUNCTION "claim_guardian"."admin_review"("rid" "text", "action" "text", "verified" boolean, "won" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "claim_guardian"."bank_limit"("dat" "jsonb", "order_data" "jsonb", "order_state" "text") RETURNS integer
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $_$
  select case when order_state in ('accepted','ready','delivering','done','picked_up','delivered')
    and order_data->>'pay' in ('무통장입금','계좌이체')
    and order_data->'paid' = 'true'::jsonb
    and length(regexp_replace(coalesce(dat->>'phone',''),'[^0-9]','','g')) between 9 and 11
    and regexp_replace(coalesce(dat->>'phone',''),'[^0-9]','','g')=regexp_replace(coalesce(order_data->>'phone',''),'[^0-9]','','g')
    and coalesce(order_data->>'total','') ~ '^[1-9][0-9]{0,8}$'
  then least((order_data->>'total')::int, coalesce((
    select sum(case when z->>'sum' ~ '^[1-9][0-9]{0,8}$' then (z->>'sum')::int else 0 end)
    from jsonb_array_elements(case when jsonb_typeof(order_data->'items')='array' then order_data->'items' else '[]'::jsonb end) z
    where z->>'pid'=dat->>'pid'
  ),0))::int else 0 end
$_$;


ALTER FUNCTION "claim_guardian"."bank_limit"("dat" "jsonb", "order_data" "jsonb", "order_state" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "claim_guardian"."customer_status"("rid" "text", "proof" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare c public.retail_claims%rowtype;
begin
  if rid is null or rid !~ '^CL-[0-9a-f]{32}$' or proof is null or proof !~ '^[0-9a-f]{64}$' then
    return claim_guardian.ticket('not_found',rid,null,null);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(rid,0));
  select x.* into c from public.retail_claims x join claim_guardian.receipts a on a.claim_id=x.id
    where x.id=rid and a.receipt_hash=extensions.digest(proof,'sha256');
  if not found then return claim_guardian.ticket('not_found',rid,null,null); end if;
  return claim_guardian.ticket('saved',c.id,c.created_at,c.status);
end $_$;


ALTER FUNCTION "claim_guardian"."customer_status"("rid" "text", "proof" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "claim_guardian"."purge_accounts"() RETURNS "void"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
  delete from claim_guardian.accounts
  where (submitted_at is null and code_expires<=now()) or account_expires<=now()
$$;


ALTER FUNCTION "claim_guardian"."purge_accounts"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "claim_guardian"."require_owner"() RETURNS "uuid"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO ''
    AS $$
declare u uuid := auth.uid();
begin
  if u is null or public.app_role() is distinct from 'admin'
     or not exists (select 1 from claim_guardian.settings s where s.owner_id = u) then
    raise insufficient_privilege using message = 'owner_required';
  end if;
  return u;
end $$;


ALTER FUNCTION "claim_guardian"."require_owner"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "claim_guardian"."reveal_account"("rid" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare owner uuid := claim_guardian.require_owner(); data bytea;
begin
  select a.account_data into data from claim_guardian.accounts a
  join public.retail_claims c on c.id=a.claim_id
  where a.claim_id=rid and a.account_expires>now() and c.status='checking' for update of a;
  if data is null then raise no_data_found using message='account_not_available'; end if;
  insert into claim_guardian.audit(claim_id,owner_id,action) values(rid,owner,'reveal_account');
  return extensions.pgp_sym_decrypt(data,claim_guardian.secret())::jsonb;
end $$;


ALTER FUNCTION "claim_guardian"."reveal_account"("rid" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "claim_guardian"."secret"() RETURNS "text"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO ''
    AS $_$
declare k text;
begin
  select v.decrypted_secret into k from vault.decrypted_secrets v
  where v.name = 'retail_claim_account_key_v1';
  if k is null or k !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '55000', message = 'account_vault_not_configured';
  end if;
  return k;
end $_$;


ALTER FUNCTION "claim_guardian"."secret"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "claim_guardian"."submit"("rid" "text", "proof" "text", "payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare ph bytea; rh bytea; old claim_guardian.receipts%rowtype; ts timestamptz := clock_timestamp();
  normalized jsonb; pics jsonb; img text; body text; bytes bytea;
  total_len integer := 0; st text; saved timestamptz; product text; order_no text;
begin
  if rid is null or rid !~ '^CL-[0-9a-f]{32}$' or proof is null or proof !~ '^[0-9a-f]{64}$'
    or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 1800000 then
    raise invalid_parameter_value using message = 'invalid_claim';
  end if;
  product := payload->>'pid'; order_no := coalesce(payload->>'orderNo','');
  pics := payload->'photos';
  if product is null or product !~ '^[A-Za-z0-9_-]{1,120}$'
    or (order_no <> '' and order_no !~ '^HN[0-9]{8}-[0-9]{6}$')
    or coalesce(char_length(btrim(payload->>'itemLabel')),0) not between 1 and 180
    or coalesce(char_length(btrim(payload->>'name')),0) not between 1 and 40
    or coalesce(payload->>'phone','') !~ '^[0-9]{9,11}$'
    or coalesce(char_length(payload->>'memo'),0)>500
    or coalesce(char_length(btrim(payload->>'affectedQty')),0) not between 1 and 60
    or coalesce(payload->>'reason','') not in ('상해서 왔어요','눌리거나 터졌어요','덜 익었어요','너무 익었어요','크기가 달라요','수량이 달라요')
    or jsonb_typeof(pics) is distinct from 'array' then
    raise invalid_parameter_value using message = 'invalid_claim';
  end if;
  if jsonb_array_length(pics) not between 1 and 3 then raise invalid_parameter_value using message='invalid_photos'; end if;
  for img in select value from jsonb_array_elements_text(pics) loop
    if img is null or length(img)>600023 or left(img,23)<>'data:image/jpeg;base64,' then
      raise invalid_parameter_value using message='invalid_photo';
    end if;
    body := substr(img,24);
    if body !~ '^[A-Za-z0-9+/]+={0,2}$' or length(body)%4<>0 then
      raise invalid_parameter_value using message='invalid_photo';
    end if;
    bytes := decode(body,'base64');
    if octet_length(bytes)<32 or substring(bytes for 3)<>decode('ffd8ff','hex')
       or substring(bytes from octet_length(bytes)-1 for 2)<>decode('ffd9','hex') then
      raise invalid_parameter_value using message='invalid_photo';
    end if;
    total_len := total_len + octet_length(bytes);
  end loop;
  if total_len>1300000 then raise invalid_parameter_value using message='invalid_photos'; end if;
  -- Explicit allowlist: payment/account data and status can't come from a customer.
  normalized := jsonb_build_object('no',rid,'pid',product,'itemLabel',btrim(payload->>'itemLabel'),
      'orderNo',order_no,'reason',payload->>'reason','memo',btrim(coalesce(payload->>'memo','')),
      'affectedQty',btrim(coalesce(payload->>'affectedQty','')),
      'name',btrim(payload->>'name'),'phone',payload->>'phone','photos',pics);
  rh := extensions.digest(proof,'sha256'); ph := extensions.digest(normalized::text,'sha256');
  perform pg_advisory_xact_lock(hashtextextended(rid,0));
  select * into old from claim_guardian.receipts where claim_id=rid;
  if found then
    if old.receipt_hash<>rh or old.payload_hash<>ph then
      raise exception using errcode='23505',message='claim_attempt_conflict';
    end if;
    select status,created_at into st,saved from public.retail_claims where id=rid;
    return claim_guardian.ticket('saved',rid,saved,st);
  end if;
  insert into public.retail_claims(id,data,status,created_at) values
    (rid, normalized || jsonb_build_object('at',floor(extract(epoch from ts)*1000),'status','checking'), 'checking', ts);
  insert into claim_guardian.receipts values(rid,rh,ph);
  return claim_guardian.ticket('saved',rid,ts,'checking');
end $_$;


ALTER FUNCTION "claim_guardian"."submit"("rid" "text", "proof" "text", "payload" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "claim_guardian"."submit_account"("rid" "text", "code" "text", "bank" "text", "acct" "text", "holder" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare a claim_guardian.accounts%rowtype; c public.retail_claims%rowtype; o public.retail_orders%rowtype;
begin
  if rid is null or length(rid)>70 or coalesce(code,'') !~ '^[0-9a-f]{32}$'
     or coalesce(acct,'') !~ '^[0-9]{8,22}$' or coalesce(char_length(btrim(holder)),0) not between 1 and 45
     or coalesce(char_length(btrim(bank)),0) not between 2 and 30
     or holder ~ '[[:cntrl:]]' or bank ~ '[[:cntrl:]]' then
    raise invalid_parameter_value using message='invalid_account_form';
  end if;
  select * into c from public.retail_claims where id=rid for update;
  select * into a from claim_guardian.accounts where claim_id=rid for update;
  if not found or c.status is distinct from 'checking' or a.code_expires<=now()
     or a.code_hash<>extensions.digest(code,'sha256') then
    return jsonb_build_object('v',2,'result','not_available');
  end if;
  if a.submitted_at is not null then
    -- Lost ACK recovery only; never update/reveal a recorded account with the spent code.
    return jsonb_build_object('v',2,'result','already_received');
  end if;
  select * into o from public.retail_orders where id=c.data->>'orderNo' for update;
  if coalesce(claim_guardian.bank_limit(c.data,o.data,o.status),0)<=0 then
    return jsonb_build_object('v',2,'result','not_available');
  end if;
  update claim_guardian.accounts set account_data=extensions.pgp_sym_encrypt(
    jsonb_build_object('bank',btrim(bank),'account',acct,'holder',btrim(holder))::text,
    claim_guardian.secret(),'cipher-algo=aes256,compress-algo=0'),
    submitted_at=now(), account_expires=now()+interval '7 days', last4=right(acct,4) where claim_id=rid;
  return jsonb_build_object('v',2,'result','saved');
end $_$;


ALTER FUNCTION "claim_guardian"."submit_account"("rid" "text", "code" "text", "bank" "text", "acct" "text", "holder" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "claim_guardian"."ticket"("state" "text", "rid" "text", "stamp" timestamp with time zone, "claim_status" "text") RETURNS "jsonb"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select jsonb_build_object('v',2,'result',state,'id',rid,'saved_at',stamp,'status',claim_status)
$$;


ALTER FUNCTION "claim_guardian"."ticket"("state" "text", "rid" "text", "stamp" timestamp with time zone, "claim_status" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "hoonie_parcel_private"."maintenance_v1"() RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
 select (now() at time zone 'Asia/Seoul')::time >= time '20:00'
 and (now() at time zone 'Asia/Seoul')::time < time '21:00';
$$;


ALTER FUNCTION "hoonie_parcel_private"."maintenance_v1"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "hoonie_parcel_private"."nine_stock_v2"("p_value" "jsonb") RETURNS integer
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $_$
 select case when jsonb_typeof(p_value #> '{items,goldkiwi-9kg-parcel-1211,stock}')='number'
 and (p_value #>> '{items,goldkiwi-9kg-parcel-1211,stock}') ~ '^[0-9]{1,7}$'
 then (p_value #>> '{items,goldkiwi-9kg-parcel-1211,stock}')::integer else null end;
$_$;


ALTER FUNCTION "hoonie_parcel_private"."nine_stock_v2"("p_value" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "hoonie_parcel_private"."stock_v1"("p_value" "jsonb") RETURNS integer
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $_$
 select case when jsonb_typeof(p_value #> '{items,goldkiwi-local-3kg-1211,stock}')='number'
 and (p_value #>> '{items,goldkiwi-local-3kg-1211,stock}') ~ '^[0-9]{1,7}$'
 then (p_value #>> '{items,goldkiwi-local-3kg-1211,stock}')::integer else null end;
$_$;


ALTER FUNCTION "hoonie_parcel_private"."stock_v1"("p_value" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "hoonie_parcel_private"."valid_price_v1"("doc" "jsonb") RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
 select coalesce(retail_private.line_price('goldkiwi-local-3kg-1211',null,'delivery',
   doc #> '{items,goldkiwi-local-3kg-1211}',now())=8500,false);
$$;


ALTER FUNCTION "hoonie_parcel_private"."valid_price_v1"("doc" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "hoonie_parcel_private"."write_nine_stock_v2"("p_value" "jsonb", "p_qty" integer) RETURNS "void"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $_$
 update public.app_state
 set value=jsonb_set(jsonb_set(p_value,'{items,goldkiwi-9kg-parcel-1211,stock}',to_jsonb(p_qty)),
   '{updatedAt}',to_jsonb(greatest((extract(epoch from clock_timestamp())*1000)::bigint,
   case when (p_value->>'updatedAt') ~ '^[0-9]{1,16}$' then (p_value->>'updatedAt')::bigint+1 else 0 end))),
   updated_at=clock_timestamp()
 where key='retail_catalog'
$_$;


ALTER FUNCTION "hoonie_parcel_private"."write_nine_stock_v2"("p_value" "jsonb", "p_qty" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "hoonie_parcel_private"."write_stock_v1"("p_value" "jsonb", "p_qty" integer) RETURNS "void"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $_$
 update public.app_state
 set value=jsonb_set(jsonb_set(p_value,'{items,goldkiwi-local-3kg-1211,stock}',to_jsonb(p_qty)),
   '{updatedAt}',to_jsonb(greatest((extract(epoch from clock_timestamp())*1000)::bigint,
   case when (p_value->>'updatedAt') ~ '^[0-9]{1,16}$' then (p_value->>'updatedAt')::bigint+1 else 0 end))),
   updated_at=clock_timestamp()
 where key='retail_catalog'
$_$;


ALTER FUNCTION "hoonie_parcel_private"."write_stock_v1"("p_value" "jsonb", "p_qty" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."app_role"() RETURNS "text"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select case
    when coalesce(auth.jwt()->'app_metadata'->>'role','') in ('admin','staff') then auth.jwt()->'app_metadata'->>'role'
    when lower(coalesce(auth.jwt()->>'email','')) in ('admin@huns-fruit.kr','hhh3350@naver.com') then 'admin'
    when lower(coalesce(auth.jwt()->>'email','')) in ('daon1531@naver.com','daon1531@huns-fruit.kr') then 'staff'
    else null end
$$;


ALTER FUNCTION "public"."app_role"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."business_admin_decide"("p_user" "uuid", "p_status" "text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is null or not public.sec_is_admin() then
    raise exception using errcode='42501',message='Administrator required';
  end if;
  if p_status is null or p_status not in ('approved','denied') then
    raise exception using errcode='22023',message='Invalid status';
  end if;
  update retail_private.business_members set status=p_status, decided_at=now(),decided_by=auth.uid() where user_id=p_user;
  return found;
end $$;


ALTER FUNCTION "public"."business_admin_decide"("p_user" "uuid", "p_status" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."business_admin_invoice_mark"("p_order_id" "text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is null or not public.sec_is_admin() then
    raise exception using errcode='42501',message='Administrator required';
  end if;
  perform 1 from public.retail_orders where id=p_order_id and status <> 'canceled'
    and data->'paid'='true'::jsonb for update;
  if not found then return false; end if;
  update retail_private.business_invoices set issued_at=now(),issued_by=auth.uid()
    where order_id=p_order_id and issued_at is null;
  return found or exists (select from retail_private.business_invoices where order_id=p_order_id and issued_at is not null);
end $$;


ALTER FUNCTION "public"."business_admin_invoice_mark"("p_order_id" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."business_admin_invoices"("p_offset" integer DEFAULT 0) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is null or not public.sec_is_admin() then
    raise exception using errcode='42501',message='Administrator required';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(i) order by i.requested_at desc, i.order_id)
      from (select i.order_id,i.company,i.registration,i.email,i.total,i.requested_at,i.issued_at,
        coalesce(o.data->'paid' = 'true'::jsonb,false) as paid,
        coalesce(o.status,'missing') as order_status
        from retail_private.business_invoices i left join public.retail_orders o on o.id=i.order_id
        order by i.requested_at desc,i.order_id
        limit 21 offset greatest(0,least(coalesce(p_offset,0),20000))) i
  ),'[]'::jsonb);
end $$;


ALTER FUNCTION "public"."business_admin_invoices"("p_offset" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."business_admin_list"("p_offset" integer DEFAULT 0) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is null or not public.sec_is_admin() then
    raise exception using errcode='42501', message='Administrator required';
  end if;
  return jsonb_build_object('members',coalesce((
    select jsonb_agg(to_jsonb(m)) from (select user_id,company,registration,status,requested_at
      from retail_private.business_members
      order by (status='pending') desc,requested_at desc,user_id
      limit 21 offset greatest(0,least(coalesce(p_offset,0),20000))) m
    ),'[]'::jsonb),'prices',coalesce((select jsonb_object_agg(product_id,price) from retail_private.business_prices),'{}'::jsonb));
end $$;


ALTER FUNCTION "public"."business_admin_list"("p_offset" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."business_admin_price"("p_product" "text", "p_price" integer) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is null or not public.sec_is_admin() then
    raise exception using errcode='42501',message='Administrator required';
  end if;
  if p_price is null then
    delete from retail_private.business_prices where product_id=p_product;
  else
    insert into retail_private.business_prices(product_id,price) values (p_product,p_price)
    on conflict(product_id) do update set price=excluded.price;
  end if;
end $$;


ALTER FUNCTION "public"."business_admin_price"("p_product" "text", "p_price" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."business_apply"("p_company" "text", "p_registration" "text") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  applicant uuid := auth.uid();
begin
  if not public.business_is_enabled() or applicant is null or not exists
      (select from auth.users where id=applicant and email_confirmed_at is not null) then
    raise exception using errcode='42501', message='Verified email required';
  end if;
  p_company := btrim(p_company);
  p_registration := regexp_replace(p_registration,'[-[:space:]]','','g');
  if p_company is null or char_length(p_company) not between 1 and 80 or
    p_registration is null or p_registration !~ '^[0-9]{10}$' then
    raise exception using errcode='22023', message='Invalid business information';
  end if;
  insert into retail_private.business_members (user_id,company,registration)
    values (applicant,p_company,p_registration)
    on conflict (user_id) do nothing;
  return (select status from retail_private.business_members where user_id=applicant);
end $_$;


ALTER FUNCTION "public"."business_apply"("p_company" "text", "p_registration" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."business_before_user_created"("event" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO ''
    AS $$
declare
  signup_email text := lower(btrim(event -> 'user' ->> 'email'));
begin
  if signup_email like '%@huns-fruit.kr'
     or signup_email in ('hhh3350@naver.com', 'daon1531@naver.com') then
    return jsonb_build_object(
      'error', jsonb_build_object('http_code', 403, 'message', '매장 계정용 이메일입니다.')
    );
  end if;

  return '{}'::jsonb;
end;
$$;


ALTER FUNCTION "public"."business_before_user_created"("event" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."business_is_enabled"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce((select case when enabled then
    guest_checkout_hash = md5(pg_get_functiondef('public.place_order(jsonb)'::regprocedure))
    else false end from retail_private.business_settings where singleton),false)
$$;


ALTER FUNCTION "public"."business_is_enabled"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."business_profile"() RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select jsonb_build_object('status',coalesce(m.status,'new'),'company',m.company,'enabled',a.enabled,
    'prices',case when m.status='approved' and a.enabled then
      coalesce((select jsonb_object_agg(p.product_id,p.price) from retail_private.business_prices p),'{}'::jsonb)
    else '{}'::jsonb end)
  from (select auth.uid() as uid,public.business_is_enabled() as enabled) a
  left join retail_private.business_members m on m.user_id=a.uid
$$;


ALTER FUNCTION "public"."business_profile"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."decrement_catalog_stock"("patch" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
declare
  cur jsonb; items jsonb; k text; v int;
begin
  if patch is null or jsonb_typeof(patch) <> 'object' then return null; end if;
  select value into cur from public.app_state where key = 'retail_catalog' for update;
  if cur is null then return null; end if;
  items := coalesce(cur->'items', '{}'::jsonb);
  for k, v in select e.key, (e.value #>> '{}')::int from jsonb_each(patch) e loop
    if v is null then continue; end if;
    if items ? k and (items->k ? 'stock') then
      v := least(greatest(0, v), greatest(0, (items->k->>'stock')::int));
    else
      v := greatest(0, v);
    end if;
    items := jsonb_set(items, array[k], coalesce(items->k, '{}'::jsonb) || jsonb_build_object('stock', v), true);
  end loop;
  cur := jsonb_set(cur, '{items}', items) || jsonb_build_object('updatedAt', (extract(epoch from now()) * 1000)::bigint);
  update public.app_state set value = cur, updated_at = now() where key = 'retail_catalog';
  return jsonb_build_object('ok', true);
end $$;


ALTER FUNCTION "public"."decrement_catalog_stock"("patch" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_customer_claim_statuses"("claim_ids" "text"[]) RETURNS TABLE("id" "text", "status" "text")
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$ select c.id,coalesce(c.status,'checking') from public.retail_claims c
  where c.id=any(claim_ids) and c.id ~ '^CL[0-9]{8}-[0-9]{6}$' limit 20; $_$;


ALTER FUNCTION "public"."get_customer_claim_statuses"("claim_ids" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_customer_order_statuses"("order_ids" "text"[]) RETURNS TABLE("id" "text", "status" "text", "cancel_reason" "text", "cancel_at" "text")
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  select o.id, o.status,
         coalesce(o.data->>'cancelReason', ''),
         coalesce(o.data->>'cancelAt', '')
    from public.retail_orders o
   where o.id = any(order_ids)
   limit 50;
$$;


ALTER FUNCTION "public"."get_customer_order_statuses"("order_ids" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_retail_refund_account"("p_claim_id" "text") RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'pg_catalog'
    AS $$
  select retail_claim_private.read_account(p_claim_id);
$$;


ALTER FUNCTION "public"."get_retail_refund_account"("p_claim_id" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_bulk_biz_blocked"("p_biz_no" "text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare d text;
begin
  d := regexp_replace(coalesce(p_biz_no, ''), '[^0-9]', '', 'g');
  if length(d) <> 10 then
    return false;
  end if;
  return exists (
    select 1 from public.bulk_blocked_biz
    where regexp_replace(biz_no, '[^0-9]', '', 'g') = d
  );
end;
$$;


ALTER FUNCTION "public"."is_bulk_biz_blocked"("p_biz_no" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."place_business_order"("p_order" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $_$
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
  v_catalog_updated_text text;
  v_catalog_updated_ms bigint;
  v_patch  jsonb := '{}'::jsonb;
  it       jsonb;
  v_q      int;
  v_p      bigint;
  v_cp     numeric;
  v_business_member retail_private.business_members;
  v_business_email text;
  v_business_price integer;
  v_price_at timestamptz;
  v_st     numeric;
  v_notified boolean := false;
  v_hadong_qty bigint;
  v_seogwipo_new bigint;
  v_seogwipo_past bigint;
  v_biz_day date;
  v_biz_key text;
  v_biz_label text;
  c_msg_block constant text := '죄송해요, 이 번호로는 온라인 주문을 받을 수 없어요. 가게(033-765-1531)로 문의해 주세요.';
begin
  select * into s from sec_settings where id = 1;
  if auth.uid() is not null and public.business_is_enabled() then
    select * into v_business_member from retail_private.business_members
      where user_id=auth.uid() and status='approved' for share;
  end if;
  if v_business_member.user_id is null then
    return jsonb_build_object('ok',false,'code','business_access',
      'msg','사업자 가격 권한을 다시 확인해 주세요.');
  end if;
  if v_business_member.user_id is not null then
    if p_order->>'pay' is distinct from '무통장입금'
      or coalesce(p_order->>'receiptType','none') <> 'none'
      or coalesce(p_order->>'receiptNo','') <> ''
      or coalesce(p_order->>'receiptLabel','') <> '' then
      return jsonb_build_object('ok',false,'code','business_payment',
        'msg','사업자 주문은 무통장입금과 계산서 발행 요청으로만 가능합니다.');
    end if;
    select email into v_business_email from auth.users where id=v_business_member.user_id and email_confirmed_at is not null;
    if nullif(v_business_email,'') is null then
      return jsonb_build_object('ok',false,'code','business_access','msg','사업자 계정 이메일을 다시 확인해 주세요.');
    end if;
  end if;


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
    when v_sub is null or v_sub < 0 or v_total is null or v_total < 0 or v_total > 10000000 then '금액 오류'
    when coalesce(p_order->>'mode', '') not in ('delivery', 'pickup') then '주문 방식 오류'
  end;
  if v_reason is null then
    for it in select * from jsonb_array_elements(v_items) loop
      begin
        v_q := (it->>'qty')::int;
        v_p := round((it->>'price')::numeric);
      exception when others then v_q := null;
      end;
      if v_q is null or v_q < 1 or v_q > 999 or v_p is null or v_p < 0 or v_p > 10000000 or coalesce(it->>'pid', '') = '' then
        v_reason := '상품 수량·가격 오류'; exit;
      end if;
      v_sum := v_sum + v_q * v_p;
    end loop;
  end if;
  if v_reason is null and (v_sum <> v_sub or v_total <> v_sub) then
    v_reason := '금액 오류';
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
        'deliveryDate', v_exist->>'deliveryDate', 'slot', v_exist->>'slot', 'slotLabel', v_exist->>'slotLabel',
        'notified', s.notify_topic is not null and s.notify_topic ~ '^[A-Za-z0-9_-]{8,64}$'
                    and to_regproc('net.http_post') is not null);
    end if;
    perform sec_log('fail', '주문번호 충돌', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
    return jsonb_build_object('ok', false, 'code', 'conflict', 'msg', '주문번호가 겹쳤어요. 다시 눌러 주세요.');
  end if;


  -- Check configured names for new orders only, after idempotent retry.
  if exists (select 1 from retail_private.retail_order_blocked_names b where b.name = v_name) then
    return jsonb_build_object('ok', false, 'code', 'blocked', 'msg', '죄송해요, 이 주문은 온라인으로 접수할 수 없어요.');
  end if;

  -- One Hadong event set per normalized phone, including already accepted event orders.
  -- The order's normal per-phone lock is already held; retries have already returned.
  SELECT coalesce(sum((e->>'qty')::int),0)
    INTO v_hadong_qty
    FROM jsonb_array_elements(v_items) AS e
    WHERE e->>'pid' = 'strawberry-hadong-3x4-2pack-1206';
  IF v_hadong_qty > 0 AND
    (v_hadong_qty > 1 OR EXISTS (
      SELECT 1 FROM public.retail_orders AS ro
       WHERE ro.created_at >= timestamptz '2026-12-05 21:00:00+09'
         AND ro.status NOT IN ('canceled','cancelled')
         AND public.sec_digits(ro.data->>'phone') = v_phone
         AND (ro.data->'items') @> '[{"pid":"strawberry-hadong-3x4-2pack-1206"}]'::jsonb
    )) THEN
    RETURN jsonb_build_object('ok',false,'code','hadong_one_set','msg',
      '하동딸기 2팩 10,000원 특가는 휴대폰 번호당 1세트만 주문할 수 있어요. 장바구니의 수량을 확인해 주세요.');
  END IF;


  -- 5 kg Seogwipo 2L: at most two boxes per normalized phone during this listing.
  -- Existing order retries return above; the existing per-phone lock serializes distinct orders.
  SELECT coalesce(sum((e->>'qty')::int), 0) INTO v_seogwipo_new
    FROM jsonb_array_elements(v_items) AS e WHERE e->>'pid' = 'tangerine-seogwipo-2l-1206';
  IF v_seogwipo_new > 0 THEN
    SELECT coalesce(sum(CASE WHEN (e->>'qty') ~ '^[0-9]{1,3}$' THEN (e->>'qty')::int ELSE 0 END), 0)
      INTO v_seogwipo_past
      FROM public.retail_orders AS ro
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(ro.data->'items')='array' THEN ro.data->'items' ELSE '[]'::jsonb END) AS e
      WHERE ro.created_at >= timestamptz '2026-12-06 20:00:00+09'
        AND ro.status NOT IN ('canceled','cancelled')
        AND public.sec_digits(ro.data->>'phone') = v_phone
        AND (ro.data->'items') @> '[{"pid":"tangerine-seogwipo-2l-1206"}]'::jsonb
        AND e->>'pid' = 'tangerine-seogwipo-2l-1206';
    IF v_seogwipo_new + v_seogwipo_past > 2 THEN
      RETURN jsonb_build_object('ok',false,'code','seogwipo_2l_limit','msg','서귀포 감귤 B급 2L는 휴대폰 번호당 2박스까지만 주문할 수 있어요.');
    END IF;
  END IF;

  -- Chungju strawberry two-pack promotion limit; the per-phone lock is already held.
  if v_now < timestamptz '2026-12-09 00:00:00+09'
     and v_now >= timestamptz '2026-12-07 00:00:00+09'
     and v_items @> '[{"pid":"strawberry-chungju-4x6-1203"}]'::jsonb then
    if (select coalesce(sum((e->>'qty')::int),0)
        from jsonb_array_elements(v_items) as e
        where e->>'pid' = 'strawberry-chungju-4x6-1203')
       + (select coalesce(sum(case when e->>'qty' ~ '^[0-9]{1,3}$' then (e->>'qty')::int else 0 end),0)
          from public.retail_orders ro
          cross join lateral jsonb_array_elements(case when jsonb_typeof(ro.data->'items')='array' then ro.data->'items' else '[]'::jsonb end) as e
          where ro.created_at >= timestamptz '2026-12-07 00:00:00+09'
            and ro.status not in ('canceled','cancelled')
            and public.sec_digits(ro.data->>'phone') = v_phone
            and ro.data->'items' @> '[{"pid":"strawberry-chungju-4x6-1203"}]'::jsonb
            and e->>'pid' = 'strawberry-chungju-4x6-1203'
            and e->>'price' = '6000') > 2 then
      return jsonb_build_object('ok',false,'code','chungju_two_pack_limit','msg','충주 1단 딸기 행사는 휴대폰 번호당 최대 2팩까지 주문할 수 있어요.');
    end if;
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

  if p_order->>'mode' = 'delivery' and (clock_timestamp() at time zone 'Asia/Seoul')::date = date '2026-12-08' and (clock_timestamp() at time zone 'Asia/Seoul')::time < time '21:00' then
    perform sec_log('blocked', '배달 주문 폭주로 접수 마감', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
    return jsonb_build_object('ok', false, 'code', 'delivery_closed', 'msg', '배달 주문 폭주로 오늘 배달 접수를 마감했어요. 매장 픽업은 가능합니다.');
  end if;

  IF p_order->>'mode' = 'delivery' AND
    (p_order->>'zone' = 'business' OR normalize(coalesce(p_order->>'addr',''), NFKC) ~ '(기업도시|신지정로|가곡로|샘마루길|능마루길)') THEN
    v_biz_day := retail_private.business_delivery_date(v_now AT TIME ZONE 'Asia/Seoul');
    IF v_biz_day IS NULL THEN
      RETURN jsonb_build_object('ok',false,'code','business_schedule','msg','지금은 기업도시 배달 주문을 받지 않아요. 배달 안내를 확인해 주세요.');
    END IF;
    IF v_biz_day::text IS DISTINCT FROM p_order->>'deliveryDate' OR p_order->>'zone' IS DISTINCT FROM 'business' THEN
      RETURN jsonb_build_object('ok',false,'code','business_schedule','msg','기업도시 배달 일정을 확인해 주세요. 날짜가 바뀌었거나 화면이 오래 열려 있었다면 새로고침 후 이용해 주세요.');
    END IF;
    IF v_total < 50000 THEN
      RETURN jsonb_build_object('ok',false,'code','business_schedule','msg','기업도시 배달은 50,000원부터 가능합니다.');
    END IF;
    v_biz_key := CASE WHEN v_biz_day = (v_now AT TIME ZONE 'Asia/Seoul')::date THEN 'business_today_pm' ELSE 'business_next_pm' END;
    v_biz_label := to_char(v_biz_day,'FMMM/FMDD') || '(' || substr('일월화수목금토', extract(dow from v_biz_day)::int + 1,1) || ') 오후 · 기업도시';
  END IF;

  -- 4-5. 금액·가격·재고 점검 (1단계: 막지 않고 '의심' 표시만)
  select value into v_cat from public.app_state where key = 'retail_catalog' for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'error', 'msg', '상품 정보를 확인할 수 없어요.');
  end if;
  v_price_at := clock_timestamp();
  -- The catalog row is locked; validate against the same snapshot used for stock.
  for it in select value from jsonb_array_elements(v_items) loop
    if coalesce(it->>'oi', '') !~ '^[0-9]{0,6}$' then
      v_cp := null;
    else
      v_cp := retail_private.line_price(it->>'pid', nullif(it->>'oi', '')::integer,
        p_order->>'mode', v_cat->'items'->(it->>'pid'), v_price_at);
    end if;

    if v_business_member.user_id is not null and v_cp is not null and coalesce(it->>'oi','0') in ('','0') then
      select price into v_business_price from retail_private.business_prices where product_id=it->>'pid';
      if v_business_price is not null then v_cp := least(v_cp,v_business_price); end if;
    end if;
    if v_cp is null or (it->>'price')::numeric <> v_cp then
      perform sec_log('fail', '상품 가격 또는 판매 조건 변경', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'price_changed', 'msg', '상품 가격이나 판매 조건이 바뀌었어요. 장바구니를 확인해 주세요.');
    end if;
  end loop;

  if p_order->>'mode' = 'pickup' and v_total < 20000 then
    return jsonb_build_object('ok', false, 'code', 'pickup_minimum', 'msg',
      '온라인 포장은 20,000원부터 가능해요. 그 미만은 매장에 오셔서 바로 구매하실 수 있어요.');
  end if;

  -- Lock the catalog before reading stock. Aggregate quantities across options.
  for it in
    select jsonb_build_object('pid', e->>'pid', 'qty', sum((e->>'qty')::int))
    from jsonb_array_elements(v_items) e
    group by e->>'pid'
  loop
    v_st := null;
    if jsonb_typeof(v_cat->'items'->(it->>'pid')->'stock') = 'number' then
      v_st := (v_cat->'items'->(it->>'pid')->>'stock')::numeric;
    end if;
    if v_cat->'items'->(it->>'pid')->'soldout' = 'true'::jsonb
       or (v_st is not null and (it->>'qty')::int > v_st) then
      perform sec_log('fail', '재고 부족', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'stock_short', 'msg', '품절되었거나 남은 수량이 부족해요. 장바구니를 확인해 주세요.');
    end if;
    if v_st is not null then
      v_patch := v_patch || jsonb_build_object(it->>'pid', v_st - (it->>'qty')::int);
    end if;
  end loop;

  -- 4-6. 주문 저장 — 입금·상태·시각은 서버가 정한다. 실패해도 위의 기록은 남도록 이 부분만 따로 되돌린다.
  v_data := (p_order - 'businessPricing' - 'stockHint' - 'secFlags' - 'paid' - 'paidAt' - 'paidBy' - 'printReq' - 'cancelReason' - 'cancelAt' - 'prevStatus' - 'keepLocal')
            || jsonb_build_object('no', v_no, 'phone', p_order->>'phone', 'name', v_name, 'total', v_total,
                                  'sub', v_sub, 'items', (select jsonb_agg(line || jsonb_build_object('sum', (line->>'price')::numeric * (line->>'qty')::integer) order by n)
                                    from jsonb_array_elements(v_items) with ordinality as items(line, n)),
                                  'status', 'received', 'statusAt', v_ms, 'at', v_ms, 'paid', false,
                                  'serverAt', v_now);
  IF v_biz_day IS NOT NULL THEN
    v_data := v_data || jsonb_build_object('deliveryDate',v_biz_day,'slot',v_biz_key,'slotLabel',v_biz_label,'eta',v_biz_label,'zone','business');
  END IF;
  if array_length(v_flags, 1) > 0 then v_data := v_data || jsonb_build_object('secFlags', to_jsonb(v_flags)); end if;
  perform set_config('huns.place_order', '1', true);   -- 아래 트리거가 '예전 화면 주문'으로 착각하지 않게
  begin
    insert into retail_orders(id, data, status, created_at, updated_at)
    values (v_no, v_data, 'received', v_now, v_now);
    if v_business_member.user_id is not null then
      insert into retail_private.business_invoices (order_id,company,registration,email,total,requested_at)
      values (v_no,v_business_member.company,v_business_member.registration,v_business_email,v_total,v_now);
    end if;

    -- 재고: 서버에 수량이 있는 상품만 서버 값에서 줄인다 (손님이 보낸 숫자는 쓰지 않는다)
    if v_patch <> '{}'::jsonb then
      v_catalog_updated_text := v_cat->>'updatedAt';
      v_catalog_updated_ms := case
        when v_catalog_updated_text ~ '^[0-9]{1,16}$'
          then v_catalog_updated_text::bigint
        when v_catalog_updated_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$'
          and pg_catalog.pg_input_is_valid(v_catalog_updated_text, 'timestamp with time zone')
          then (extract(epoch from v_catalog_updated_text::timestamptz) * 1000)::bigint
        else null
      end;
      if v_catalog_updated_ms is null and v_catalog_updated_text is not null then
        raise log 'place_order: invalid retail catalog updatedAt; using server time';
      end if;
      update app_state a
         set value = jsonb_set(
               jsonb_set(a.value, '{items}',
                 coalesce(a.value->'items', '{}'::jsonb) || (
                   select coalesce(jsonb_object_agg(k, coalesce(a.value->'items'->k, '{}'::jsonb) || jsonb_build_object('stock', v)), '{}'::jsonb)
                   from jsonb_each(v_patch) as p(k, v))),
               '{updatedAt}', to_jsonb(greatest(v_ms, coalesce(v_catalog_updated_ms + 1, v_ms)))),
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
  return jsonb_build_object('ok', true, 'code', 'ok', 'no', v_no, 'notified', v_notified, 'deliveryDate',v_biz_day,'slot',v_biz_key,'slotLabel',v_biz_label, 'flags', to_jsonb(v_flags));
end $_$;


ALTER FUNCTION "public"."place_business_order"("p_order" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."place_order"("p_order" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $_$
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
  v_catalog_updated_text text;
  v_catalog_updated_ms bigint;
  v_patch  jsonb := '{}'::jsonb;
  it       jsonb;
  v_q      int;
  v_p      bigint;
  v_cp     numeric;
  v_price_at timestamptz;
  v_st     numeric;
  v_notified boolean := false;
  v_hadong_qty bigint;
  v_seogwipo_new bigint;
  v_seogwipo_past bigint;
  v_biz_day date;
  v_biz_key text;
  v_biz_label text;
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
    when v_sub is null or v_sub < 0 or v_total is null or v_total < 0 or v_total > 10000000 then '금액 오류'
    when coalesce(p_order->>'mode', '') not in ('delivery', 'pickup') then '주문 방식 오류'
  end;
  if v_reason is null then
    for it in select * from jsonb_array_elements(v_items) loop
      begin
        v_q := (it->>'qty')::int;
        v_p := round((it->>'price')::numeric);
      exception when others then v_q := null;
      end;
      if v_q is null or v_q < 1 or v_q > 999 or v_p is null or v_p < 0 or v_p > 10000000 or coalesce(it->>'pid', '') = '' then
        v_reason := '상품 수량·가격 오류'; exit;
      end if;
      v_sum := v_sum + v_q * v_p;
    end loop;
  end if;
  if v_reason is null and (v_sum <> v_sub or v_total <> v_sub) then
    v_reason := '금액 오류';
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
        'deliveryDate', v_exist->>'deliveryDate', 'slot', v_exist->>'slot', 'slotLabel', v_exist->>'slotLabel',
        'notified', s.notify_topic is not null and s.notify_topic ~ '^[A-Za-z0-9_-]{8,64}$'
                    and to_regproc('net.http_post') is not null);
    end if;
    perform sec_log('fail', '주문번호 충돌', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
    return jsonb_build_object('ok', false, 'code', 'conflict', 'msg', '주문번호가 겹쳤어요. 다시 눌러 주세요.');
  end if;


  -- Check configured names for new orders only, after idempotent retry.
  if exists (select 1 from retail_private.retail_order_blocked_names b where b.name = v_name) then
    return jsonb_build_object('ok', false, 'code', 'blocked', 'msg', '죄송해요, 이 주문은 온라인으로 접수할 수 없어요.');
  end if;

  -- One Hadong event set per normalized phone, including already accepted event orders.
  -- The order's normal per-phone lock is already held; retries have already returned.
  SELECT coalesce(sum((e->>'qty')::int),0)
    INTO v_hadong_qty
    FROM jsonb_array_elements(v_items) AS e
    WHERE e->>'pid' = 'strawberry-hadong-3x4-2pack-1206';
  IF v_hadong_qty > 0 AND
    (v_hadong_qty > 1 OR EXISTS (
      SELECT 1 FROM public.retail_orders AS ro
       WHERE ro.created_at >= timestamptz '2026-12-05 21:00:00+09'
         AND ro.status NOT IN ('canceled','cancelled')
         AND public.sec_digits(ro.data->>'phone') = v_phone
         AND (ro.data->'items') @> '[{"pid":"strawberry-hadong-3x4-2pack-1206"}]'::jsonb
    )) THEN
    RETURN jsonb_build_object('ok',false,'code','hadong_one_set','msg',
      '하동딸기 2팩 10,000원 특가는 휴대폰 번호당 1세트만 주문할 수 있어요. 장바구니의 수량을 확인해 주세요.');
  END IF;


  -- 5 kg Seogwipo 2L: at most two boxes per normalized phone during this listing.
  -- Existing order retries return above; the existing per-phone lock serializes distinct orders.
  SELECT coalesce(sum((e->>'qty')::int), 0) INTO v_seogwipo_new
    FROM jsonb_array_elements(v_items) AS e WHERE e->>'pid' = 'tangerine-seogwipo-2l-1206';
  IF v_seogwipo_new > 0 THEN
    SELECT coalesce(sum(CASE WHEN (e->>'qty') ~ '^[0-9]{1,3}$' THEN (e->>'qty')::int ELSE 0 END), 0)
      INTO v_seogwipo_past
      FROM public.retail_orders AS ro
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(ro.data->'items')='array' THEN ro.data->'items' ELSE '[]'::jsonb END) AS e
      WHERE ro.created_at >= timestamptz '2026-12-06 20:00:00+09'
        AND ro.status NOT IN ('canceled','cancelled')
        AND public.sec_digits(ro.data->>'phone') = v_phone
        AND (ro.data->'items') @> '[{"pid":"tangerine-seogwipo-2l-1206"}]'::jsonb
        AND e->>'pid' = 'tangerine-seogwipo-2l-1206';
    IF v_seogwipo_new + v_seogwipo_past > 2 THEN
      RETURN jsonb_build_object('ok',false,'code','seogwipo_2l_limit','msg','서귀포 감귤 B급 2L는 휴대폰 번호당 2박스까지만 주문할 수 있어요.');
    END IF;
  END IF;

  -- Chungju strawberry two-pack promotion limit; the per-phone lock is already held.
  if v_now < timestamptz '2026-12-09 00:00:00+09'
     and v_now >= timestamptz '2026-12-07 00:00:00+09'
     and v_items @> '[{"pid":"strawberry-chungju-4x6-1203"}]'::jsonb then
    if (select coalesce(sum((e->>'qty')::int),0)
        from jsonb_array_elements(v_items) as e
        where e->>'pid' = 'strawberry-chungju-4x6-1203')
       + (select coalesce(sum(case when e->>'qty' ~ '^[0-9]{1,3}$' then (e->>'qty')::int else 0 end),0)
          from public.retail_orders ro
          cross join lateral jsonb_array_elements(case when jsonb_typeof(ro.data->'items')='array' then ro.data->'items' else '[]'::jsonb end) as e
          where ro.created_at >= timestamptz '2026-12-07 00:00:00+09'
            and ro.status not in ('canceled','cancelled')
            and public.sec_digits(ro.data->>'phone') = v_phone
            and ro.data->'items' @> '[{"pid":"strawberry-chungju-4x6-1203"}]'::jsonb
            and e->>'pid' = 'strawberry-chungju-4x6-1203'
            and e->>'price' = '6000') > 2 then
      return jsonb_build_object('ok',false,'code','chungju_two_pack_limit','msg','충주 1단 딸기 행사는 휴대폰 번호당 최대 2팩까지 주문할 수 있어요.');
    end if;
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

  if p_order->>'mode' = 'delivery' and (clock_timestamp() at time zone 'Asia/Seoul')::date = date '2026-12-08' and (clock_timestamp() at time zone 'Asia/Seoul')::time < time '21:00' then
    perform sec_log('blocked', '배달 주문 폭주로 접수 마감', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
    return jsonb_build_object('ok', false, 'code', 'delivery_closed', 'msg', '배달 주문 폭주로 오늘 배달 접수를 마감했어요. 매장 픽업은 가능합니다.');
  end if;

  IF p_order->>'mode' = 'delivery' AND
    (p_order->>'zone' = 'business' OR normalize(coalesce(p_order->>'addr',''), NFKC) ~ '(기업도시|신지정로|가곡로|샘마루길|능마루길)') THEN
    v_biz_day := retail_private.business_delivery_date(v_now AT TIME ZONE 'Asia/Seoul');
    IF v_biz_day IS NULL THEN
      RETURN jsonb_build_object('ok',false,'code','business_schedule','msg','지금은 기업도시 배달 주문을 받지 않아요. 배달 안내를 확인해 주세요.');
    END IF;
    IF v_biz_day::text IS DISTINCT FROM p_order->>'deliveryDate' OR p_order->>'zone' IS DISTINCT FROM 'business' THEN
      RETURN jsonb_build_object('ok',false,'code','business_schedule','msg','기업도시 배달 일정을 확인해 주세요. 날짜가 바뀌었거나 화면이 오래 열려 있었다면 새로고침 후 이용해 주세요.');
    END IF;
    IF v_total < 50000 THEN
      RETURN jsonb_build_object('ok',false,'code','business_schedule','msg','기업도시 배달은 50,000원부터 가능합니다.');
    END IF;
    v_biz_key := CASE WHEN v_biz_day = (v_now AT TIME ZONE 'Asia/Seoul')::date THEN 'business_today_pm' ELSE 'business_next_pm' END;
    v_biz_label := to_char(v_biz_day,'FMMM/FMDD') || '(' || substr('일월화수목금토', extract(dow from v_biz_day)::int + 1,1) || ') 오후 · 기업도시';
  END IF;

  -- 4-5. 금액·가격·재고 점검 (1단계: 막지 않고 '의심' 표시만)
  select value into v_cat from public.app_state where key = 'retail_catalog' for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'error', 'msg', '상품 정보를 확인할 수 없어요.');
  end if;
  v_price_at := clock_timestamp();
  -- The catalog row is locked; validate against the same snapshot used for stock.
  for it in select value from jsonb_array_elements(v_items) loop
    if coalesce(it->>'oi', '') !~ '^[0-9]{0,6}$' then
      v_cp := null;
    else
      v_cp := retail_private.line_price(it->>'pid', nullif(it->>'oi', '')::integer,
        p_order->>'mode', v_cat->'items'->(it->>'pid'), v_price_at);
    end if;
    if v_cp is null or (it->>'price')::numeric <> v_cp then
      perform sec_log('fail', '상품 가격 또는 판매 조건 변경', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'price_changed', 'msg', '상품 가격이나 판매 조건이 바뀌었어요. 장바구니를 확인해 주세요.');
    end if;
  end loop;

  if p_order->>'mode' = 'pickup' and v_total < 20000 then
    return jsonb_build_object('ok', false, 'code', 'pickup_minimum', 'msg',
      '온라인 포장은 20,000원부터 가능해요. 그 미만은 매장에 오셔서 바로 구매하실 수 있어요.');
  end if;

  -- Lock the catalog before reading stock. Aggregate quantities across options.
  for it in
    select jsonb_build_object('pid', e->>'pid', 'qty', sum((e->>'qty')::int))
    from jsonb_array_elements(v_items) e
    group by e->>'pid'
  loop
    v_st := null;
    if jsonb_typeof(v_cat->'items'->(it->>'pid')->'stock') = 'number' then
      v_st := (v_cat->'items'->(it->>'pid')->>'stock')::numeric;
    end if;
    if v_cat->'items'->(it->>'pid')->'soldout' = 'true'::jsonb
       or (v_st is not null and (it->>'qty')::int > v_st) then
      perform sec_log('fail', '재고 부족', v_no, v_name, v_phone, v_ip, v_ua, v_total, v_sig);
      return jsonb_build_object('ok', false, 'code', 'stock_short', 'msg', '품절되었거나 남은 수량이 부족해요. 장바구니를 확인해 주세요.');
    end if;
    if v_st is not null then
      v_patch := v_patch || jsonb_build_object(it->>'pid', v_st - (it->>'qty')::int);
    end if;
  end loop;

  -- 4-6. 주문 저장 — 입금·상태·시각은 서버가 정한다. 실패해도 위의 기록은 남도록 이 부분만 따로 되돌린다.
  v_data := (p_order - 'stockHint' - 'secFlags' - 'paid' - 'paidAt' - 'paidBy' - 'printReq' - 'cancelReason' - 'cancelAt' - 'prevStatus' - 'keepLocal')
            || jsonb_build_object('no', v_no, 'phone', p_order->>'phone', 'name', v_name, 'total', v_total,
                                  'sub', v_sub, 'items', (select jsonb_agg(line || jsonb_build_object('sum', (line->>'price')::numeric * (line->>'qty')::integer) order by n)
                                    from jsonb_array_elements(v_items) with ordinality as items(line, n)),
                                  'status', 'received', 'statusAt', v_ms, 'at', v_ms, 'paid', false,
                                  'serverAt', v_now);
  IF v_biz_day IS NOT NULL THEN
    v_data := v_data || jsonb_build_object('deliveryDate',v_biz_day,'slot',v_biz_key,'slotLabel',v_biz_label,'eta',v_biz_label,'zone','business');
  END IF;
  if array_length(v_flags, 1) > 0 then v_data := v_data || jsonb_build_object('secFlags', to_jsonb(v_flags)); end if;
  perform set_config('huns.place_order', '1', true);   -- 아래 트리거가 '예전 화면 주문'으로 착각하지 않게
  begin
    insert into retail_orders(id, data, status, created_at, updated_at)
    values (v_no, v_data, 'received', v_now, v_now);
    -- 재고: 서버에 수량이 있는 상품만 서버 값에서 줄인다 (손님이 보낸 숫자는 쓰지 않는다)
    if v_patch <> '{}'::jsonb then
      v_catalog_updated_text := v_cat->>'updatedAt';
      v_catalog_updated_ms := case
        when v_catalog_updated_text ~ '^[0-9]{1,16}$'
          then v_catalog_updated_text::bigint
        when v_catalog_updated_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$'
          and pg_catalog.pg_input_is_valid(v_catalog_updated_text, 'timestamp with time zone')
          then (extract(epoch from v_catalog_updated_text::timestamptz) * 1000)::bigint
        else null
      end;
      if v_catalog_updated_ms is null and v_catalog_updated_text is not null then
        raise log 'place_order: invalid retail catalog updatedAt; using server time';
      end if;
      update app_state a
         set value = jsonb_set(
               jsonb_set(a.value, '{items}',
                 coalesce(a.value->'items', '{}'::jsonb) || (
                   select coalesce(jsonb_object_agg(k, coalesce(a.value->'items'->k, '{}'::jsonb) || jsonb_build_object('stock', v)), '{}'::jsonb)
                   from jsonb_each(v_patch) as p(k, v))),
               '{updatedAt}', to_jsonb(greatest(v_ms, coalesce(v_catalog_updated_ms + 1, v_ms)))),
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
  return jsonb_build_object('ok', true, 'code', 'ok', 'no', v_no, 'notified', v_notified, 'deliveryDate',v_biz_day,'slot',v_biz_key,'slotLabel',v_biz_label, 'flags', to_jsonb(v_flags));
end $_$;


ALTER FUNCTION "public"."place_order"("p_order" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_begin_send"("p_id" bigint) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare r push_sends;
begin
  perform push_require_admin();
  update push_sends set status = 'sending', started_at = now()
   where id = p_id and status = 'queued' returning * into r;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_queued'); end if;
  return jsonb_build_object('ok', true, 'send', to_jsonb(r));
end $$;


ALTER FUNCTION "public"."push_begin_send"("p_id" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_cancel_send"("p_id" bigint) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  perform push_require_admin();
  update push_sends set status = 'canceled', finished_at = now() where id = p_id and status in ('queued', 'scheduled');
  return jsonb_build_object('ok', found);
end $$;


ALTER FUNCTION "public"."push_cancel_send"("p_id" bigint) OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."push_sends" (
    "id" bigint NOT NULL,
    "channel" "text" DEFAULT 'webpush'::"text" NOT NULL,
    "kind" "text" DEFAULT 'ad'::"text" NOT NULL,
    "target" "text" DEFAULT 'all'::"text" NOT NULL,
    "title" "text" NOT NULL,
    "body" "text" NOT NULL,
    "url" "text" DEFAULT '/'::"text" NOT NULL,
    "status" "text" DEFAULT 'queued'::"text" NOT NULL,
    "scheduled_at" timestamp with time zone,
    "created_by" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "total" integer DEFAULT 0 NOT NULL,
    "success" integer DEFAULT 0 NOT NULL,
    "fail" integer DEFAULT 0 NOT NULL,
    "clicks" integer DEFAULT 0 NOT NULL,
    "error" "text",
    CONSTRAINT "push_sends_body_check" CHECK ((("length"("body") >= 1) AND ("length"("body") <= 300))),
    CONSTRAINT "push_sends_channel_check" CHECK (("channel" = 'webpush'::"text")),
    CONSTRAINT "push_sends_kind_check" CHECK (("kind" = ANY (ARRAY['ad'::"text", 'info'::"text"]))),
    CONSTRAINT "push_sends_status_check" CHECK (("status" = ANY (ARRAY['queued'::"text", 'scheduled'::"text", 'sending'::"text", 'done'::"text", 'canceled'::"text", 'failed'::"text"]))),
    CONSTRAINT "push_sends_target_check" CHECK (("target" = ANY (ARRAY['all'::"text", 'test'::"text"]))),
    CONSTRAINT "push_sends_title_check" CHECK ((("length"("title") >= 1) AND ("length"("title") <= 80)))
);


ALTER TABLE "public"."push_sends" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_claim_due"() RETURNS SETOF "public"."push_sends"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  update push_sends set status = 'failed', finished_at = now(), error = '야간 광고 제한 시간'
   where status = 'scheduled' and scheduled_at <= now() and kind = 'ad' and target = 'all' and push_is_night(now());
  return query
    update push_sends set status = 'sending', started_at = now()
     where id in (select id from push_sends where status = 'scheduled' and scheduled_at <= now()
                   order by scheduled_at for update skip locked limit 5)
    returning *;
end $$;


ALTER FUNCTION "public"."push_claim_due"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_clean_url"("p" "text") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    AS $_$
  select case when coalesce(p, '') = '' then '/'
              when p ~ '^/[A-Za-z0-9._~!$&''()*+,;=:@%/?#-]*$' and p !~ '^//' then p
              else '/' end
$_$;


ALTER FUNCTION "public"."push_clean_url"("p" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_cleanup"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare n int;
begin
  delete from push_subscriptions where not active and coalesce(unsubscribed_at, last_seen_at) < now() - interval '30 days';
  get diagnostics n = row_count;
  delete from push_deliveries where at < now() - interval '90 days';
  delete from push_consent_log where at < now() - interval '3 years';   -- 개인정보처리방침: 동의·해지 기록 3년 보관
  return n;
end $$;


ALTER FUNCTION "public"."push_cleanup"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_click"("p_send" bigint, "p_endpoint" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_sub uuid;
begin
  select id into v_sub from push_subscriptions where endpoint = p_endpoint;
  if v_sub is null then return; end if;
  update push_deliveries set clicked_at = now()
   where send_id = p_send and subscription_id = v_sub and clicked_at is null;
  if found then update push_sends set clicks = clicks + 1 where id = p_send; end if;
  update push_subscriptions set last_seen_at = now() where id = v_sub;
end $$;


ALTER FUNCTION "public"."push_click"("p_send" bigint, "p_endpoint" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_create_send"("p_title" "text", "p_body" "text", "p_url" "text", "p_kind" "text", "p_target" "text", "p_scheduled_at" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_force" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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


ALTER FUNCTION "public"."push_create_send"("p_title" "text", "p_body" "text", "p_url" "text", "p_kind" "text", "p_target" "text", "p_scheduled_at" timestamp with time zone, "p_force" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_cron_tick"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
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
end $_$;


ALTER FUNCTION "public"."push_cron_tick"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_finish"("p_send" bigint, "p_error" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  update push_sends d set
    status = case when p_error is null then 'done' else 'failed' end, finished_at = now(), error = left(p_error, 300),
    total = (select count(*) from push_deliveries x where x.send_id = d.id),
    success = (select count(*) from push_deliveries x where x.send_id = d.id and x.status = 'ok'),
    fail = (select count(*) from push_deliveries x where x.send_id = d.id and x.status <> 'ok')
  where d.id = p_send
$$;


ALTER FUNCTION "public"."push_finish"("p_send" bigint, "p_error" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_is_night"("p_at" timestamp with time zone) RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select case when c.night_from > c.night_to
              then extract(hour from p_at at time zone 'Asia/Seoul') >= c.night_from
                or extract(hour from p_at at time zone 'Asia/Seoul') <  c.night_to
              else extract(hour from p_at at time zone 'Asia/Seoul') >= c.night_from
               and extract(hour from p_at at time zone 'Asia/Seoul') <  c.night_to end
  from push_config c where c.id = 1
$$;


ALTER FUNCTION "public"."push_is_night"("p_at" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_public_key"() RETURNS "text"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select vapid_public_key from push_config where id = 1
$$;


ALTER FUNCTION "public"."push_public_key"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_record"("p_send" bigint, "p_results" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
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


ALTER FUNCTION "public"."push_record"("p_send" bigint, "p_results" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_register_test_device"("p_endpoint" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare who text := push_require_admin();
begin
  update push_subscriptions set is_admin_test = true, admin_email = who, active = true where endpoint = p_endpoint;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_subscribed'); end if;
  return jsonb_build_object('ok', true);
end $$;


ALTER FUNCTION "public"."push_register_test_device"("p_endpoint" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_require_admin"() RETURNS "text"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if public.app_role() is distinct from 'admin' then
    raise exception '사장님 계정만 할 수 있어요' using errcode = '42501';
  end if;
  return lower(auth.jwt()->>'email');
end $$;


ALTER FUNCTION "public"."push_require_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_stats"() RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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


ALTER FUNCTION "public"."push_stats"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_subscribe"("p" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $_$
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
end $_$;


ALTER FUNCTION "public"."push_subscribe"("p" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_targets"("p_send" bigint) RETURNS TABLE("id" "uuid", "endpoint" "text", "p256dh" "text", "auth" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select s.id, s.endpoint, s.p256dh, s.auth
  from push_subscriptions s, push_sends d
  where d.id = p_send and s.active
    and (case when d.target = 'test' then s.is_admin_test else not s.is_admin_test and (d.kind <> 'ad' or s.consent_ad) end)
    and not exists (select 1 from push_deliveries x where x.send_id = d.id and x.subscription_id = s.id)
$$;


ALTER FUNCTION "public"."push_targets"("p_send" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."push_unsubscribe"("p_endpoint" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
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


ALTER FUNCTION "public"."push_unsubscribe"("p_endpoint" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_claim_account_v2"("p_id" "text", "p_code" "text", "p_bank" "text", "p_account" "text", "p_holder" "text") RETURNS "jsonb"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$ select claim_guardian.submit_account(p_id,p_code,p_bank,p_account,p_holder) $$;


ALTER FUNCTION "public"."retail_claim_account_v2"("p_id" "text", "p_code" "text", "p_bank" "text", "p_account" "text", "p_holder" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_claim_admin_list_v2"() RETURNS "jsonb"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$ select claim_guardian.admin_list() $$;


ALTER FUNCTION "public"."retail_claim_admin_list_v2"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_claim_admin_reveal_v2"("p_id" "text") RETURNS "jsonb"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$ select claim_guardian.reveal_account(p_id) $$;


ALTER FUNCTION "public"."retail_claim_admin_reveal_v2"("p_id" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_claim_admin_review_v2"("p_id" "text", "p_action" "text", "p_verified" boolean, "p_won" integer) RETURNS "jsonb"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$ select claim_guardian.admin_review(p_id,p_action,p_verified,p_won) $$;


ALTER FUNCTION "public"."retail_claim_admin_review_v2"("p_id" "text", "p_action" "text", "p_verified" boolean, "p_won" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_claim_receipt_v2"("p_id" "text", "p_proof" "text") RETURNS "jsonb"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$ select claim_guardian.customer_status(p_id,p_proof) $$;


ALTER FUNCTION "public"."retail_claim_receipt_v2"("p_id" "text", "p_proof" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_claim_submit_v2"("p_id" "text", "p_proof" "text", "p_payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$ select claim_guardian.submit(p_id,p_proof,p_payload) $$;


ALTER FUNCTION "public"."retail_claim_submit_v2"("p_id" "text", "p_proof" "text", "p_payload" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_inquiry_admin_list"("p_include_messages" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is null or not public.sec_is_admin() then
    raise exception 'inquiry_admin_required' using errcode='42501';
  end if;
  return jsonb_build_object(
    'pending', (select count(*) from retail_private.retail_inquiries where reply is null and created_at >= now()-interval '30 days'),
    'items', case when p_include_messages then (select coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'category',category,'orderNo',order_no,'message',message,
      'createdAt',created_at,'reply',reply,'repliedAt',replied_at
    ) order by (reply is not null), created_at desc),'[]'::jsonb) from (
      select id,category,order_no,message,created_at,reply,replied_at from retail_private.retail_inquiries
      where created_at >= now()-interval '30 days'
      order by (reply is not null),created_at desc limit 100
    ) q) else '[]'::jsonb end);
end $$;


ALTER FUNCTION "public"."retail_inquiry_admin_list"("p_include_messages" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_inquiry_admin_reply"("p_id" "uuid", "p_reply" "text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is null or not public.sec_is_admin() then
    raise exception 'inquiry_admin_required' using errcode='42501';
  end if;
  if coalesce(char_length(btrim(p_reply)),0) not between 3 and 1000 then
    raise exception 'invalid_inquiry_reply' using errcode='22023';
  end if;
  update retail_private.retail_inquiries set reply=btrim(p_reply),replied_at=now()
   where id=p_id and reply is null and created_at >= now()-interval '30 days';
  return found;
end $$;


ALTER FUNCTION "public"."retail_inquiry_admin_reply"("p_id" "uuid", "p_reply" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_inquiry_create"("p_token" "text", "p_category" "text", "p_message" "text", "p_order" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare h bytea; r retail_private.retail_inquiries%rowtype;
begin
  if coalesce(p_token,'') !~ '^[a-f0-9]{64}$' or
     p_category is null or p_category not in ('delivery','change','pickup','item','other') or
     coalesce(char_length(btrim(p_message)),0) not between 3 and 600 or
     (p_order is not null and p_order !~ '^HN[0-9]{8}-[0-9]{6}$') then
    raise exception 'invalid_inquiry' using errcode='22023';
  end if;
  h := pg_catalog.sha256(pg_catalog.convert_to(p_token,'UTF8'));
  perform pg_catalog.pg_advisory_xact_lock(20261208,187);
  select * into r from retail_private.retail_inquiries where secret_hash=h;
  if found then return jsonb_build_object('id',r.id,'createdAt',r.created_at); end if;
  if (select count(*) from retail_private.retail_inquiries where created_at > now()-interval '1 minute') >= 12 or
     (select count(*) from retail_private.retail_inquiries where created_at > now()-interval '1 hour') >= 90 then
    raise exception 'inquiry_busy' using errcode='P0001';
  end if;
  insert into retail_private.retail_inquiries(secret_hash,category,message,order_no)
    values(h,p_category,btrim(p_message),p_order) returning * into r;
  return jsonb_build_object('id',r.id,'createdAt',r.created_at);
end $_$;


ALTER FUNCTION "public"."retail_inquiry_create"("p_token" "text", "p_category" "text", "p_message" "text", "p_order" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_inquiry_read"("p_token" "text") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
  select jsonb_build_object(
    'id',id,'category',category,'message',message,'createdAt',created_at,
    'reply',reply,'repliedAt',replied_at
  ) from retail_private.retail_inquiries
  where p_token ~ '^[a-f0-9]{64}$'
    and secret_hash=pg_catalog.sha256(pg_catalog.convert_to(p_token,'UTF8'))
    and created_at >= now()-interval '30 days';
$_$;


ALTER FUNCTION "public"."retail_inquiry_read"("p_token" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_parcel_catalog_v2"() RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
 select jsonb_build_object('enabled',coalesce(s.enabled,false),'offers',jsonb_build_array(
  public.retail_parcel_offer_v1(),
  jsonb_build_object('sku','goldkiwi-9kg-parcel-1211','item','골드키위 9kg','quantity',1,'price',25000,'freight',4500,'total',29500,
   'enabled',coalesce(s.enabled and s.nine_enabled,false),'available',
   coalesce(s.enabled and s.nine_enabled and hoonie_parcel_private.nine_stock_v2(a.value)>0
    and not hoonie_parcel_private.maintenance_v1()
    and (select count(*) from hoonie_parcel_private.orders where status='received')<5,false))
 ))
 from (select true as id) k left join hoonie_parcel_private.settings s using (id)
 left join public.app_state a on a.key='retail_catalog';
$$;


ALTER FUNCTION "public"."retail_parcel_catalog_v2"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_parcel_offer_v1"() RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
 select jsonb_build_object('enabled',coalesce(s.enabled,false),'available',
  coalesce(s.enabled and hoonie_parcel_private.stock_v1(a.value)>0
  and hoonie_parcel_private.valid_price_v1(a.value)
  and not hoonie_parcel_private.maintenance_v1()
  and (select count(*) from hoonie_parcel_private.orders where status='received')<5,false),
  'item','국내산 골드키위 3kg','sku','goldkiwi-local-3kg-1211','quantity',1,'price',8500,'freight',4500,'total',13000)
 from (select true as id) k left join hoonie_parcel_private.settings s using (id)
 left join public.app_state a on a.key='retail_catalog';
$$;


ALTER FUNCTION "public"."retail_parcel_offer_v1"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_parcel_request_v1"("p_request" "uuid", "p_name" "text", "p_phone" "text", "p_postal" "text", "p_address" "text", "p_mainland" boolean, "p_consented" boolean, "p_total" integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
 v_name text; v_phone text; v_postal text; v_addr text; v_doc jsonb; v_stock integer; v_open boolean;
 v_old hoonie_parcel_private.orders%rowtype; v_id uuid;
begin
 if p_request is null or p_request='00000000-0000-0000-0000-000000000000' or
 p_mainland is distinct from true or p_consented is distinct from true or p_total is distinct from 13000 or coalesce(char_length(p_name),0)>35
 or coalesce(char_length(p_phone),0)>20 or coalesce(char_length(p_postal),0)>5 or coalesce(char_length(p_address),0)>150
 then return jsonb_build_object('ok',false,'code','invalid'); end if;
 v_name:=btrim(coalesce(p_name,''));v_phone:=regexp_replace(btrim(coalesce(p_phone,'')),'[ -]','','g');
 v_postal:=btrim(coalesce(p_postal,''));v_addr:=btrim(coalesce(p_address,''));
 if char_length(v_name)<1 or v_phone !~ '^0[0-9]{8,10}$' or v_postal !~ '^[0-9]{5}$' or
 char_length(v_addr)<6 or v_name ~ '[[:cntrl:]]' or v_addr ~ '[[:cntrl:]]' or v_postal ~ '^(63|402|231)' or v_addr ~ '(제주|울릉|백령)'
 then return jsonb_build_object('ok',false,'code','address'); end if;
 -- Early unchanged retry needs no write, including after the switch is closed.
 select * into v_old from hoonie_parcel_private.orders where request_key=p_request;
 if found then
   if v_old.sku<>'goldkiwi-local-3kg-1211' or (v_old.receiver,v_old.phone,v_old.postal,v_old.address) is distinct from (v_name,v_phone,v_postal,v_addr) then
     return jsonb_build_object('ok',false,'code','duplicate'); end if;
   if v_old.status='canceled' then return jsonb_build_object('ok',false,'code','canceled'); end if;
   return jsonb_build_object('ok',true,'id',v_old.id,'total',13000,'retry',true);
 end if;
 select enabled into v_open from hoonie_parcel_private.settings where id=true for share;
 if v_open is distinct from true or hoonie_parcel_private.maintenance_v1() then return jsonb_build_object('ok',false,'code','closed'); end if;
 select value into v_doc from public.app_state where key='retail_catalog' for update;
 if not found then return jsonb_build_object('ok',false,'code','closed'); end if;
 select * into v_old from hoonie_parcel_private.orders where request_key=p_request;
 if found then
   if v_old.sku<>'goldkiwi-local-3kg-1211' or (v_old.receiver,v_old.phone,v_old.postal,v_old.address) is distinct from (v_name,v_phone,v_postal,v_addr) then
     return jsonb_build_object('ok',false,'code','duplicate'); end if;
   if v_old.status='canceled' then return jsonb_build_object('ok',false,'code','canceled'); end if;
   return jsonb_build_object('ok',true,'id',v_old.id,'total',13000,'retry',true);
 end if;
 v_stock:=hoonie_parcel_private.stock_v1(v_doc);
 if v_stock is null or v_stock<1 or not hoonie_parcel_private.valid_price_v1(v_doc) then
   return jsonb_build_object('ok',false,'code','stock'); end if;
 if exists(select 1 from hoonie_parcel_private.orders where phone=v_phone and status<>'canceled' and created_at>now()-interval '1 day')
 then return jsonb_build_object('ok',false,'code','already'); end if;
 if (select count(*) from hoonie_parcel_private.orders where status='received')>=5 or
 (select count(*) from hoonie_parcel_private.orders where created_at>now()-interval '1 minute')>=4
 then return jsonb_build_object('ok',false,'code','busy'); end if;
 insert into hoonie_parcel_private.orders(request_key,receiver,phone,postal,address,item_price,freight)
 values(p_request,v_name,v_phone,v_postal,v_addr,8500,4500) returning id into v_id;
 perform hoonie_parcel_private.write_stock_v1(v_doc,v_stock-1);
 return jsonb_build_object('ok',true,'id',v_id,'total',13000);
end;
$_$;


ALTER FUNCTION "public"."retail_parcel_request_v1"("p_request" "uuid", "p_name" "text", "p_phone" "text", "p_postal" "text", "p_address" "text", "p_mainland" boolean, "p_consented" boolean, "p_total" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_parcel_request_v2"("p_sku" "text", "p_request" "uuid", "p_name" "text", "p_phone" "text", "p_postal" "text", "p_address" "text", "p_mainland" boolean, "p_consented" boolean, "p_total" integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
 v_name text; v_phone text; v_postal text; v_addr text; v_doc jsonb; v_stock integer; v_open boolean;
 v_old hoonie_parcel_private.orders%rowtype; v_id uuid;
begin
 if p_sku='goldkiwi-local-3kg-1211' then
   return public.retail_parcel_request_v1(p_request,p_name,p_phone,p_postal,p_address,p_mainland,p_consented,p_total);
 end if;
 if p_sku is distinct from 'goldkiwi-9kg-parcel-1211' then return jsonb_build_object('ok',false,'code','invalid'); end if;
 if p_request is null or p_request='00000000-0000-0000-0000-000000000000' or
 p_mainland is distinct from true or p_consented is distinct from true or p_total is distinct from 29500 or coalesce(char_length(p_name),0)>35
 or coalesce(char_length(p_phone),0)>20 or coalesce(char_length(p_postal),0)>5 or coalesce(char_length(p_address),0)>150
 then return jsonb_build_object('ok',false,'code','invalid'); end if;
 v_name:=btrim(coalesce(p_name,''));v_phone:=regexp_replace(btrim(coalesce(p_phone,'')),'[ -]','','g');
 v_postal:=btrim(coalesce(p_postal,''));v_addr:=btrim(coalesce(p_address,''));
 if char_length(v_name)<1 or v_phone !~ '^0[0-9]{8,10}$' or v_postal !~ '^[0-9]{5}$' or
 char_length(v_addr)<6 or v_name ~ '[[:cntrl:]]' or v_addr ~ '[[:cntrl:]]' or v_postal ~ '^(63|402|231)' or v_addr ~ '(제주|울릉|백령)'
 then return jsonb_build_object('ok',false,'code','address'); end if;
 -- Early unchanged retry needs no write, including after the switch is closed.
 select * into v_old from hoonie_parcel_private.orders where request_key=p_request;
 if found then
   if v_old.sku<>'goldkiwi-9kg-parcel-1211' or (v_old.receiver,v_old.phone,v_old.postal,v_old.address) is distinct from (v_name,v_phone,v_postal,v_addr) then
     return jsonb_build_object('ok',false,'code','duplicate'); end if;
   if v_old.status='canceled' then return jsonb_build_object('ok',false,'code','canceled'); end if;
   return jsonb_build_object('ok',true,'id',v_old.id,'total',29500,'retry',true);
 end if;
 select enabled and nine_enabled into v_open from hoonie_parcel_private.settings where id=true for share;
 if v_open is distinct from true or hoonie_parcel_private.maintenance_v1() then return jsonb_build_object('ok',false,'code','closed'); end if;
 select value into v_doc from public.app_state where key='retail_catalog' for update;
 if not found then return jsonb_build_object('ok',false,'code','closed'); end if;
 select * into v_old from hoonie_parcel_private.orders where request_key=p_request;
 if found then
   if v_old.sku<>'goldkiwi-9kg-parcel-1211' or (v_old.receiver,v_old.phone,v_old.postal,v_old.address) is distinct from (v_name,v_phone,v_postal,v_addr) then
     return jsonb_build_object('ok',false,'code','duplicate'); end if;
   if v_old.status='canceled' then return jsonb_build_object('ok',false,'code','canceled'); end if;
   return jsonb_build_object('ok',true,'id',v_old.id,'total',29500,'retry',true);
 end if;
 v_stock:=hoonie_parcel_private.nine_stock_v2(v_doc);
 if v_stock is null or v_stock<1 then
   return jsonb_build_object('ok',false,'code','stock'); end if;
 if exists(select 1 from hoonie_parcel_private.orders where phone=v_phone and status<>'canceled' and created_at>now()-interval '1 day')
 then return jsonb_build_object('ok',false,'code','already'); end if;
 if (select count(*) from hoonie_parcel_private.orders where status='received')>=5 or
 (select count(*) from hoonie_parcel_private.orders where created_at>now()-interval '1 minute')>=4
 then return jsonb_build_object('ok',false,'code','busy'); end if;
 insert into hoonie_parcel_private.orders(request_key,receiver,phone,postal,address,item_price,freight,sku)
 values(p_request,v_name,v_phone,v_postal,v_addr,25000,4500,'goldkiwi-9kg-parcel-1211') returning id into v_id;
 perform hoonie_parcel_private.write_nine_stock_v2(v_doc,v_stock-1);
 return jsonb_build_object('ok',true,'id',v_id,'total',29500);
end;
$_$;


ALTER FUNCTION "public"."retail_parcel_request_v2"("p_sku" "text", "p_request" "uuid", "p_name" "text", "p_phone" "text", "p_postal" "text", "p_address" "text", "p_mainland" boolean, "p_consented" boolean, "p_total" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_parcel_staff_v1"("p_action" "text", "p_order" "uuid" DEFAULT NULL::"uuid", "p_enabled" boolean DEFAULT NULL::boolean) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
 v_owner boolean; v_can_print boolean; v_doc jsonb; v_enabled boolean; v_stock integer;
 v_order hoonie_parcel_private.orders%rowtype; v_uid uuid:=auth.uid();
begin
 v_owner:=v_uid is not null and public.app_role()='admin';
 v_can_print:=v_owner or (v_uid is not null and public.app_role()='staff');
 if v_can_print is distinct from true then return jsonb_build_object('ok',false,'code','denied'); end if;
 if p_action='list' then
   select enabled into v_enabled from hoonie_parcel_private.settings where id=true;
   return jsonb_build_object('ok',true,'owner',v_owner,'enabled',v_enabled,'orders',(
     select coalesce(jsonb_agg(jsonb_build_object('id',id,'at',created_at,'status',status,'name',receiver) order by created_at desc),'[]'::jsonb)
     from (select id,created_at,status,receiver from hoonie_parcel_private.orders
        where sku='goldkiwi-local-3kg-1211' and (v_owner or status='packing') order by created_at desc limit 80) z
   ));
 end if;
 if p_action='toggle' and v_owner and p_enabled is not null then
   -- Take the same lock order as checkout.
   perform 1 from hoonie_parcel_private.settings where id=true for update;
   if p_enabled then
     select value into v_doc from public.app_state where key='retail_catalog' for share;
     if coalesce(hoonie_parcel_private.stock_v1(v_doc),0)<1 or not hoonie_parcel_private.valid_price_v1(v_doc) then
       return jsonb_build_object('ok',false,'code','stock'); end if;
   end if;
   update hoonie_parcel_private.settings set enabled=p_enabled where id=true;
   return jsonb_build_object('ok',true,'enabled',p_enabled);
 end if;
 if p_action='contact' and v_owner then
   select * into v_order from hoonie_parcel_private.orders where id=p_order and sku='goldkiwi-local-3kg-1211' and status in ('received','packing');
   if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
   return jsonb_build_object('ok',true,'name',v_order.receiver,'phone',v_order.phone);
 end if;
 if p_action='slip' then
   select * into v_order from hoonie_parcel_private.orders where id=p_order and sku='goldkiwi-local-3kg-1211' and status='packing';
   if not found then return jsonb_build_object('ok',false,'code','not_ready'); end if;
   return jsonb_build_object('ok',true,'mode','parcel','status','packing','name',v_order.receiver,'phone',v_order.phone,
      'postal',v_order.postal,'addr',v_order.address,'items',jsonb_build_array(jsonb_build_object('name','국내산 골드키위','unit','3kg · 1박스','packUnit','박스','qty',1)));
 end if;
 if not v_owner or p_action not in ('ready','cancel','sent') then
   return jsonb_build_object('ok',false,'code','denied'); end if;
 if p_action='cancel' then
   select value into v_doc from public.app_state where key='retail_catalog' for update;
   v_stock:=hoonie_parcel_private.stock_v1(v_doc);
   if v_stock is null then return jsonb_build_object('ok',false,'code','stock'); end if;
 end if;
 select * into v_order from hoonie_parcel_private.orders where id=p_order and sku='goldkiwi-local-3kg-1211' for update;
 if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
 if p_action='ready' and v_order.status='received' then
   update hoonie_parcel_private.orders set status='packing',handled_by=v_uid,handled_at=clock_timestamp() where id=p_order and sku='goldkiwi-local-3kg-1211';
 elsif p_action='sent' and v_order.status='packing' then
   update hoonie_parcel_private.orders set status='sent',handled_by=v_uid,handled_at=clock_timestamp() where id=p_order and sku='goldkiwi-local-3kg-1211';
 elsif p_action='cancel' and v_order.status='received' then
   update hoonie_parcel_private.orders set status='canceled',handled_by=v_uid,handled_at=clock_timestamp() where id=p_order and sku='goldkiwi-local-3kg-1211';
   perform hoonie_parcel_private.write_stock_v1(v_doc,v_stock+1);
 else return jsonb_build_object('ok',false,'code','state');
 end if;
 return jsonb_build_object('ok',true);
end;
$$;


ALTER FUNCTION "public"."retail_parcel_staff_v1"("p_action" "text", "p_order" "uuid", "p_enabled" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retail_parcel_staff_v2"("p_action" "text", "p_order" "uuid" DEFAULT NULL::"uuid", "p_enabled" boolean DEFAULT NULL::boolean) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
 v_owner boolean; v_can_print boolean; v_doc jsonb; v_enabled boolean; v_stock integer;
 v_order hoonie_parcel_private.orders%rowtype; v_uid uuid:=auth.uid();
begin
 v_owner:=v_uid is not null and public.app_role()='admin';
 v_can_print:=v_owner or (v_uid is not null and public.app_role()='staff');
 if v_can_print is distinct from true then return jsonb_build_object('ok',false,'code','denied'); end if;
 if p_action='list' then
   select enabled into v_enabled from hoonie_parcel_private.settings where id=true;
   return jsonb_build_object('ok',true,'owner',v_owner,'enabled',v_enabled,'orders',(
     select coalesce(jsonb_agg(jsonb_build_object('id',id,'at',created_at,'status',status,'name',receiver,'sku',sku) order by created_at desc),'[]'::jsonb)
     from (select id,created_at,status,receiver,sku from hoonie_parcel_private.orders
        where v_owner or status='packing' order by created_at desc limit 80) z
   ));
 end if;
 if p_action='toggle' and v_owner and p_enabled is not null then
   -- Take the same lock order as checkout.
   perform 1 from hoonie_parcel_private.settings where id=true for update;
   if p_enabled then
     select value into v_doc from public.app_state where key='retail_catalog' for share;
     if (coalesce(hoonie_parcel_private.stock_v1(v_doc),0)<1 or not hoonie_parcel_private.valid_price_v1(v_doc)) and not (coalesce(hoonie_parcel_private.nine_stock_v2(v_doc),0)>0 and exists(select 1 from hoonie_parcel_private.settings where id and nine_enabled)) then
       return jsonb_build_object('ok',false,'code','stock'); end if;
   end if;
   update hoonie_parcel_private.settings set enabled=p_enabled where id=true;
   return jsonb_build_object('ok',true,'enabled',p_enabled);
 end if;
 if p_action='contact' and v_owner then
   select * into v_order from hoonie_parcel_private.orders where id=p_order and status in ('received','packing');
   if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
   return jsonb_build_object('ok',true,'name',v_order.receiver,'phone',v_order.phone);
 end if;
 if p_action='slip' then
   select * into v_order from hoonie_parcel_private.orders where id=p_order and status='packing';
   if not found then return jsonb_build_object('ok',false,'code','not_ready'); end if;
   return jsonb_build_object('ok',true,'mode','parcel','status','packing','name',v_order.receiver,'phone',v_order.phone,
      'postal',v_order.postal,'addr',v_order.address,'items',jsonb_build_array(jsonb_build_object('name',case when v_order.sku='goldkiwi-9kg-parcel-1211' then '골드키위' else '국내산 골드키위' end,'unit',case when v_order.sku='goldkiwi-9kg-parcel-1211' then '9kg · 1박스' else '3kg · 1박스' end,'packUnit','박스','qty',1)));
 end if;
 if not v_owner or p_action not in ('ready','cancel','sent') then
   return jsonb_build_object('ok',false,'code','denied'); end if;
 if p_action='cancel' then
   select value into v_doc from public.app_state where key='retail_catalog' for update;
 end if;
 select * into v_order from hoonie_parcel_private.orders where id=p_order for update;
 if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
 if p_action='ready' and v_order.status='received' then
   update hoonie_parcel_private.orders set status='packing',handled_by=v_uid,handled_at=clock_timestamp() where id=p_order;
 elsif p_action='sent' and v_order.status='packing' then
   update hoonie_parcel_private.orders set status='sent',handled_by=v_uid,handled_at=clock_timestamp() where id=p_order;
 elsif p_action='cancel' and v_order.status='received' then
   if v_order.sku='goldkiwi-9kg-parcel-1211' then
     v_stock:=hoonie_parcel_private.nine_stock_v2(v_doc);
   else
     v_stock:=hoonie_parcel_private.stock_v1(v_doc);
   end if;
   if v_stock is null then return jsonb_build_object('ok',false,'code','stock'); end if;
   update hoonie_parcel_private.orders set status='canceled',handled_by=v_uid,handled_at=clock_timestamp() where id=p_order;
   if v_order.sku='goldkiwi-9kg-parcel-1211' then
     perform hoonie_parcel_private.write_nine_stock_v2(v_doc,v_stock+1);
   else
     perform hoonie_parcel_private.write_stock_v1(v_doc,v_stock+1);
   end if;
 else return jsonb_build_object('ok',false,'code','state');
 end if;
 return jsonb_build_object('ok',true);
end;
$$;


ALTER FUNCTION "public"."retail_parcel_staff_v2"("p_action" "text", "p_order" "uuid", "p_enabled" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_admin_block"("p_type" "text", "p_value" "text", "p_reason" "text" DEFAULT NULL::"text", "p_label" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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


ALTER FUNCTION "public"."sec_admin_block"("p_type" "text", "p_value" "text", "p_reason" "text", "p_label" "text") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."sec_settings" (
    "id" integer DEFAULT 1 NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "phone_gap_sec" integer DEFAULT 30 NOT NULL,
    "phone_max" integer DEFAULT 3 NOT NULL,
    "phone_window_min" integer DEFAULT 10 NOT NULL,
    "ip_max" integer DEFAULT 5 NOT NULL,
    "ip_window_min" integer DEFAULT 10 NOT NULL,
    "ip_mode" "text" DEFAULT 'log'::"text" NOT NULL,
    "dup_window_min" integer DEFAULT 10 NOT NULL,
    "price_mode" "text" DEFAULT 'flag'::"text" NOT NULL,
    "log_retention_days" integer DEFAULT 30 NOT NULL,
    "notify_topic" "text",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_by" "text",
    CONSTRAINT "sec_settings_dup_window_min_check" CHECK ((("dup_window_min" >= 0) AND ("dup_window_min" <= 1440))),
    CONSTRAINT "sec_settings_id_check" CHECK (("id" = 1)),
    CONSTRAINT "sec_settings_ip_max_check" CHECK ((("ip_max" >= 1) AND ("ip_max" <= 1000))),
    CONSTRAINT "sec_settings_ip_mode_check" CHECK (("ip_mode" = ANY (ARRAY['off'::"text", 'log'::"text", 'block'::"text"]))),
    CONSTRAINT "sec_settings_ip_window_min_check" CHECK ((("ip_window_min" >= 1) AND ("ip_window_min" <= 1440))),
    CONSTRAINT "sec_settings_log_retention_days_check" CHECK ((("log_retention_days" >= 7) AND ("log_retention_days" <= 365))),
    CONSTRAINT "sec_settings_phone_gap_sec_check" CHECK ((("phone_gap_sec" >= 0) AND ("phone_gap_sec" <= 3600))),
    CONSTRAINT "sec_settings_phone_max_check" CHECK ((("phone_max" >= 1) AND ("phone_max" <= 100))),
    CONSTRAINT "sec_settings_phone_window_min_check" CHECK ((("phone_window_min" >= 1) AND ("phone_window_min" <= 1440))),
    CONSTRAINT "sec_settings_price_mode_check" CHECK (("price_mode" = ANY (ARRAY['off'::"text", 'flag'::"text"])))
);


ALTER TABLE "public"."sec_settings" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_admin_set_settings"("p" "jsonb") RETURNS "public"."sec_settings"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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


ALTER FUNCTION "public"."sec_admin_set_settings"("p" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_admin_unblock"("p_type" "text", "p_value" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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


ALTER FUNCTION "public"."sec_admin_unblock"("p_type" "text", "p_value" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_client_ip"() RETURNS "text"
    LANGUAGE "plpgsql" STABLE
    AS $_$
declare h jsonb; v text; xff text[];
begin
  begin
    h := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then h := null;
  end;
  if h is null then return null; end if;
  v := nullif(trim(h->>'cf-connecting-ip'), '');
  if v is null then v := nullif(trim(split_part(h->>'sb-forwarded-for', ',', 1)), ''); end if;
  if v is null and nullif(h->>'x-forwarded-for', '') is not null then
    xff := string_to_array(h->>'x-forwarded-for', ',');
    v := nullif(trim(xff[array_length(xff, 1)]), '');
  end if;
  if v is null or v !~ '^[0-9a-fA-F:.]{3,64}$' then return null; end if;
  return v;
end $_$;


ALTER FUNCTION "public"."sec_client_ip"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_digits"("v" "text") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    AS $$
  select case when d like '82%' and length(d) >= 11 then '0' || substr(d, 3) else d end
  from (select regexp_replace(coalesce(v, ''), '[^0-9]', '', 'g') as d) x
$$;


ALTER FUNCTION "public"."sec_digits"("v" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_is_admin"() RETURNS boolean
    LANGUAGE "sql" STABLE
    AS $$ select coalesce(public.sec_role() = 'admin', false) $$;


ALTER FUNCTION "public"."sec_is_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_log"("p_result" "text", "p_reason" "text", "p_no" "text", "p_name" "text", "p_phone" "text", "p_ip" "text", "p_ua" "text", "p_amount" bigint, "p_sig" "text" DEFAULT NULL::"text", "p_flags" "text"[] DEFAULT '{}'::"text"[], "p_detail" "jsonb" DEFAULT NULL::"jsonb") RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  insert into order_security_log(kind, result, suspect, flags, reason, order_no, name, phone, ip, ua, amount, sig, detail)
  values ('order', p_result, coalesce(array_length(p_flags, 1), 0) > 0, coalesce(p_flags, '{}'), p_reason,
          left(p_no, 40), left(p_name, 40), left(p_phone, 20), p_ip, p_ua, p_amount, p_sig, p_detail)
$$;


ALTER FUNCTION "public"."sec_log"("p_result" "text", "p_reason" "text", "p_no" "text", "p_name" "text", "p_phone" "text", "p_ip" "text", "p_ua" "text", "p_amount" bigint, "p_sig" "text", "p_flags" "text"[], "p_detail" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_orders_audit"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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


ALTER FUNCTION "public"."sec_orders_audit"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_orders_legacy_insert"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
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


ALTER FUNCTION "public"."sec_orders_legacy_insert"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_orders_staff_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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


ALTER FUNCTION "public"."sec_orders_staff_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_phone_blocked"("p_digits" "text") RETURNS "text"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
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


ALTER FUNCTION "public"."sec_phone_blocked"("p_digits" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_phone_hash"("p_digits" "text") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
  select encode(digest('huns-retail-block-v1:' || p_digits, 'sha256'), 'hex')
$$;


ALTER FUNCTION "public"."sec_phone_hash"("p_digits" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_purge_logs"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare d int; n int;
begin
  select log_retention_days into d from sec_settings where id = 1;
  delete from order_security_log
   where (kind = 'order' and at < now() - make_interval(days => coalesce(d, 30)))
      or (kind <> 'order' and at < now() - interval '365 days');
  get diagnostics n = row_count;
  return n;
end $$;


ALTER FUNCTION "public"."sec_purge_logs"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_require_admin"() RETURNS "text"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if not public.sec_is_admin() then raise exception '사장님 계정만 할 수 있어요' using errcode = '42501'; end if;
  return lower(auth.jwt()->>'email');
end $$;


ALTER FUNCTION "public"."sec_require_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_role"() RETURNS "text"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$ select public.app_role() $$;


ALTER FUNCTION "public"."sec_role"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sec_user_agent"() RETURNS "text"
    LANGUAGE "plpgsql" STABLE
    AS $$
begin
  return left(nullif(current_setting('request.headers', true), '')::jsonb->>'user-agent', 300);
exception when others then return null;
end $$;


ALTER FUNCTION "public"."sec_user_agent"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."staff_catalog_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare k text; it jsonb; items_old jsonb; items_new jsonb; result jsonb := '{}'::jsonb;
begin
  if public.app_role() is distinct from 'staff' then return new; end if;
  if tg_op = 'INSERT' then
    if new.key = 'retail_catalog' and exists (select 1 from public.app_state where key = new.key) then return new; end if;
    raise exception 'staff cannot create app_state %', new.key;
  end if;
  if old.key <> 'retail_catalog' or new.key <> 'retail_catalog' then raise exception 'staff cannot write %', new.key; end if;
  items_old := coalesce(old.value->'items', '{}'::jsonb);
  items_new := coalesce(new.value->'items', '{}'::jsonb);
  for k in select jsonb_object_keys(items_old || items_new) loop
    it := coalesce(items_old->k, '{}'::jsonb) - 'soldout' - 'stock';
    if items_new ? k then
      if (items_new->k) ? 'soldout' then it := it || jsonb_build_object('soldout', items_new->k->'soldout'); end if;
      if (items_new->k) ? 'stock' then it := it || jsonb_build_object('stock', items_new->k->'stock'); end if;
    end if;
    if it <> '{}'::jsonb then result := result || jsonb_build_object(k, it); end if;
  end loop;
  new.value := (old.value - 'items') || jsonb_build_object('items', result, 'updatedAt', coalesce(new.value->'updatedAt', old.value->'updatedAt'));
  return new;
end $$;


ALTER FUNCTION "public"."staff_catalog_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."submit_retail_refund_claim"("p_claim" "jsonb", "p_account" "jsonb", "p_request_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql"
    SET "search_path" TO 'pg_catalog'
    AS $$
  select retail_claim_private.submit_claim(p_claim, p_account, p_request_id);
$$;


ALTER FUNCTION "public"."submit_retail_refund_claim"("p_claim" "jsonb", "p_account" "jsonb", "p_request_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."temp_delivery_pause_20261203"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$ begin if exists (select 1 from public.retail_orders where id = new.id) then return new; end if; if new.data->>'mode' = 'delivery' and (clock_timestamp() at time zone 'Asia/Seoul')::date = date '2026-12-08' and (clock_timestamp() at time zone 'Asia/Seoul')::time < time '21:00' then raise exception '배달 주문 폭주로 오늘 배달 접수를 마감했어요. 매장 픽업은 가능합니다.' using errcode = '42501'; end if; return new; end; $$;


ALTER FUNCTION "public"."temp_delivery_pause_20261203"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "retail_claim_private"."read_account"("p_claim_id" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'pg_catalog'
    AS $$
declare
  account jsonb;
begin
  if auth.uid() is null or public.app_role() is distinct from 'admin' then
    raise exception using errcode = '42501', message = '사장님 계정만 환불 계좌를 확인할 수 있어요.';
  end if;
  select jsonb_build_object('bank', a.bank, 'number', a.account_number, 'holder', a.holder)
    into account from retail_claim_private.refund_accounts a where a.claim_id = p_claim_id;
  return account;
end;
$$;


ALTER FUNCTION "retail_claim_private"."read_account"("p_claim_id" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "retail_claim_private"."submit_claim"("p_claim" "jsonb", "p_account" "jsonb", "p_request_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog'
    AS $_$
declare
  claim_number text := p_claim->>'no';
  bank_name text := btrim(p_account->>'bank');
  bank_number text := p_account->>'number';
  account_holder text := btrim(p_account->>'holder');
  photo_list jsonb := p_claim->'photos';
  received_at timestamptz := statement_timestamp();
  receipt jsonb;
begin
  if p_request_id is null or claim_number is null or claim_number !~ '^CL[0-9]{8}-[0-9]{6}$' then
    raise exception using errcode = '22023', message = '접수번호를 확인해 주세요.';
  end if;
  if coalesce(char_length(bank_name),0) not between 1 and 40
     or coalesce(bank_number,'') !~ '^[0-9]{6,24}$'
     or coalesce(char_length(account_holder),0) not between 1 and 60 then
    raise exception using errcode = '22023', message = '은행·계좌번호·예금주를 확인해 주세요.';
  end if;
  if jsonb_typeof(photo_list) is distinct from 'array' then
    raise exception using errcode = '22023', message = '사진을 한 장 이상 올려 주세요.';
  end if;
  if jsonb_array_length(photo_list) not between 1 and 3 or exists (
    select 1 from jsonb_array_elements_text(photo_list) as photo(value)
    where photo.value is null or char_length(photo.value) > 2000000
       or photo.value !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$'
  ) then
    raise exception using errcode = '22023', message = '사진은 최대 3장까지 올릴 수 있어요.';
  end if;
  if coalesce(btrim(p_claim->>'pid'),'') = '' or coalesce(btrim(p_claim->>'reason'),'') = ''
     or coalesce(btrim(p_claim->>'affectedQty'),'') = '' or coalesce(btrim(p_claim->>'name'),'') = ''
     or regexp_replace(coalesce(p_claim->>'phone',''), '[^0-9]', '', 'g') !~ '^[0-9]{9,11}$' then
    raise exception using errcode = '22023', message = '상품·수량·사유·연락처를 확인해 주세요.';
  end if;

  -- Bank details stay outside the claim JSON read and cached by existing admin screens.
  receipt := jsonb_build_object(
    'no', claim_number, 'at', floor(extract(epoch from received_at) * 1000)::bigint,
    'time', to_char(received_at at time zone 'Asia/Seoul', 'HH24:MI'),
    'pid', left(p_claim->>'pid',80), 'itemLabel', left(p_claim->>'itemLabel',160),
    'orderNo', left(p_claim->>'orderNo',40), 'reason', left(p_claim->>'reason',80),
    'affectedQty', left(btrim(p_claim->>'affectedQty'),40), 'memo', left(p_claim->>'memo',2000),
    'name', left(btrim(p_claim->>'name'),80), 'phone', left(btrim(p_claim->>'phone'),30),
    'photos', photo_list, 'status', 'checking'
  );
  insert into public.retail_claims(id, data, status, created_at)
  values (claim_number, receipt, 'checking', received_at)
  on conflict (id) do nothing;
  if found then
    insert into retail_claim_private.refund_accounts(claim_id, request_id, bank, account_number, holder)
    values (claim_number, p_request_id, bank_name, bank_number, account_holder);
  elsif not exists (
    select 1 from retail_claim_private.refund_accounts a
    where a.claim_id = claim_number and a.request_id = p_request_id
  ) then
    raise exception using errcode = '23505', message = '접수번호가 겹쳤어요. 다시 접수해 주세요.';
  end if;
  return jsonb_build_object('no', claim_number);
end;
$_$;


ALTER FUNCTION "retail_claim_private"."submit_claim"("p_claim" "jsonb", "p_account" "jsonb", "p_request_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "retail_private"."available"("item" "jsonb", "kst" timestamp without time zone, "sale_date" "date") RETURNS boolean
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select (not coalesce((item->>'startsOnSale')::boolean, false) or kst::date >= sale_date)
    and (not coalesce((item->>'endsOnSale')::boolean, false) or kst::date < sale_date)
    and not (coalesce(item->>'sundayHidden','false') = 'true' and extract(isodow from kst) = 7 and kst::time < time '21:00') and coalesce(kst::date >= (item->>'startsOnDate')::date, true)
    and coalesce(kst::date <= (item->>'endsOnDate')::date, true)
    and coalesce(kst < (item->>'availTo')::timestamp, true)
    and coalesce(kst >= (item->>'retailAvailableFrom')::timestamp, true)
    and not coalesce(kst >= (item->>'retailHiddenFrom')::timestamp and kst < (item->>'retailHiddenUntil')::timestamp, false)
$$;


ALTER FUNCTION "retail_private"."available"("item" "jsonb", "kst" timestamp without time zone, "sale_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "retail_private"."business_delivery_date"("p_kst" timestamp without time zone) RETURNS "date"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'pg_catalog'
    AS $$
  SELECT CASE
    WHEN extract(dow FROM p_kst) = 0 AND p_kst::time < time '21:00' THEN NULL
    WHEN extract(dow FROM p_kst) = 6 AND p_kst::time >= time '07:00' THEN NULL
    WHEN p_kst::time >= time '18:00' AND p_kst::time < time '21:00' THEN NULL
    WHEN p_kst::time >= time '07:00' THEN p_kst::date + 1
    ELSE p_kst::date
  END
$$;


ALTER FUNCTION "retail_private"."business_delivery_date"("p_kst" timestamp without time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "retail_private"."hoonie_migration_pause_new_orders"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'pg_catalog'
    AS $$
begin
 raise exception using errcode='P0001', message='서비스 점검 중입니다. 신규 배달·픽업 주문을 잠시 받지 않습니다.';
end;
$$;


ALTER FUNCTION "retail_private"."hoonie_migration_pause_new_orders"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "retail_private"."line_price"("product_id" "text", "option_index" integer, "mode" "text", "overrides" "jsonb", "ordered_at" timestamp with time zone) RETURNS numeric
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO ''
    AS $_$
declare
  p jsonb;
  o jsonb := coalesce(overrides, '{}'::jsonb);
  opt jsonb;
  clearance jsonb;
  sale date;
  revision text;
  delivery numeric;
  candidate jsonb;
  pickup numeric;
  kst timestamp := ordered_at at time zone 'Asia/Seoul';
begin
  select products->product_id, sale_date, price_revision into p, sale, revision
  from retail_private.price_catalog where singleton;
  if p is null or not retail_private.available(p, kst, sale) then return null; end if;
  if mode = 'delivery' and (p->'pickupOnly' = 'true'::jsonb or o->'pickupOnly' = 'true'::jsonb) then return null; end if;
  clearance := p->'clearance';
  if p ? 'opts' then
    if option_index is null or option_index < 0 then return null; end if;
    opt := p->'opts'->option_index;
    if opt is null or not retail_private.available(opt, kst, sale) then return null; end if;
    delivery := (opt->>'price')::numeric;
    candidate := o->'opts'->option_index;
    if o->>'priceRevision' = revision and jsonb_typeof(candidate) = 'number' and candidate::numeric > 0 then
      delivery := candidate::numeric;
    end if;
    candidate := o->'pickupOpts'->option_index;
  else
    if coalesce(option_index, 0) <> 0 then return null; end if;
    if kst >= (clearance->>'from')::timestamp and kst < (clearance->>'to')::timestamp then
      if mode = 'delivery' and clearance->'pickupOnly' = 'true'::jsonb then return null; end if;
      return (clearance->>'price')::numeric;
    end if;
    delivery := (p->>'price')::numeric;
    candidate := o->'price';
    if jsonb_typeof(candidate) = 'number' then
      if o->'priceExplicit' = 'true'::jsonb and candidate::numeric > 0 then
        delivery := candidate::numeric;
      elsif exists (select from jsonb_array_elements(coalesce(p->'supersede'->'was', '[]'::jsonb)) old(value) where old.value = candidate) then
        delivery := (p->'supersede'->>'price')::numeric;
      elsif o->>'priceRevision' = revision and candidate::numeric > 0 then
        delivery := candidate::numeric;
      end if;
    end if;
    candidate := o->'pickup';
  end if;
  if mode = 'pickup' and jsonb_typeof(candidate) in ('number','string')
     and (candidate #>> '{}') ~ '^[[:space:]]*[0-9]+([.][0-9]+)?[[:space:]]*$' then
    pickup := round((candidate #>> '{}')::numeric);
    if pickup > 0 and pickup < delivery then return pickup; end if;
  end if;
  return delivery;
end;
$_$;


ALTER FUNCTION "retail_private"."line_price"("product_id" "text", "option_index" integer, "mode" "text", "overrides" "jsonb", "ordered_at" timestamp with time zone) OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "claim_guardian"."accounts" (
    "claim_id" "text" NOT NULL,
    "code_hash" "bytea" NOT NULL,
    "code_expires" timestamp with time zone NOT NULL,
    "account_data" "bytea",
    "account_expires" timestamp with time zone,
    "last4" "text",
    "submitted_at" timestamp with time zone
);


ALTER TABLE "claim_guardian"."accounts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "claim_guardian"."audit" (
    "id" bigint NOT NULL,
    "claim_id" "text" NOT NULL,
    "owner_id" "uuid" NOT NULL,
    "action" "text" NOT NULL,
    "happened_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "claim_guardian"."audit" OWNER TO "postgres";


ALTER TABLE "claim_guardian"."audit" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "claim_guardian"."audit_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "claim_guardian"."receipts" (
    "claim_id" "text" NOT NULL,
    "receipt_hash" "bytea" NOT NULL,
    "payload_hash" "bytea" NOT NULL
);


ALTER TABLE "claim_guardian"."receipts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "claim_guardian"."reviews" (
    "claim_id" "text" NOT NULL,
    "outcome" "text" NOT NULL,
    "amount" integer,
    "order_id" "text",
    "product_id" "text",
    "changed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "reviews_amount_check" CHECK (("amount" > 0)),
    CONSTRAINT "reviews_outcome_check" CHECK (("outcome" = ANY (ARRAY['transfer_approved'::"text", 'transfer_recorded'::"text", 'other_recorded'::"text", 'rejected'::"text"])))
);


ALTER TABLE "claim_guardian"."reviews" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "claim_guardian"."settings" (
    "singleton" boolean DEFAULT true NOT NULL,
    "owner_id" "uuid" NOT NULL,
    CONSTRAINT "settings_singleton_check" CHECK ("singleton")
);


ALTER TABLE "claim_guardian"."settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "hoonie_parcel_private"."orders" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "request_key" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "status" "text" DEFAULT 'received'::"text" NOT NULL,
    "receiver" "text" NOT NULL,
    "phone" "text" NOT NULL,
    "postal" "text" NOT NULL,
    "address" "text" NOT NULL,
    "item_price" integer NOT NULL,
    "freight" integer NOT NULL,
    "handled_by" "uuid",
    "handled_at" timestamp with time zone,
    "sku" "text" DEFAULT 'goldkiwi-local-3kg-1211'::"text" NOT NULL,
    CONSTRAINT "hoonie_parcel_sku_fixed_price" CHECK ((("freight" = 4500) AND ((("sku" = 'goldkiwi-local-3kg-1211'::"text") AND ("item_price" = 8500)) OR (("sku" = 'goldkiwi-9kg-parcel-1211'::"text") AND ("item_price" = 25000))))),
    CONSTRAINT "orders_address_check" CHECK ((("char_length"("address") >= 6) AND ("char_length"("address") <= 150))),
    CONSTRAINT "orders_phone_check" CHECK (("phone" ~ '^0[0-9]{8,10}$'::"text")),
    CONSTRAINT "orders_postal_check" CHECK (("postal" ~ '^[0-9]{5}$'::"text")),
    CONSTRAINT "orders_receiver_check" CHECK ((("char_length"("receiver") >= 1) AND ("char_length"("receiver") <= 35))),
    CONSTRAINT "orders_status_check" CHECK (("status" = ANY (ARRAY['received'::"text", 'packing'::"text", 'sent'::"text", 'canceled'::"text"])))
);


ALTER TABLE "hoonie_parcel_private"."orders" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "hoonie_parcel_private"."settings" (
    "id" boolean DEFAULT true NOT NULL,
    "enabled" boolean DEFAULT false NOT NULL,
    "nine_enabled" boolean DEFAULT false NOT NULL,
    CONSTRAINT "settings_id_check" CHECK ("id")
);


ALTER TABLE "hoonie_parcel_private"."settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."app_state" (
    "key" "text" NOT NULL,
    "value" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."app_state" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."bulk_blocked_biz" (
    "biz_no" "text" NOT NULL,
    "shop_name" "text",
    "reason" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."bulk_blocked_biz" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."bulk_orders" (
    "id" "text" NOT NULL,
    "data" "jsonb" NOT NULL,
    "status" "text" DEFAULT 'received'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."bulk_orders" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."order_security_log" (
    "id" bigint NOT NULL,
    "at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "kind" "text" NOT NULL,
    "result" "text" NOT NULL,
    "suspect" boolean DEFAULT false NOT NULL,
    "flags" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "reason" "text",
    "order_no" "text",
    "name" "text",
    "phone" "text",
    "ip" "text",
    "ua" "text",
    "amount" bigint,
    "sig" "text",
    "actor" "text",
    "action" "text",
    "detail" "jsonb",
    CONSTRAINT "order_security_log_kind_check" CHECK (("kind" = ANY (ARRAY['order'::"text", 'admin'::"text", 'setting'::"text"]))),
    CONSTRAINT "order_security_log_result_check" CHECK (("result" = ANY (ARRAY['ok'::"text", 'retry'::"text", 'fail'::"text", 'blocked'::"text", 'done'::"text"])))
);


ALTER TABLE "public"."order_security_log" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."order_security_log_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."order_security_log_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."order_security_log_id_seq" OWNED BY "public"."order_security_log"."id";



CREATE TABLE IF NOT EXISTS "public"."push_config" (
    "id" integer DEFAULT 1 NOT NULL,
    "vapid_public_key" "text",
    "function_url" "text",
    "night_from" integer DEFAULT 21 NOT NULL,
    "night_to" integer DEFAULT 8 NOT NULL,
    "consent_version" "text" DEFAULT '2026-12-01'::"text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "push_config_id_check" CHECK (("id" = 1)),
    CONSTRAINT "push_config_night_from_check" CHECK ((("night_from" >= 0) AND ("night_from" <= 23))),
    CONSTRAINT "push_config_night_to_check" CHECK ((("night_to" >= 0) AND ("night_to" <= 23)))
);


ALTER TABLE "public"."push_config" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."push_consent_log" (
    "id" bigint NOT NULL,
    "at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "action" "text" NOT NULL,
    "endpoint_hash" "text" NOT NULL,
    "platform" "text",
    "consent_version" "text",
    "ip" "text",
    "ua" "text",
    CONSTRAINT "push_consent_log_action_check" CHECK (("action" = ANY (ARRAY['opt_in'::"text", 'opt_out'::"text", 'expired'::"text"])))
);


ALTER TABLE "public"."push_consent_log" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."push_consent_log_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."push_consent_log_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."push_consent_log_id_seq" OWNED BY "public"."push_consent_log"."id";



CREATE TABLE IF NOT EXISTS "public"."push_deliveries" (
    "send_id" bigint NOT NULL,
    "subscription_id" "uuid" NOT NULL,
    "status" "text" NOT NULL,
    "http_status" integer,
    "error" "text",
    "at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "clicked_at" timestamp with time zone,
    CONSTRAINT "push_deliveries_status_check" CHECK (("status" = ANY (ARRAY['ok'::"text", 'fail'::"text", 'gone'::"text"])))
);


ALTER TABLE "public"."push_deliveries" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."push_sends_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."push_sends_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."push_sends_id_seq" OWNED BY "public"."push_sends"."id";



CREATE TABLE IF NOT EXISTS "public"."push_subscriptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "endpoint" "text" NOT NULL,
    "p256dh" "text" NOT NULL,
    "auth" "text" NOT NULL,
    "platform" "text" DEFAULT 'other'::"text" NOT NULL,
    "ua" "text",
    "ip" "text",
    "consent_ad" boolean DEFAULT true NOT NULL,
    "consent_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "consent_version" "text",
    "is_admin_test" boolean DEFAULT false NOT NULL,
    "admin_email" "text",
    "active" boolean DEFAULT true NOT NULL,
    "fail_count" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_success_at" timestamp with time zone,
    "unsubscribed_at" timestamp with time zone,
    "inactive_reason" "text",
    CONSTRAINT "push_subscriptions_platform_check" CHECK (("platform" = ANY (ARRAY['ios'::"text", 'android'::"text", 'desktop'::"text", 'other'::"text"])))
);


ALTER TABLE "public"."push_subscriptions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."retail_claims" (
    "id" "text" NOT NULL,
    "data" "jsonb" NOT NULL,
    "status" "text" DEFAULT '접수'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."retail_claims" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."retail_orders" (
    "id" "text" NOT NULL,
    "data" "jsonb" NOT NULL,
    "status" "text" DEFAULT '접수'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."retail_orders" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."sec_blocked_ips" (
    "ip" "text" NOT NULL,
    "reason" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "text",
    CONSTRAINT "sec_blocked_ips_ip_check" CHECK (("ip" ~ '^[0-9a-fA-F:.]{3,64}$'::"text"))
);


ALTER TABLE "public"."sec_blocked_ips" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."sec_blocked_phones" (
    "phone" "text" NOT NULL,
    "reason" "text",
    "label" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "text",
    CONSTRAINT "sec_blocked_phones_phone_check" CHECK (("phone" ~ '^[0-9]{9,11}$'::"text"))
);


ALTER TABLE "public"."sec_blocked_phones" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "retail_claim_private"."refund_accounts" (
    "claim_id" "text" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "bank" "text" NOT NULL,
    "account_number" "text" NOT NULL,
    "holder" "text" NOT NULL,
    CONSTRAINT "refund_accounts_account_number_check" CHECK (("account_number" ~ '^[0-9]{6,24}$'::"text")),
    CONSTRAINT "refund_accounts_bank_check" CHECK ((("char_length"("btrim"("bank")) >= 1) AND ("char_length"("btrim"("bank")) <= 40))),
    CONSTRAINT "refund_accounts_holder_check" CHECK ((("char_length"("btrim"("holder")) >= 1) AND ("char_length"("btrim"("holder")) <= 60)))
);


ALTER TABLE "retail_claim_private"."refund_accounts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "retail_private"."business_invoices" (
    "order_id" "text" NOT NULL,
    "company" "text" NOT NULL,
    "registration" "text" NOT NULL,
    "email" "text" NOT NULL,
    "total" integer NOT NULL,
    "requested_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "issued_at" timestamp with time zone,
    "issued_by" "uuid"
);


ALTER TABLE "retail_private"."business_invoices" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "retail_private"."business_members" (
    "user_id" "uuid" NOT NULL,
    "company" "text" NOT NULL,
    "registration" "text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "requested_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "decided_at" timestamp with time zone,
    "decided_by" "uuid",
    CONSTRAINT "business_members_company_check" CHECK ((("char_length"("company") >= 1) AND ("char_length"("company") <= 80))),
    CONSTRAINT "business_members_registration_check" CHECK (("registration" ~ '^[0-9]{10}$'::"text")),
    CONSTRAINT "business_members_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'approved'::"text", 'denied'::"text"])))
);


ALTER TABLE "retail_private"."business_members" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "retail_private"."business_prices" (
    "product_id" "text" NOT NULL,
    "price" integer NOT NULL,
    CONSTRAINT "business_prices_price_check" CHECK ((("price" >= 1) AND ("price" <= 10000000))),
    CONSTRAINT "business_prices_product_id_check" CHECK (("product_id" ~ '^[a-z0-9-]{1,80}$'::"text"))
);


ALTER TABLE "retail_private"."business_prices" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "retail_private"."business_settings" (
    "singleton" boolean DEFAULT true NOT NULL,
    "enabled" boolean DEFAULT false NOT NULL,
    "guest_checkout_hash" "text" NOT NULL,
    CONSTRAINT "business_settings_singleton_check" CHECK ("singleton")
);


ALTER TABLE "retail_private"."business_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "retail_private"."price_catalog" (
    "singleton" boolean DEFAULT true NOT NULL,
    "sale_date" "date" NOT NULL,
    "price_revision" "text" NOT NULL,
    "products" "jsonb" NOT NULL,
    CONSTRAINT "price_catalog_singleton_check" CHECK ("singleton")
);


ALTER TABLE "retail_private"."price_catalog" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "retail_private"."retail_inquiries" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "secret_hash" "bytea" NOT NULL,
    "category" "text" NOT NULL,
    "order_no" "text",
    "message" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "reply" "text",
    "replied_at" timestamp with time zone,
    CONSTRAINT "retail_inquiries_category_check" CHECK (("category" = ANY (ARRAY['delivery'::"text", 'change'::"text", 'pickup'::"text", 'item'::"text", 'other'::"text"]))),
    CONSTRAINT "retail_inquiries_check" CHECK ((("reply" IS NULL) = ("replied_at" IS NULL))),
    CONSTRAINT "retail_inquiries_message_check" CHECK ((("char_length"("message") >= 3) AND ("char_length"("message") <= 600))),
    CONSTRAINT "retail_inquiries_order_no_check" CHECK (("order_no" ~ '^HN[0-9]{8}-[0-9]{6}$'::"text")),
    CONSTRAINT "retail_inquiries_reply_check" CHECK ((("char_length"("reply") >= 3) AND ("char_length"("reply") <= 1000)))
);


ALTER TABLE "retail_private"."retail_inquiries" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "retail_private"."retail_order_blocked_names" (
    "name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "retail_order_blocked_names_name_check" CHECK ((("name" <> ''::"text") AND ("name" = "btrim"("name"))))
);


ALTER TABLE "retail_private"."retail_order_blocked_names" OWNER TO "postgres";


ALTER TABLE ONLY "public"."order_security_log" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."order_security_log_id_seq"'::"regclass");



ALTER TABLE ONLY "public"."push_consent_log" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."push_consent_log_id_seq"'::"regclass");



ALTER TABLE ONLY "public"."push_sends" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."push_sends_id_seq"'::"regclass");



ALTER TABLE ONLY "claim_guardian"."accounts"
    ADD CONSTRAINT "accounts_pkey" PRIMARY KEY ("claim_id");



ALTER TABLE ONLY "claim_guardian"."audit"
    ADD CONSTRAINT "audit_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "claim_guardian"."receipts"
    ADD CONSTRAINT "receipts_pkey" PRIMARY KEY ("claim_id");



ALTER TABLE ONLY "claim_guardian"."reviews"
    ADD CONSTRAINT "reviews_pkey" PRIMARY KEY ("claim_id");



ALTER TABLE ONLY "claim_guardian"."settings"
    ADD CONSTRAINT "settings_pkey" PRIMARY KEY ("singleton");



ALTER TABLE ONLY "hoonie_parcel_private"."orders"
    ADD CONSTRAINT "orders_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "hoonie_parcel_private"."orders"
    ADD CONSTRAINT "orders_request_key_key" UNIQUE ("request_key");



ALTER TABLE ONLY "hoonie_parcel_private"."settings"
    ADD CONSTRAINT "settings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."app_state"
    ADD CONSTRAINT "app_state_pkey" PRIMARY KEY ("key");



ALTER TABLE ONLY "public"."bulk_blocked_biz"
    ADD CONSTRAINT "bulk_blocked_biz_pkey" PRIMARY KEY ("biz_no");



ALTER TABLE ONLY "public"."bulk_orders"
    ADD CONSTRAINT "bulk_orders_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."order_security_log"
    ADD CONSTRAINT "order_security_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."push_config"
    ADD CONSTRAINT "push_config_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."push_consent_log"
    ADD CONSTRAINT "push_consent_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."push_deliveries"
    ADD CONSTRAINT "push_deliveries_pkey" PRIMARY KEY ("send_id", "subscription_id");



ALTER TABLE ONLY "public"."push_sends"
    ADD CONSTRAINT "push_sends_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_endpoint_key" UNIQUE ("endpoint");



ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."retail_claims"
    ADD CONSTRAINT "retail_claims_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."retail_orders"
    ADD CONSTRAINT "retail_orders_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."sec_blocked_ips"
    ADD CONSTRAINT "sec_blocked_ips_pkey" PRIMARY KEY ("ip");



ALTER TABLE ONLY "public"."sec_blocked_phones"
    ADD CONSTRAINT "sec_blocked_phones_pkey" PRIMARY KEY ("phone");



ALTER TABLE ONLY "public"."sec_settings"
    ADD CONSTRAINT "sec_settings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "retail_claim_private"."refund_accounts"
    ADD CONSTRAINT "refund_accounts_pkey" PRIMARY KEY ("claim_id");



ALTER TABLE ONLY "retail_claim_private"."refund_accounts"
    ADD CONSTRAINT "refund_accounts_request_id_key" UNIQUE ("request_id");



ALTER TABLE ONLY "retail_private"."business_invoices"
    ADD CONSTRAINT "business_invoices_pkey" PRIMARY KEY ("order_id");



ALTER TABLE ONLY "retail_private"."business_members"
    ADD CONSTRAINT "business_members_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "retail_private"."business_prices"
    ADD CONSTRAINT "business_prices_pkey" PRIMARY KEY ("product_id");



ALTER TABLE ONLY "retail_private"."business_settings"
    ADD CONSTRAINT "business_settings_pkey" PRIMARY KEY ("singleton");



ALTER TABLE ONLY "retail_private"."price_catalog"
    ADD CONSTRAINT "price_catalog_pkey" PRIMARY KEY ("singleton");



ALTER TABLE ONLY "retail_private"."retail_inquiries"
    ADD CONSTRAINT "retail_inquiries_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "retail_private"."retail_inquiries"
    ADD CONSTRAINT "retail_inquiries_secret_hash_key" UNIQUE ("secret_hash");



ALTER TABLE ONLY "retail_private"."retail_order_blocked_names"
    ADD CONSTRAINT "retail_order_blocked_names_pkey" PRIMARY KEY ("name");



CREATE INDEX "claim_review_amount_idx" ON "claim_guardian"."reviews" USING "btree" ("order_id", "product_id") WHERE ("outcome" = ANY (ARRAY['transfer_approved'::"text", 'transfer_recorded'::"text"]));



CREATE INDEX "hoonie_parcel_v1_recent_phone" ON "hoonie_parcel_private"."orders" USING "btree" ("phone", "created_at" DESC);



CREATE INDEX "hoonie_parcel_v1_recent_status" ON "hoonie_parcel_private"."orders" USING "btree" ("status", "created_at" DESC);



CREATE INDEX "osl_at_idx" ON "public"."order_security_log" USING "btree" ("at" DESC);



CREATE INDEX "osl_ip_idx" ON "public"."order_security_log" USING "btree" ("ip", "at" DESC) WHERE ("kind" = 'order'::"text");



CREATE INDEX "osl_order_idx" ON "public"."order_security_log" USING "btree" ("order_no");



CREATE INDEX "osl_phone_idx" ON "public"."order_security_log" USING "btree" ("phone", "at" DESC) WHERE ("kind" = 'order'::"text");



CREATE INDEX "push_consent_at_idx" ON "public"."push_consent_log" USING "btree" ("at" DESC);



CREATE INDEX "push_sends_due_idx" ON "public"."push_sends" USING "btree" ("status", "scheduled_at");



CREATE INDEX "push_subs_active_idx" ON "public"."push_subscriptions" USING "btree" ("active", "is_admin_test");



CREATE INDEX "business_invoices_requested_idx" ON "retail_private"."business_invoices" USING "btree" ("requested_at" DESC, "order_id");



CREATE INDEX "business_members_status_idx" ON "retail_private"."business_members" USING "btree" ("status", "requested_at" DESC);



CREATE INDEX "retail_inquiries_recent" ON "retail_private"."retail_inquiries" USING "btree" ("created_at" DESC);



CREATE INDEX "retail_inquiries_unanswered" ON "retail_private"."retail_inquiries" USING "btree" ("created_at" DESC) WHERE ("reply" IS NULL);



CREATE OR REPLACE TRIGGER "hoonie_migration_pause_new_orders" AFTER INSERT ON "public"."retail_orders" FOR EACH ROW EXECUTE FUNCTION "retail_private"."hoonie_migration_pause_new_orders"();

ALTER TABLE "public"."retail_orders" DISABLE TRIGGER "hoonie_migration_pause_new_orders";



CREATE OR REPLACE TRIGGER "sec_orders_audit" AFTER INSERT OR DELETE OR UPDATE ON "public"."retail_orders" FOR EACH ROW EXECUTE FUNCTION "public"."sec_orders_audit"();



CREATE OR REPLACE TRIGGER "sec_orders_legacy_insert" BEFORE INSERT ON "public"."retail_orders" FOR EACH ROW EXECUTE FUNCTION "public"."sec_orders_legacy_insert"();



CREATE OR REPLACE TRIGGER "sec_orders_staff_guard" BEFORE INSERT OR DELETE OR UPDATE ON "public"."retail_orders" FOR EACH ROW EXECUTE FUNCTION "public"."sec_orders_staff_guard"();



CREATE OR REPLACE TRIGGER "staff_catalog_guard" BEFORE INSERT OR UPDATE ON "public"."app_state" FOR EACH ROW EXECUTE FUNCTION "public"."staff_catalog_guard"();



CREATE OR REPLACE TRIGGER "temp_delivery_pause_20261203" BEFORE INSERT ON "public"."retail_orders" FOR EACH ROW EXECUTE FUNCTION "public"."temp_delivery_pause_20261203"();



ALTER TABLE ONLY "claim_guardian"."accounts"
    ADD CONSTRAINT "accounts_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "public"."retail_claims"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "claim_guardian"."audit"
    ADD CONSTRAINT "audit_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "public"."retail_claims"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "claim_guardian"."receipts"
    ADD CONSTRAINT "receipts_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "public"."retail_claims"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "claim_guardian"."reviews"
    ADD CONSTRAINT "reviews_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "public"."retail_claims"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."push_deliveries"
    ADD CONSTRAINT "push_deliveries_send_id_fkey" FOREIGN KEY ("send_id") REFERENCES "public"."push_sends"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."push_deliveries"
    ADD CONSTRAINT "push_deliveries_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "public"."push_subscriptions"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "retail_claim_private"."refund_accounts"
    ADD CONSTRAINT "refund_accounts_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "public"."retail_claims"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "retail_private"."business_members"
    ADD CONSTRAINT "business_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE "claim_guardian"."accounts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "claim_guardian"."audit" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "claim_guardian"."receipts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "claim_guardian"."reviews" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "claim_guardian"."settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "hoonie_parcel_private"."orders" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "hoonie_parcel_private"."settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."app_state" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "as_admin_all" ON "public"."app_state" TO "authenticated" USING (("public"."app_role"() = 'admin'::"text")) WITH CHECK (("public"."app_role"() = 'admin'::"text"));



CREATE POLICY "as_anon_read" ON "public"."app_state" FOR SELECT TO "anon" USING (("key" = 'retail_catalog'::"text"));



CREATE POLICY "as_staff_insert" ON "public"."app_state" FOR INSERT TO "authenticated" WITH CHECK ((("public"."app_role"() = 'staff'::"text") AND ("key" = 'retail_catalog'::"text")));



CREATE POLICY "as_staff_read" ON "public"."app_state" FOR SELECT TO "authenticated" USING ((("public"."app_role"() = 'staff'::"text") AND ("key" = 'retail_catalog'::"text")));



CREATE POLICY "as_staff_read_bangok" ON "public"."app_state" FOR SELECT TO "authenticated" USING ((("public"."app_role"() = 'staff'::"text") AND ("key" = 'bangok_catalog_v1'::"text")));



CREATE POLICY "as_staff_update" ON "public"."app_state" FOR UPDATE TO "authenticated" USING ((("public"."app_role"() = 'staff'::"text") AND ("key" = 'retail_catalog'::"text"))) WITH CHECK ((("public"."app_role"() = 'staff'::"text") AND ("key" = 'retail_catalog'::"text")));



CREATE POLICY "bangok_anon_read" ON "public"."app_state" FOR SELECT TO "anon" USING (("key" = ANY (ARRAY['bangok_catalog_v1'::"text", 'bangok_recommend_v1'::"text"])));



ALTER TABLE "public"."bulk_blocked_biz" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "bulk_blocked_biz_auth_all" ON "public"."bulk_blocked_biz" TO "authenticated" USING (("public"."app_role"() = 'admin'::"text")) WITH CHECK (("public"."app_role"() = 'admin'::"text"));



ALTER TABLE "public"."bulk_orders" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "bulk_orders_anon_insert" ON "public"."bulk_orders" FOR INSERT TO "anon" WITH CHECK (true);



CREATE POLICY "bulk_orders_auth_all" ON "public"."bulk_orders" TO "authenticated" USING (("public"."app_role"() = 'admin'::"text")) WITH CHECK (("public"."app_role"() = 'admin'::"text"));



CREATE POLICY "bulk_orders_staff_read" ON "public"."bulk_orders" FOR SELECT TO "authenticated" USING (("public"."app_role"() = 'staff'::"text"));



ALTER TABLE "public"."order_security_log" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "push_admin_read" ON "public"."push_config" FOR SELECT TO "authenticated" USING (("public"."app_role"() = 'admin'::"text"));



CREATE POLICY "push_admin_read" ON "public"."push_sends" FOR SELECT TO "authenticated" USING (("public"."app_role"() = 'admin'::"text"));



ALTER TABLE "public"."push_config" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."push_consent_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."push_deliveries" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."push_sends" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."push_subscriptions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "rc_admin_all" ON "public"."retail_claims" TO "authenticated" USING (("public"."app_role"() = 'admin'::"text")) WITH CHECK (("public"."app_role"() = 'admin'::"text"));



CREATE POLICY "rc_guest_receipt_api_only" ON "public"."retail_claims" AS RESTRICTIVE FOR INSERT TO "anon" WITH CHECK (false);



ALTER TABLE "public"."retail_claims" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."retail_orders" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "ro_admin_all" ON "public"."retail_orders" TO "authenticated" USING (("public"."app_role"() = 'admin'::"text")) WITH CHECK (("public"."app_role"() = 'admin'::"text"));



CREATE POLICY "ro_anon_insert" ON "public"."retail_orders" FOR INSERT TO "anon" WITH CHECK (true);



CREATE POLICY "ro_staff_insert" ON "public"."retail_orders" FOR INSERT TO "authenticated" WITH CHECK ((("public"."app_role"() = 'staff'::"text") AND ("status" IS DISTINCT FROM 'canceled'::"text")));



CREATE POLICY "ro_staff_read" ON "public"."retail_orders" FOR SELECT TO "authenticated" USING (("public"."app_role"() = 'staff'::"text"));



CREATE POLICY "ro_staff_update" ON "public"."retail_orders" FOR UPDATE TO "authenticated" USING ((("public"."app_role"() = 'staff'::"text") AND ("status" IS DISTINCT FROM 'canceled'::"text"))) WITH CHECK ((("public"."app_role"() = 'staff'::"text") AND ("status" IS DISTINCT FROM 'canceled'::"text")));



CREATE POLICY "sec_admin_read" ON "public"."order_security_log" FOR SELECT TO "authenticated" USING ("public"."sec_is_admin"());



CREATE POLICY "sec_admin_read" ON "public"."sec_blocked_ips" FOR SELECT TO "authenticated" USING ("public"."sec_is_admin"());



CREATE POLICY "sec_admin_read" ON "public"."sec_blocked_phones" FOR SELECT TO "authenticated" USING ("public"."sec_is_admin"());



CREATE POLICY "sec_admin_read" ON "public"."sec_settings" FOR SELECT TO "authenticated" USING ("public"."sec_is_admin"());



ALTER TABLE "public"."sec_blocked_ips" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."sec_blocked_phones" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."sec_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "retail_claim_private"."refund_accounts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "retail_private"."business_invoices" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "retail_private"."business_members" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "retail_private"."business_prices" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "retail_private"."business_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "retail_private"."retail_inquiries" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "retail_private"."retail_order_blocked_names" ENABLE ROW LEVEL SECURITY;


GRANT USAGE ON SCHEMA "claim_guardian" TO "anon";
GRANT USAGE ON SCHEMA "claim_guardian" TO "authenticated";



GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";
GRANT USAGE ON SCHEMA "public" TO "supabase_auth_admin";



GRANT USAGE ON SCHEMA "retail_claim_private" TO "anon";
GRANT USAGE ON SCHEMA "retail_claim_private" TO "authenticated";



REVOKE ALL ON FUNCTION "claim_guardian"."admin_list"() FROM PUBLIC;
GRANT ALL ON FUNCTION "claim_guardian"."admin_list"() TO "authenticated";



REVOKE ALL ON FUNCTION "claim_guardian"."admin_review"("rid" "text", "action" "text", "verified" boolean, "won" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "claim_guardian"."admin_review"("rid" "text", "action" "text", "verified" boolean, "won" integer) TO "authenticated";



REVOKE ALL ON FUNCTION "claim_guardian"."bank_limit"("dat" "jsonb", "order_data" "jsonb", "order_state" "text") FROM PUBLIC;



REVOKE ALL ON FUNCTION "claim_guardian"."customer_status"("rid" "text", "proof" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "claim_guardian"."customer_status"("rid" "text", "proof" "text") TO "anon";
GRANT ALL ON FUNCTION "claim_guardian"."customer_status"("rid" "text", "proof" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "claim_guardian"."purge_accounts"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "claim_guardian"."require_owner"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "claim_guardian"."reveal_account"("rid" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "claim_guardian"."reveal_account"("rid" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "claim_guardian"."secret"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "claim_guardian"."submit"("rid" "text", "proof" "text", "payload" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "claim_guardian"."submit"("rid" "text", "proof" "text", "payload" "jsonb") TO "anon";
GRANT ALL ON FUNCTION "claim_guardian"."submit"("rid" "text", "proof" "text", "payload" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "claim_guardian"."submit_account"("rid" "text", "code" "text", "bank" "text", "acct" "text", "holder" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "claim_guardian"."submit_account"("rid" "text", "code" "text", "bank" "text", "acct" "text", "holder" "text") TO "anon";
GRANT ALL ON FUNCTION "claim_guardian"."submit_account"("rid" "text", "code" "text", "bank" "text", "acct" "text", "holder" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "claim_guardian"."ticket"("state" "text", "rid" "text", "stamp" timestamp with time zone, "claim_status" "text") FROM PUBLIC;



REVOKE ALL ON FUNCTION "hoonie_parcel_private"."maintenance_v1"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "hoonie_parcel_private"."nine_stock_v2"("p_value" "jsonb") FROM PUBLIC;



REVOKE ALL ON FUNCTION "hoonie_parcel_private"."stock_v1"("p_value" "jsonb") FROM PUBLIC;



REVOKE ALL ON FUNCTION "hoonie_parcel_private"."valid_price_v1"("doc" "jsonb") FROM PUBLIC;



REVOKE ALL ON FUNCTION "hoonie_parcel_private"."write_nine_stock_v2"("p_value" "jsonb", "p_qty" integer) FROM PUBLIC;



REVOKE ALL ON FUNCTION "hoonie_parcel_private"."write_stock_v1"("p_value" "jsonb", "p_qty" integer) FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."business_admin_decide"("p_user" "uuid", "p_status" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."business_admin_decide"("p_user" "uuid", "p_status" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."business_admin_invoice_mark"("p_order_id" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."business_admin_invoice_mark"("p_order_id" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."business_admin_invoices"("p_offset" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."business_admin_invoices"("p_offset" integer) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."business_admin_list"("p_offset" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."business_admin_list"("p_offset" integer) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."business_admin_price"("p_product" "text", "p_price" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."business_admin_price"("p_product" "text", "p_price" integer) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."business_apply"("p_company" "text", "p_registration" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."business_apply"("p_company" "text", "p_registration" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."business_before_user_created"("event" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."business_before_user_created"("event" "jsonb") TO "supabase_auth_admin";



REVOKE ALL ON FUNCTION "public"."business_is_enabled"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."business_is_enabled"() TO "anon";
GRANT ALL ON FUNCTION "public"."business_is_enabled"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."business_profile"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."business_profile"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."decrement_catalog_stock"("patch" "jsonb") FROM PUBLIC;



GRANT ALL ON FUNCTION "public"."get_customer_claim_statuses"("claim_ids" "text"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."get_customer_claim_statuses"("claim_ids" "text"[]) TO "authenticated";



GRANT ALL ON FUNCTION "public"."get_customer_order_statuses"("order_ids" "text"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."get_customer_order_statuses"("order_ids" "text"[]) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_retail_refund_account"("p_claim_id" "text") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."is_bulk_biz_blocked"("p_biz_no" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_bulk_biz_blocked"("p_biz_no" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."is_bulk_biz_blocked"("p_biz_no" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."place_business_order"("p_order" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."place_business_order"("p_order" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."place_order"("p_order" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."place_order"("p_order" "jsonb") TO "anon";
GRANT ALL ON FUNCTION "public"."place_order"("p_order" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."push_begin_send"("p_id" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."push_begin_send"("p_id" bigint) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."push_cancel_send"("p_id" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."push_cancel_send"("p_id" bigint) TO "authenticated";



GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."push_sends" TO "service_role";
GRANT SELECT ON TABLE "public"."push_sends" TO "authenticated";



REVOKE ALL ON FUNCTION "public"."push_claim_due"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."push_claim_due"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."push_clean_url"("p" "text") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."push_cleanup"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."push_click"("p_send" bigint, "p_endpoint" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."push_click"("p_send" bigint, "p_endpoint" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."push_click"("p_send" bigint, "p_endpoint" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."push_create_send"("p_title" "text", "p_body" "text", "p_url" "text", "p_kind" "text", "p_target" "text", "p_scheduled_at" timestamp with time zone, "p_force" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."push_create_send"("p_title" "text", "p_body" "text", "p_url" "text", "p_kind" "text", "p_target" "text", "p_scheduled_at" timestamp with time zone, "p_force" boolean) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."push_cron_tick"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."push_finish"("p_send" bigint, "p_error" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."push_finish"("p_send" bigint, "p_error" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."push_is_night"("p_at" timestamp with time zone) FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."push_public_key"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."push_public_key"() TO "anon";
GRANT ALL ON FUNCTION "public"."push_public_key"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."push_record"("p_send" bigint, "p_results" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."push_record"("p_send" bigint, "p_results" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."push_register_test_device"("p_endpoint" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."push_register_test_device"("p_endpoint" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."push_require_admin"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."push_stats"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."push_stats"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."push_subscribe"("p" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."push_subscribe"("p" "jsonb") TO "anon";
GRANT ALL ON FUNCTION "public"."push_subscribe"("p" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."push_targets"("p_send" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."push_targets"("p_send" bigint) TO "service_role";



REVOKE ALL ON FUNCTION "public"."push_unsubscribe"("p_endpoint" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."push_unsubscribe"("p_endpoint" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."push_unsubscribe"("p_endpoint" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_claim_account_v2"("p_id" "text", "p_code" "text", "p_bank" "text", "p_account" "text", "p_holder" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_claim_account_v2"("p_id" "text", "p_code" "text", "p_bank" "text", "p_account" "text", "p_holder" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."retail_claim_account_v2"("p_id" "text", "p_code" "text", "p_bank" "text", "p_account" "text", "p_holder" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_claim_admin_list_v2"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_claim_admin_list_v2"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_claim_admin_reveal_v2"("p_id" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_claim_admin_reveal_v2"("p_id" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_claim_admin_review_v2"("p_id" "text", "p_action" "text", "p_verified" boolean, "p_won" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_claim_admin_review_v2"("p_id" "text", "p_action" "text", "p_verified" boolean, "p_won" integer) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_claim_receipt_v2"("p_id" "text", "p_proof" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_claim_receipt_v2"("p_id" "text", "p_proof" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."retail_claim_receipt_v2"("p_id" "text", "p_proof" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_claim_submit_v2"("p_id" "text", "p_proof" "text", "p_payload" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_claim_submit_v2"("p_id" "text", "p_proof" "text", "p_payload" "jsonb") TO "anon";
GRANT ALL ON FUNCTION "public"."retail_claim_submit_v2"("p_id" "text", "p_proof" "text", "p_payload" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_inquiry_admin_list"("p_include_messages" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_inquiry_admin_list"("p_include_messages" boolean) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_inquiry_admin_reply"("p_id" "uuid", "p_reply" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_inquiry_admin_reply"("p_id" "uuid", "p_reply" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_inquiry_create"("p_token" "text", "p_category" "text", "p_message" "text", "p_order" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_inquiry_create"("p_token" "text", "p_category" "text", "p_message" "text", "p_order" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."retail_inquiry_create"("p_token" "text", "p_category" "text", "p_message" "text", "p_order" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_inquiry_read"("p_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_inquiry_read"("p_token" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."retail_inquiry_read"("p_token" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_parcel_catalog_v2"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_parcel_catalog_v2"() TO "anon";
GRANT ALL ON FUNCTION "public"."retail_parcel_catalog_v2"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_parcel_offer_v1"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_parcel_offer_v1"() TO "anon";
GRANT ALL ON FUNCTION "public"."retail_parcel_offer_v1"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_parcel_request_v1"("p_request" "uuid", "p_name" "text", "p_phone" "text", "p_postal" "text", "p_address" "text", "p_mainland" boolean, "p_consented" boolean, "p_total" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_parcel_request_v1"("p_request" "uuid", "p_name" "text", "p_phone" "text", "p_postal" "text", "p_address" "text", "p_mainland" boolean, "p_consented" boolean, "p_total" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."retail_parcel_request_v1"("p_request" "uuid", "p_name" "text", "p_phone" "text", "p_postal" "text", "p_address" "text", "p_mainland" boolean, "p_consented" boolean, "p_total" integer) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_parcel_request_v2"("p_sku" "text", "p_request" "uuid", "p_name" "text", "p_phone" "text", "p_postal" "text", "p_address" "text", "p_mainland" boolean, "p_consented" boolean, "p_total" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_parcel_request_v2"("p_sku" "text", "p_request" "uuid", "p_name" "text", "p_phone" "text", "p_postal" "text", "p_address" "text", "p_mainland" boolean, "p_consented" boolean, "p_total" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."retail_parcel_request_v2"("p_sku" "text", "p_request" "uuid", "p_name" "text", "p_phone" "text", "p_postal" "text", "p_address" "text", "p_mainland" boolean, "p_consented" boolean, "p_total" integer) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_parcel_staff_v1"("p_action" "text", "p_order" "uuid", "p_enabled" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_parcel_staff_v1"("p_action" "text", "p_order" "uuid", "p_enabled" boolean) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retail_parcel_staff_v2"("p_action" "text", "p_order" "uuid", "p_enabled" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retail_parcel_staff_v2"("p_action" "text", "p_order" "uuid", "p_enabled" boolean) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."sec_admin_block"("p_type" "text", "p_value" "text", "p_reason" "text", "p_label" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sec_admin_block"("p_type" "text", "p_value" "text", "p_reason" "text", "p_label" "text") TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."sec_settings" TO "service_role";
GRANT SELECT ON TABLE "public"."sec_settings" TO "authenticated";



REVOKE ALL ON FUNCTION "public"."sec_admin_set_settings"("p" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sec_admin_set_settings"("p" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."sec_admin_unblock"("p_type" "text", "p_value" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sec_admin_unblock"("p_type" "text", "p_value" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."sec_client_ip"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."sec_digits"("v" "text") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."sec_is_admin"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sec_is_admin"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."sec_log"("p_result" "text", "p_reason" "text", "p_no" "text", "p_name" "text", "p_phone" "text", "p_ip" "text", "p_ua" "text", "p_amount" bigint, "p_sig" "text", "p_flags" "text"[], "p_detail" "jsonb") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."sec_orders_audit"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."sec_orders_legacy_insert"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."sec_orders_staff_guard"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."sec_phone_blocked"("p_digits" "text") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."sec_phone_hash"("p_digits" "text") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."sec_purge_logs"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."sec_require_admin"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."sec_role"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sec_role"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."sec_user_agent"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."submit_retail_refund_claim"("p_claim" "jsonb", "p_account" "jsonb", "p_request_id" "uuid") FROM PUBLIC;



REVOKE ALL ON FUNCTION "retail_claim_private"."read_account"("p_claim_id" "text") FROM PUBLIC;



REVOKE ALL ON FUNCTION "retail_claim_private"."submit_claim"("p_claim" "jsonb", "p_account" "jsonb", "p_request_id" "uuid") FROM PUBLIC;



REVOKE ALL ON FUNCTION "retail_private"."available"("item" "jsonb", "kst" timestamp without time zone, "sale_date" "date") FROM PUBLIC;



REVOKE ALL ON FUNCTION "retail_private"."business_delivery_date"("p_kst" timestamp without time zone) FROM PUBLIC;



REVOKE ALL ON FUNCTION "retail_private"."hoonie_migration_pause_new_orders"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "retail_private"."line_price"("product_id" "text", "option_index" integer, "mode" "text", "overrides" "jsonb", "ordered_at" timestamp with time zone) FROM PUBLIC;



GRANT ALL ON TABLE "public"."app_state" TO "authenticated";
GRANT ALL ON TABLE "public"."app_state" TO "service_role";
GRANT SELECT ON TABLE "public"."app_state" TO "anon";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."bulk_blocked_biz" TO "service_role";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."bulk_blocked_biz" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."bulk_orders" TO "service_role";
GRANT INSERT ON TABLE "public"."bulk_orders" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."bulk_orders" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."order_security_log" TO "service_role";
GRANT SELECT ON TABLE "public"."order_security_log" TO "authenticated";



GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."push_config" TO "service_role";
GRANT SELECT ON TABLE "public"."push_config" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."push_consent_log" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."push_deliveries" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."push_subscriptions" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."retail_claims" TO "authenticated";
GRANT ALL ON TABLE "public"."retail_claims" TO "service_role";



GRANT ALL ON TABLE "public"."retail_orders" TO "authenticated";
GRANT ALL ON TABLE "public"."retail_orders" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."sec_blocked_ips" TO "service_role";
GRANT SELECT ON TABLE "public"."sec_blocked_ips" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."sec_blocked_phones" TO "service_role";
GRANT SELECT ON TABLE "public"."sec_blocked_phones" TO "authenticated";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLES TO "service_role";









-- ============================================================
-- pg_cron 작업 목록 (cron.job, 2026-12-13 조회) — 참고용 주석
-- jobid | jobname | schedule | active | command
-- ============================================================
-- 1|sec_purge_logs|17 4 * * *|t|select public.sec_purge_logs()
-- 2|push_cron_tick|* * * * *|t|select public.push_cron_tick()
-- 3|push_cleanup|29 4 * * *|t|select public.push_cleanup()
-- 4|retail-claim-account-purge|*/15 * * * *|t|select claim_guardian.purge_accounts();
--
-- 다시 만들 때 예: select cron.schedule('push_cron_tick', '* * * * *', 'select public.push_cron_tick()');
