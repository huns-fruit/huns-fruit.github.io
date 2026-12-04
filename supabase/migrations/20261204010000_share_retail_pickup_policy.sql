CREATE OR REPLACE FUNCTION retail_private.line_price(product_id text, option_index integer, mode text, overrides jsonb, ordered_at timestamp with time zone)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  p jsonb;
  o jsonb := coalesce(overrides, '{}'::jsonb);
  opt jsonb;
  clearance jsonb;
  sale date;
  revision text;
  delivery numeric;
  candidate jsonb;
  pickup numeric;
  kst timestamp := ordered_at at time zone 'Asia/Seoul';
begin
  select products->product_id, sale_date, price_revision into p, sale, revision
  from retail_private.price_catalog where singleton;
  if p is null or not retail_private.available(p, kst, sale) then return null; end if;
  if mode = 'delivery' and o->'pickupOnly' = 'true'::jsonb then return null; end if;
  clearance := p->'clearance';
  if p ? 'opts' then
    if option_index is null or option_index < 0 then return null; end if;
    opt := p->'opts'->option_index;
    if opt is null or not retail_private.available(opt, kst, sale) then return null; end if;
    delivery := (opt->>'price')::numeric;
    candidate := o->'opts'->option_index;
    if o->>'priceRevision' = revision and jsonb_typeof(candidate) = 'number' and candidate::numeric > 0 then
      delivery := candidate::numeric;
    end if;
    candidate := o->'pickupOpts'->option_index;
  else
    if coalesce(option_index, 0) <> 0 then return null; end if;
    if kst >= (clearance->>'from')::timestamp and kst < (clearance->>'to')::timestamp then
      if mode = 'delivery' and clearance->'pickupOnly' = 'true'::jsonb then return null; end if;
      return (clearance->>'price')::numeric;
    end if;
    delivery := (p->>'price')::numeric;
    candidate := o->'price';
    if jsonb_typeof(candidate) = 'number' then
      if o->'priceExplicit' = 'true'::jsonb and candidate::numeric > 0 then
        delivery := candidate::numeric;
      elsif exists (select from jsonb_array_elements(coalesce(p->'supersede'->'was', '[]'::jsonb)) old(value) where old.value = candidate) then
        delivery := (p->'supersede'->>'price')::numeric;
      elsif o->>'priceRevision' = revision and candidate::numeric > 0 then
        delivery := candidate::numeric;
      end if;
    end if;
    candidate := o->'pickup';
  end if;
  if mode = 'pickup' and jsonb_typeof(candidate) in ('number','string')
     and (candidate #>> '{}') ~ '^[[:space:]]*[0-9]+([.][0-9]+)?[[:space:]]*$' then
    pickup := round((candidate #>> '{}')::numeric);
    if pickup > 0 and pickup < delivery then return pickup; end if;
  end if;
  return delivery;
end;
$function$
;
-- Keep active pickup restrictions in the catalog overrides read by both clients and checkout.
update retail_private.price_catalog
set products = ((products
  #- '{tangerine-wimi-m,clearance}'
  #- '{strawberry-chungju-4x6-1203,clearance}'
  #- '{tangerine-gyullo-s-1203,clearance}')
  - 'strawberry-4x5-2pack-1203'::text)
  || jsonb_build_object('pineapple-deal', jsonb_build_object('price', 5000))
where singleton;

update public.app_state
set value = jsonb_set(
  jsonb_set(value, '{items,pineapple-deal}', coalesce(value #> '{items,pineapple-deal}', '{}'::jsonb)
    || '{"price":5000,"priceExplicit":true,"pickupOnly":true}'::jsonb),
  '{updatedAt}', to_jsonb(greatest((extract(epoch from clock_timestamp()) * 1000)::bigint,
                                 coalesce((value->>'updatedAt')::bigint, 0) + 1))),
  updated_at = clock_timestamp()
where key = 'retail_catalog';
