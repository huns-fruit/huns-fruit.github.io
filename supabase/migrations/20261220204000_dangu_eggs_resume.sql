-- 단구점 일반 왕란·특란 품절 해제. 관리자 화면과 동일하게 소진된 특란은 1판만 연다.
do $eggs$
declare
 doc jsonb; item jsonb; pid text; stamp bigint; t timestamptz:=clock_timestamp();
begin
 select value into strict doc from public.app_state where key='retail_catalog' for update;
 stamp:=greatest((doc->>'updatedAt')::bigint+1,floor(extract(epoch from t)*1000)::bigint);
 foreach pid in array array['egg-king-30','egg-xl-20261125'] loop
  item:=coalesce(doc->'items'->pid,'{}'::jsonb);
  if pid='egg-king-30' and (item->'soldout' is distinct from 'true'::jsonb or item->>'stock' is not null) then
   raise exception 'Check king egg status';
  end if;
  if pid='egg-xl-20261125' then
   if coalesce((item->>'stock')::int,0)<>0 then raise exception 'Check XL egg stock'; end if;
   item:=item||'{"stock":1}'::jsonb;
  end if;
  item:=(item-'soldout')||jsonb_build_object('stockRevision','20261129-retail2','updatedAt',stamp);
  if retail_private.line_price(pid,0,'delivery',item,t) is distinct from 6000
    or retail_private.line_price(pid,0,'pickup',item,t) is distinct from 6000 then
   raise exception 'Check egg price %',pid;
  end if;
  doc:=jsonb_set(doc,array['items',pid],item);
 end loop;
 update public.app_state set value=doc||jsonb_build_object('updatedAt',stamp),updated_at=t where key='retail_catalog';
end $eggs$;
