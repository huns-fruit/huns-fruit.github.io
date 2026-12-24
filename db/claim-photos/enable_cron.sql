-- 승인받은 프로젝트에서만, CLAIM-PHOTOS.md 의 조건을 채운 뒤 실행한다. 매일 새벽 3시 40분(한국 시간)에 돈다.
-- 등록해도 사장님 화면에서 켜기 전에는 아무것도 지우지 않는다. 끄려면 disable_cron.sql.
select cron.schedule('retail-claim-photos','40 18 * * *','select retail_photo_private.run()');
