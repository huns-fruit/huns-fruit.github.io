-- 2026-12-22 KST까지 무료배송. 등록만 하고 전체 접수, 결제, 상품 판매는 잠금 유지.
do $register$
begin
  if not exists(select from hoonie_parcel_private.gate_v3 where singleton and not enabled and not card_enabled for update)
     or exists(select from hoonie_parcel_private.settings where enabled) then
    raise exception 'Parcel must be closed';
  end if;
  lock table hoonie_parcel_private.goods_v3 in share row exclusive mode;
  if exists(select from hoonie_parcel_private.goods_v3 where sku='7c1ba280-6048-4a13-a797-f2d9314dc13f') then
    return;
  end if;
  if exists(select from hoonie_parcel_private.goods_v3 where not archived and item like '%경산%사과%' and spec like '%3kg%')
      or exists(select from cron.job where jobname='dangu-parcel-fuji-20261223') then
    raise exception 'Review existing parcel offer';
  end if;
  insert into hoonie_parcel_private.goods_v3(sku,item,spec,price,freight,stock,enabled)
  values('7c1ba280-6048-4a13-a797-f2d9314dc13f','경산 부사사과','3kg · 국내산(경북 경산)',12800,
    case when now() < timestamptz '2026-12-23 00:00:00+09' then 0 else 3500 end,0,false);
  if now() < timestamptz '2026-12-23 00:00:00+09' then
    -- Starts at midnight KST. Rechecks if a run is missed, then removes only this job.
    perform cron.schedule('dangu-parcel-fuji-20261223','*/5 * * * *',$job$
      do $apply$
      begin
        if now() >= timestamptz '2026-12-23 00:00:00+09' then
          update hoonie_parcel_private.goods_v3
          set freight=3500, quote_version=quote_version+1, revision=revision+1, updated_at=now()
          where sku='7c1ba280-6048-4a13-a797-f2d9314dc13f' and not archived
            and item='경산 부사사과' and spec='3kg · 국내산(경북 경산)' and freight=0;
          perform cron.unschedule(jobid) from cron.job where jobname='dangu-parcel-fuji-20261223';
        end if;
      end $apply$;
    $job$);
  end if;
end $register$;
