-- A 직후와 B 직전. 읽기만 하며 건수만 출력한다.
with catalog as (select value from public.app_state where key='retail_catalog'),
source_rows as (select s.* from catalog c, lateral retail_private.catalog_blocks(c.value) s)
select
  (select count(*) from catalog) as catalog_count,
  (select count(*) from source_rows) as source_count,
  (select count(*) from retail_private.customer_phone_blocks where from_catalog) as copied_count,
  (select count(*) from source_rows s join retail_private.customer_phone_blocks b
   on b.h=s.h and b.from_catalog and b.label is not distinct from s.label
   and b.added_ms is not distinct from s.added_ms) as matched_count,
  (select count(*) from retail_private.customer_phone_blocks) as private_count,
  (select count(*) from retail_private.customer_phone_blocks where fixed) as fixed_count,
  (select count(*) from public.sec_blocked_phones) as security_count,
  (select count(*) from public.sec_settings where id=1 and enabled) as enabled_count,
  (select count(*) from pg_class where oid in ('retail_private.customer_phone_blocks'::regclass,
    'retail_private.card_prepare_attempts'::regclass) and relrowsecurity) as protected_tables,
  (select count(*) from (values ('anon'),('authenticated')) r(role_name)
   where has_table_privilege(role_name,'retail_private.customer_phone_blocks','select,insert,update,delete,truncate')
      or has_table_privilege(role_name,'retail_private.card_prepare_attempts','select,insert,update,delete,truncate')
      or has_function_privilege(role_name,'public.sec_phone_hash(text)','execute')
      or has_function_privilege(role_name,'public.sec_phone_blocked(text)','execute')
      or has_function_privilege(role_name,'retail_private.accept_legacy_block(jsonb,jsonb)','execute')
      or (role_name='anon' and has_function_privilege(role_name,
          'public.retail_customer_blocks(text,text,text,uuid,text[])','execute'))) as forbidden_grants,
  (select count(*) from pg_trigger where tgrelid='public.app_state'::regclass
    and tgname='zz_retail_block_guard' and tgenabled in ('O','A')) as guard_count;
