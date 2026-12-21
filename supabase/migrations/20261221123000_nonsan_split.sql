-- 논산 3×5 새입고 정상가 유지, 별도 재고분은 자정 종료
do $split$
declare
 f constant text := 'strawberry-nonsan-35-1220';
 s constant text := 'strawberry-nonsan-35-stock-1221';
 stop_at constant timestamptz := '2026-12-22 00:00+09';
 d jsonb; r jsonb; a jsonb; b jsonb; stamp bigint; ch text;
 t timestamptz := clock_timestamp();
begin
 select value into strict d from public.app_state where key='retail_catalog' for update;
 select products into strict r from retail_private.price_catalog where singleton and price_revision='20261129-retail2' for update;
 a:=d->'items'->f;
 if t>=stop_at or t<stop_at-interval '3 hours' or r ? s or d->'items' ? s
 or a->>'price' is distinct from '11000' or a->>'stock' is not null or a->>'soldout' is distinct from 'false'
 or r->f->'clearance'->>'price' is distinct from '9000' or r->f->'clearance'->>'to' is distinct from '2026-12-22 00:00'
 then raise exception 'Check Nonsan catalog'; end if;
 stamp:=greatest((d->>'updatedAt')::bigint+1,floor(extract(epoch from t)*1000)::bigint);
 b:=jsonb_build_object('price',9000,'priceExplicit',true,'priceRevision','20261129-retail2','stockRevision','20261129-retail2','soldout',false,'updatedAt',stamp);
 r:=jsonb_set(r,array[f],(r->f)-'clearance');
 r:=jsonb_set(r,array[s],jsonb_build_object('price',9000,'retailAvailableFrom','2026-12-21 21:00','availTo','2026-12-22 00:00'));
 update retail_private.price_catalog set products=r where singleton;
 update public.app_state set value=jsonb_set(d,array['items',s],b)||jsonb_build_object('updatedAt',stamp),updated_at=t where key='retail_catalog';
 foreach ch in array array['delivery','pickup'] loop
  if retail_private.line_price(f,0,ch,a,t) is distinct from 11000
   or retail_private.line_price(f,0,ch,a,stop_at) is distinct from 11000
   or retail_private.line_price(s,0,ch,b,t) is distinct from 9000
   or retail_private.line_price(s,0,ch,b,stop_at-interval '1 second') is distinct from 9000
   or retail_private.line_price(s,0,ch,b,stop_at) is not null then raise exception 'Price mismatch %',ch; end if;
 end loop;
end $split$;
