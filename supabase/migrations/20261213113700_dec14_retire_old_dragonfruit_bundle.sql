-- 새 단품이 실제 고객 화면에 올라간 다음 이전 5개 상품의 신규 판매만 종료한다.
DO $retire_old_bundle$
DECLARE doc jsonb; olditem jsonb; stamp bigint := floor(extract(epoch FROM statement_timestamp()) * 1000);
BEGIN
  SELECT value INTO STRICT doc FROM public.app_state WHERE key='retail_catalog' FOR UPDATE;
  olditem := doc #> '{items,dragonfruit-white-4-1127}';
  IF coalesce(olditem->'soldout','false'::jsonb) = 'true'::jsonb THEN RETURN; END IF;
  IF (olditem->'price') IS DISTINCT FROM '9900'::jsonb THEN
    RAISE EXCEPTION 'Old five-fruit pack changed; review before retiring.';
  END IF;
  UPDATE public.app_state SET value=jsonb_set(doc,'{items,dragonfruit-white-4-1127}',olditem || jsonb_build_object('soldout',true,'updatedAt',stamp),false) || jsonb_build_object('updatedAt',stamp) WHERE key='retail_catalog';
END;
$retire_old_bundle$;
