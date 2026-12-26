-- 회원 기능 되돌리기. 회원 명단과 동의 기록도 지워진다. 평소에는 이것 대신 사장님 화면에서 '회원 기능 끄기'를 쓴다.
begin;
do $$ begin
  if exists (select from pg_extension where extname='pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('sms_cron_tick','member_cleanup');
  end if;
end $$;
drop function retail_private.line_price(text,integer,text,jsonb,timestamptz);
alter function retail_private.line_price_regular(text,integer,text,jsonb,timestamptz) rename to line_price;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where
    (p.pronamespace='public'::regnamespace and (p.proname ~ '^(member|sms)_' or p.proname in ('place_member_order','place_member_card_order')))
    or (p.pronamespace='retail_private'::regnamespace and p.proname ~ '^(member|sms)_') loop
    execute format('drop function %s cascade', f);
  end loop;
end $$;
drop table retail_private.sms_deliveries, retail_private.sms_sends, retail_private.member_card_tickets, retail_private.member_push,
  retail_private.member_prices, retail_private.member_consent_log, retail_private.member_sessions, retail_private.member_tickets,
  retail_private.member_codes, retail_private.members, retail_private.member_settings;
commit;
