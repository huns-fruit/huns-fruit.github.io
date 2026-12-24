-- 사진 정리 예약을 멈춘다. 이미 지운 사진은 되돌아오지 않는다.
select cron.unschedule(jobid) from cron.job where jobname='retail-claim-photos';
