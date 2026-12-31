-- 호박고구마 10kg 35,000원 판매를 멈추고 28,800원(hobak-goguma-10kg-1231)만 판다. 2026-12-31 사장님 결정. 1회 적용.
DO $hobak1231$
DECLARE doc jsonb; doc2 jsonb; stamp bigint; pid constant text := 'hobak-goguma-10kg-1229';
BEGIN
  PERFORM set_config('lock_timeout','4s',true);
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  IF doc->'items'->pid->>'price' IS DISTINCT FROM '35000' OR doc->'items'->'hobak-goguma-10kg-1231'->>'price' IS DISTINCT FROM '28800'
    OR doc->'items'->'hobak-goguma-10kg-1231'->>'soldout' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Recheck hobak'; END IF;
  stamp:=greatest(coalesce((doc->>'updatedAt')::bigint,0)+1,floor(extract(epoch FROM clock_timestamp())*1000)::bigint);
  doc2:=jsonb_set(doc,ARRAY['items',pid],(doc->'items'->pid)||jsonb_build_object('soldout',true,'stockRevision','20261129-retail2','updatedAt',stamp));
  UPDATE public.app_state SET value=doc2||jsonb_build_object('updatedAt',stamp),updated_at=clock_timestamp() WHERE key='retail_catalog';
END $hobak1231$;
