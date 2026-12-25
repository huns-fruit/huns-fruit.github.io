-- B 직후. 읽기만 하며 건수만 출력한다.
select
  (select count(*) from public.app_state where key='retail_catalog') as catalog_count,
  (select count(*) from public.app_state where key='retail_catalog'
    and value #> '{items,_blocked_phones}' is not null) as public_key_count,
  (select count(*) from pg_proc where oid='public.sec_phone_blocked(text)'::regprocedure
    and (prosrc like '%app_state%' or prosrc ~ '[a-fA-F0-9]{64}')) as old_dependency_count,
  (select count(*) from pg_constraint where conrelid='public.app_state'::regclass
    and conname='retail_catalog_no_block_list' and convalidated) as constraint_count,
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
