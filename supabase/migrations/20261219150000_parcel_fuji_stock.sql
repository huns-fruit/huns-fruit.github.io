-- 최초 택배 배정량만 기록. 재실행으로 판매 후 재고를 보충하지 않는다.
do $stock$
begin
  if not exists(select from hoonie_parcel_private.gate_v3 where singleton and not enabled and not card_enabled for update)
    or exists(select from hoonie_parcel_private.settings where enabled) then
    raise exception 'Parcel gate must stay closed';
  end if;
  update hoonie_parcel_private.goods_v3
     set stock=30,revision=revision+1,updated_at=now()
   where sku='7c1ba280-6048-4a13-a797-f2d9314dc13f'
     and item='경산 부사사과' and spec='3kg · 국내산(경북 경산)'
     and price=12800 and freight=0 and stock=0 and revision=1
     and not enabled and not archived
     and not exists(select from hoonie_parcel_private.orders_v3 where sku='7c1ba280-6048-4a13-a797-f2d9314dc13f');
  if not found and not exists(select from hoonie_parcel_private.goods_v3
     where sku='7c1ba280-6048-4a13-a797-f2d9314dc13f' and stock=30 and not enabled and not archived)
  then raise exception 'Unexpected parcel product state'; end if;
end $stock$;
