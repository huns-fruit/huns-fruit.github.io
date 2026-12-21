select array(select trim(l) from regexp_split_to_table(prosrc,E'\n') l
 where l ~ 'v_price_at|v_st := null|sum\(\(e|line_price\(|daepa_limit|v_cp :=|v_st is not null') as markers
from pg_proc where oid='public.place_order(jsonb)'::regprocedure;
