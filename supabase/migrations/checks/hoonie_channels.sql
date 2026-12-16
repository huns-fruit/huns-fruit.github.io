select count(*) as rows_available from public.hoonie_channel_day(timezone('Asia/Seoul',now())::date);
select has_table_privilege('anon','public.hoonie_channel_events','SELECT') as public_read,has_function_privilege('anon','public.hoonie_channel_day(date)','EXECUTE') as public_report,has_function_privilege('service_role','public.hoonie_channel_day(date)','EXECUTE') as bot_report;
select state, started from public.hoonie_chat_events where update_id=-34;
