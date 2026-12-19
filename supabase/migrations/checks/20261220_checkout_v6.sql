select
 (select count(*) from hoonie_parcel_private.area6) as verified_areas,
 (select cutoff from hoonie_parcel_private.calendar6) as cutoff,
 public.retail_parcel_checkout_v6('info','{}') as dispatch,
 has_function_privilege('anon','public.retail_parcel_owner_v6(text,jsonb)','execute') as anon_owner,
 has_function_privilege('anon','public.retail_parcel_request_v4(uuid,uuid,int,text,text,text,text,boolean,boolean,int,boolean)','execute') as legacy_checkout,
 (select count(*) from hoonie_parcel_private.visit6) as visits,
 (select count(*) from hoonie_parcel_private.claim6) as claims,
 (select count(*) from hoonie_parcel_private.print6) as prints,
 (select count(*) from cron.job where jobname='parcel-visit6-clean' and active) as cleanup;
