select now() at time zone 'Asia/Seoul' as kst, enabled,card_enabled,
 (select enabled from hoonie_parcel_private.settings where id) as legacy,
 (select count(*) from hoonie_parcel_private.orders_v3) as orders,
 has_function_privilege('anon','public.parcel_payment_server_v4(text,uuid,text,int,uuid)','execute') as public_billing,
 has_function_privilege('authenticated','public.parcel_payment_server_v4(text,uuid,text,int,uuid)','execute') as user_billing,
 has_function_privilege('authenticated','public.retail_parcel_staff_v3(text,uuid,jsonb)','execute') as legacy_staff,
 has_function_privilege('anon','public.retail_parcel_request_v3(uuid,uuid,int,text,text,text,text,boolean,boolean,int)','execute') as legacy_submit
from hoonie_parcel_private.gate_v3 where singleton;
