select now() at time zone 'Asia/Seoul' as kst, price_revision, k as pid, products->k as rule,
(value->'items'->k)-'img'-'photo' as item
from retail_private.price_catalog,public.app_state,unnest(array['strawberry-schi-1-1226','strawberry-schi-2-1226','strawberry-schi-3-1226','strawberry-schi-3-1223','strawberry-nonsan-35-fresh-1224','tangerine-seogwipo-s','tangerine-seogwipo-m','tangerine-seogwipo-b-l-1224','tangerine-seogwipo-b-2l-1224','pear-chuhwang-1218','pear-singo-bag-1218','daebong-10-1214','blueberry-chile-14-3pack-1227','blueberry-chile-14-1220','pear-singo-home-5kg-1225']) as ids(k)
where singleton and key='retail_catalog';

select pg_get_functiondef('retail_private.line_price_regular(text,integer,text,jsonb,timestamptz)'::regprocedure) as def;

select k as pid, (value->'items'->k->>'soldout') as soldout, value->'items'->k->>'stock' as stock,
 retail_private.line_price(k,0,'pickup',value->'items'->k,now()) as current_pickup,
 retail_private.line_price(k,0,'pickup',value->'items'->k,'2026-12-27 10:00+09') as sunday,
 retail_private.line_price(k,0,'delivery',value->'items'->k,'2026-12-27 10:00+09') as delivery,
 retail_private.line_price(k,0,'pickup',value->'items'->k,'2026-12-27 21:00+09') as restored
from public.app_state,unnest(array['strawberry-schi-1-1226','strawberry-schi-2-1226','strawberry-schi-3-1226','strawberry-schi-3-1223','strawberry-nonsan-35-fresh-1224','tangerine-seogwipo-s','tangerine-seogwipo-m','tangerine-seogwipo-b-l-1224','tangerine-seogwipo-b-2l-1224','pear-chuhwang-1218','pear-singo-bag-1218','daebong-10-1214','blueberry-chile-14-3pack-1227','blueberry-chile-14-1220','pear-singo-home-5kg-1225']) as ids(k)
where key='retail_catalog';
