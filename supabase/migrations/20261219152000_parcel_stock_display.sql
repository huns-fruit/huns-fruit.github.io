create or replace function public.retail_parcel_catalog_v3() returns jsonb
language sql stable security definer set search_path='' as $$
 with gate as (select exists(select from hoonie_parcel_private.gate_v3 where enabled)
 and not hoonie_parcel_private.maintenance_v1() as opened)
 select jsonb_build_object('enabled',opened,'offers',coalesce((
 select jsonb_agg(jsonb_build_object('sku',sku,'item',item,'spec',spec,'price',price,
 'freight',freight,'total',price+freight,'version',quote_version,'available',stock>0,
 'remaining',case when sku='7c1ba280-6048-4a13-a797-f2d9314dc13f' then stock end,'enabled',true)
 order by item,spec) from hoonie_parcel_private.goods_v3 where enabled and not archived and opened
 ),'[]'::jsonb)) from gate;
$$;
