select id,products->id as base, value->'items'->id->'price' as price,
value->'items'->id->'soldout' as sold, value->'items'->id->'stock' as stock,
value->'items'->id->'pickup' as pickup
from public.app_state cross join retail_private.price_catalog
cross join unnest(array['strawberry-nonsan-35-1217','strawberry-chungju-35-1217','strawberry-schi-1kg','redhyang-3kg-11-1209','aehobak','strawberry-shushu-1-1217','strawberry-3x5','shine-normal-4kg-6-1206','gyullo-b-m-1217','tangerine-seogwipo-s','green-kiwi-box-10kg-1215','apple-10kg','goldkiwi-local-10-1215','strawberry-hongcheon-36-1220','strawberry-nonsan-35-1220','strawberry-nonsan-34-1220','strawberry-schi-dessert-1220','strawberry-schi-45-1220','strawberry-schi-500-1220','blueberry-chile-19-1220','blueberry-chile-14-1220']) id
where key='retail_catalog' and singleton;
