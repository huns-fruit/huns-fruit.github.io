-- 공개 도서산간 표 https://partswork.co.kr/bbs/board.php?bo_table=notice&wr_id=2
-- 로젠 수동 접수 시 계약 추가운임 지역 재확인
create or replace function hoonie_parcel_private.zone6(zipcode text,addr text) returns text
language sql stable set search_path='' as $$
 select case
 when zipcode is null or zipcode !~ '^[0-9]{5}$' then 'review'
 when zipcode::int <@ '{[22386,22388],[23004,23010],[23100,23116],[23124,23136],[31708,31708],[32133,32133],[33411,33411],[40200,40299],[46768,46771],[52570,52571],[53031,53033],[53089,53104],[54000,54000],[56347,56349],[57068,57069],[58760,58762],[58800,58810],[58816,58818],[58826,58826],[58828,58866],[58953,58958],[59102,59103],[59106,59106],[59127,59127],[59129,59129],[59137,59166],[59421,59421],[59531,59531],[59551,59551],[59563,59563],[59568,59568],[59650,59650],[59766,59766],[59781,59790],[63000,63999]}'::int4multirange
 or regexp_replace(addr,'[[:space:]]','','g') ~ '(^제주|제주특별자치도|제주시|서귀포시|울릉군|백령면|대청면|연평면|흑산면|추자면|우도면)' then 'blocked'
 when addr is null or length(btrim(addr)) not between 6 and 150 or addr !~ '[0-9]' then 'review'
 when exists(select from (values
 (1,8,'서울'),(10,18,'경기'),(21,23,'인천'),(24,26,'강원'),(27,29,'충(북|청북)'),(30,30,'세종'),
 (31,33,'충(남|청남)'),(34,35,'대전'),(36,40,'경(북|상북)'),(41,43,'대구'),(44,45,'울산'),
 (46,49,'부산'),(50,53,'경(남|상남)'),(54,56,'전(북|라북)'),(57,59,'전(남|라남)'),(60,62,'광주')
 ) as p(lo,hi,province) where zipcode::int/1000 between lo and hi
 and btrim(addr) ~ ('^'||province||'(특별자치도|특별자치시|특별시|광역시|시|도)?[[:space:]]')) then 'ok'
 else 'review' end;
$$;

do $launch$
declare src text; old_rule text:=$old$pc ~ '^(63|402|231)' or addr ~ '(제주|울릉|백령)'$old$;
begin
 if not exists(select from hoonie_parcel_private.gate_v3 where singleton and not enabled and not card_enabled for update)
 or exists(select from hoonie_parcel_private.settings where enabled)
 or exists(select from hoonie_parcel_private.goods_v3 where enabled)
 or exists(select from hoonie_parcel_private.orders_v3)
 then raise exception 'Unexpected parcel status'; end if;
 src:=pg_get_functiondef('public.retail_parcel_request_v3(uuid,uuid,int,text,text,text,text,boolean,boolean,int)'::regprocedure);
 if strpos(src,old_rule)=0 then raise exception 'Unexpected region rule'; end if;
 execute replace(src,old_rule,$new$hoonie_parcel_private.zone6(pc,addr)<>'ok'$new$);
 if hoonie_parcel_private.zone6('04524','서울 중구 세종대로 110') <> 'ok'
 or hoonie_parcel_private.zone6('63222','제주시 중앙로 1') <> 'blocked'
 or hoonie_parcel_private.zone6('58826','전남 신안군 시험로 1') <> 'blocked'
 or has_function_privilege('anon','public.retail_parcel_request_v3(uuid,uuid,int,text,text,text,text,boolean,boolean,int)','execute')
 then raise exception 'Parcel checks failed'; end if;
 update hoonie_parcel_private.goods_v3 set enabled=true,revision=revision+1,updated_at=now()
 where sku='7c1ba280-6048-4a13-a797-f2d9314dc13f' and item='경산 부사사과' and spec='3kg · 국내산(경북 경산)'
 and price=12800 and freight=0 and stock=30 and not archived and not enabled;
 if not found then raise exception 'Unexpected parcel SKU'; end if;
 update hoonie_parcel_private.gate_v3 set enabled=true,card_enabled=true where singleton;
end $launch$;
