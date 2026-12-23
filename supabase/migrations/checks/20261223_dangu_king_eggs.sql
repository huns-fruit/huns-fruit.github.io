SELECT id, coalesce((item->>'soldout')::boolean,false) AS soldout,
       item->>'stock' AS stock, item->>'stockRevision' AS revision,
       item->>'updatedAt' AS item_stamp, item->>'price' AS price
FROM public.app_state a
CROSS JOIN unnest(ARRAY['egg-king-30','egg-king','egg-large-20261125','egg-xl-20261125']) id
CROSS JOIN LATERAL (SELECT a.value->'items'->id AS item) i
WHERE a.key='retail_catalog' ORDER BY id;
