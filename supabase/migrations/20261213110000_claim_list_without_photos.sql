-- 사진 접수 목록을 사진 없이 받기 (Supabase 전송량 줄이기, 2026-12-13)
--
-- 왜: 사장님 화면은 사진 접수 목록(retail_claim_admin_list_v2)을 받을 때마다 사진까지 다 받는다 (약 2MB).
--     이것 때문에 무료 전송량(월 5GB)을 넘겼다 (12/9 하루 20GB).
-- 무엇: 함수 2개를 새로 추가만 한다. 기존 함수(retail_claim_admin_list_v2 등)는 바꾸지 않는다.
--   1) retail_claim_admin_list_v3()        : v2 와 같은 목록에서 사진만 빼고 사진 장수(photoCount)를 넣는다 (약 3KB)
--   2) retail_claim_admin_photos_v1(p_id)  : 사장님이 '사진 보기'를 누른 접수 1건의 사진만 준다
-- 권한: 둘 다 v2 와 같이 사장님(claim_guardian.require_owner)만 된다.
-- 되돌리기: drop function public.retail_claim_admin_list_v3(); drop function public.retail_claim_admin_photos_v1(text);
--          (사장님 화면은 v3 가 없으면 v2 로 돌아가 예전처럼 동작한다)

create or replace function public.retail_claim_admin_list_v3() returns jsonb
language sql
set search_path to ''
as $$
  select coalesce(jsonb_agg(
           jsonb_set(e, '{data}',
             coalesce(e->'data', '{}'::jsonb) - 'photos'
             || jsonb_build_object('photoCount',
                  case when jsonb_typeof(e->'data'->'photos') = 'array'
                       then jsonb_array_length(e->'data'->'photos') else 0 end))
           order by t.ord), '[]'::jsonb)
  from jsonb_array_elements(claim_guardian.admin_list()) with ordinality as t(e, ord)
$$;

revoke all on function public.retail_claim_admin_list_v3() from public, anon;
grant execute on function public.retail_claim_admin_list_v3() to authenticated;

create or replace function public.retail_claim_admin_photos_v1(p_id text) returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare result jsonb;
begin
  perform claim_guardian.require_owner();
  if p_id is null or length(p_id) > 70 then
    raise invalid_parameter_value using message = 'invalid_claim';
  end if;
  select case when jsonb_typeof(c.data->'photos') = 'array' then c.data->'photos' else '[]'::jsonb end
    into result
  from public.retail_claims c where c.id = p_id;
  return coalesce(result, '[]'::jsonb);
end $$;

revoke all on function public.retail_claim_admin_photos_v1(text) from public, anon;
grant execute on function public.retail_claim_admin_photos_v1(text) to authenticated;
