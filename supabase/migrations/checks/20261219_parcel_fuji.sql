select item,spec,price,freight,stock,g.enabled as on_sale,gate.enabled as accepting,
 gate.card_enabled as card,(select bool_or(enabled) from hoonie_parcel_private.settings) legacy,
 (select count(*) from hoonie_parcel_private.orders_v3) order_count,
 (select count(*) from cron.job where jobname='dangu-parcel-fuji-20261223' and active
 and schedule='*/5 * * * *' and command like '%2026-12-23 00:00:00+09%' and command like '%freight=3500%') scheduled,
 public.retail_parcel_catalog_v4() as visible
from hoonie_parcel_private.goods_v3 g cross join hoonie_parcel_private.gate_v3 gate
where g.sku='7c1ba280-6048-4a13-a797-f2d9314dc13f' and not archived;
