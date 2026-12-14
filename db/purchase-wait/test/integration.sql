-- Restricted to hoonie-test. Transaction rolls back fixture, requests, and settings.
begin;
create temporary table simulated_orders(id text primary key,data jsonb);
create trigger purchase_wait_test_guard before insert on simulated_orders
  for each row execute function purchase_wait.order_guard();

do $test$
declare
  d date := (now() at time zone 'Asia/Seoul')::date;
  t timestamptz := d::timestamp at time zone 'Asia/Seoul';
  device_a text := repeat('a',64);
  device_b text := repeat('b',64);
  a uuid;
  b uuid;
  c uuid;
  subscription uuid;
  item jsonb := '[{"pid":"wait-test-fruit","oi":0,"qty":3}]';
  order_line jsonb := '[{"pid":"wait-test-fruit","oi":0,"qty":1,"price":8000}]';
  boot jsonb;
  result jsonb;
  original_count bigint := (select count(*) from public.retail_orders);
  original_stock int;
begin
  update purchase_wait.settings set starts_on=d, push_enabled=true;
  assert not purchase_wait.is_closed('delivery',t+interval '17 hours 59 minutes'),'17:59 delivery open';
  assert purchase_wait.is_closed('delivery',t+interval '18 hours'),'18:00 delivery closed';
  assert not purchase_wait.is_closed('pickup',t+interval '19 hours 59 minutes'),'19:59 pickup open';
  assert purchase_wait.is_closed('pickup',t+interval '20 hours'),'20:00 pickup closed';
  assert purchase_wait.is_closed('pickup',t+interval '21 hours'),'21:00 unpublished stays closed';
  assert purchase_wait.is_closed('delivery',t+interval '25 hours'),'unpublished survives midnight';
  boot := public.purchase_wait_status();
  assert boot->'enabled'='true';

  update retail_private.price_catalog set products=products || '{"wait-test-fruit":{"price":7000},"wait-test-pickup":{"price":5000,"pickupOnly":true},"wait-test-failed":{"price":4000}}'::jsonb where singleton;
  update public.app_state set value=jsonb_set(value,'{items}',value->'items' || '{"wait-test-fruit":{"stock":2},"wait-test-pickup":{"stock":3},"wait-test-failed":{"stock":0,"soldout":true}}'::jsonb)
    where key='retail_catalog';
  insert into public.push_subscriptions(endpoint,p256dh,auth) values('https://example.invalid/wait-test','fixture','fixture') returning id into subscription;
  perform set_config('request.jwt.claims','{"role":"anon"}',true);
  begin
    perform public.purchase_wait_publish('{}');
    raise exception 'anonymous was able to publish';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.purchase_wait_save(device_a,'delivery','[{"pid":"wait-test-pickup","oi":0,"qty":1}]');
    raise exception 'pickup-only accepted for delivery';
  exception when raise_exception then
    if sqlerrm<>'invalid product or fulfillment' then raise; end if;
  end;
  a := public.purchase_wait_save(device_a,'delivery',item,'{"endpoint":"https://example.invalid/wait-test","auth":"fixture"}');
  assert a is not null, 'request saved';
  assert public.purchase_wait_save(device_a,'delivery',item,'{"endpoint":"https://example.invalid/wait-test","auth":"fixture"}')=a,'repeat request same id';
  assert public.purchase_wait_save(device_a,'delivery',item,'{"endpoint":"https://example.invalid/wait-test","auth":"fixture"}',a)=a,'pending request edit';
  assert public.purchase_wait_list(device_b)='[]','device isolation';
  assert (public.purchase_wait_list(device_a)->0->'offer')='null'::jsonb,'no price before release';
  b := public.purchase_wait_save(device_b,'delivery',item);
  c := public.purchase_wait_save(repeat('c',64),'pickup','[{"pid":"wait-test-failed","oi":0,"qty":1}]');
  assert c is not null;
  assert (select sum((lines->0->>'qty')::int) from purchase_wait.request where id in (a,b))=6;
  original_stock := (select (value->'items'->'wait-test-fruit'->>'stock')::int from public.app_state where key='retail_catalog');
  assert original_stock=2,'requests do not reserve or debit inventory';
  begin
    insert into simulated_orders values('sim-blocked','{"mode":"delivery"}');
    raise exception 'unpublished order accepted';
  exception when raise_exception then
    if sqlerrm<>'purchase_wait_closed' then raise; end if;
  end;

  update retail_private.price_catalog set products=jsonb_set(products,'{wait-test-fruit,price}','9000') where singleton;
  perform set_config('request.jwt.claims','{"role":"authenticated","app_metadata":{"role":"staff"}}',true);
  begin
    perform public.purchase_wait_admin();
    raise exception 'staff saw owner aggregates';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims','{"role":"authenticated","app_metadata":{"role":"admin"}}',true);
  result := public.purchase_wait_admin();
  assert (result->>'active')::int>=3;
  result := public.purchase_wait_publish('{"wait-test-fruit":4}');
  assert (result->>'confirmed')::int>=3, 'publish updated requests';
  assert public.purchase_wait_publish('{}')->'already'='true', 'publication idempotent';
  assert purchase_wait.is_closed('delivery',t+interval '20 hours 59 minutes'),'publish preserves scheduled pause';
  assert not purchase_wait.is_closed('delivery',t+interval '21 hours'),'21:00 published open';
  update purchase_wait.settings set pause_until=t+interval '21 hours 30 minutes';
  assert purchase_wait.is_closed('pickup',t+interval '21 hours 29 minutes'),'override hold';
  assert not purchase_wait.is_closed('pickup',t+interval '21 hours 30 minutes'),'override time boundary';

  result := public.purchase_wait_list(device_a)->0;
  assert result->'offer'->0->'price'='9000','rise reflected in published quote';
  assert result->'offer'->0->'stock'='2','offers do not allocate competing stock';
  assert (select state from purchase_wait.request where id=c)='closed','failed intake closed';
  update retail_private.price_catalog set products=jsonb_set(products,'{wait-test-fruit,price}','8000') where singleton;
  assert public.purchase_wait_list(device_a)->0->'current'->0->'price'='8000','fall reflected in latest quote';

  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  result := public.purchase_wait_push_claim();
  assert exists(select from jsonb_array_elements(result) j where j->>'id'=a::text),'one delivery queued';
  assert public.purchase_wait_push_claim()='[]','workers cannot claim twice';
  perform public.purchase_wait_push_finish(a,'retry');
  assert (select state from purchase_wait.outbox where request_id=a)='queued','known failure rescheduled';
  update purchase_wait.outbox set due_at=now() where request_id=a;
  perform public.purchase_wait_push_claim();
  perform public.purchase_wait_push_finish(a,'delivery_unknown');
  assert (select state from purchase_wait.outbox where request_id=a)='failed','ambiguous delivery not resent';

  perform set_config('request.jwt.claims','{"role":"anon"}',true);
  insert into simulated_orders values('sim-converted',jsonb_build_object('mode','delivery','items',order_line,'sub',8000,'purchaseWaitId',a,'purchaseWaitKey',device_a));
  assert (select state from purchase_wait.request where id=a)='converted';
  assert (select not(data ? 'purchaseWaitKey') from simulated_orders where id='sim-converted'),'secret stripped';
  begin
    insert into simulated_orders values('sim-repeated',jsonb_build_object('mode','delivery','items',order_line,'sub',8000,'purchaseWaitId',a,'purchaseWaitKey',device_a));
    raise exception 'repeat conversion succeeded';
  exception when raise_exception then
    if sqlerrm<>'purchase_wait_offer_invalid' then raise; end if;
  end;
  assert public.purchase_wait_cancel(device_b,b),'owner cancellation';
  update purchase_wait.request set expires_at=now()-interval '1 second' where id=c;
  assert public.purchase_wait_list(repeat('c',64))='[]','expired request hidden';
  assert (select count(*) from public.retail_orders)=original_count,'no real order written';
  insert into purchase_wait.delivery_capacity values(d,'city',0);
  begin
    perform purchase_wait.assert_delivery_capacity(jsonb_build_object('mode','delivery','deliveryDate',d,'zone','city'));
    raise exception 'full delivery capacity accepted';
  exception when raise_exception then
    if sqlerrm<>'purchase_wait_delivery_capacity' then raise; end if;
  end;
  perform purchase_wait.assert_delivery_capacity(jsonb_build_object('mode','pickup','deliveryDate',d,'zone','city'));
  assert not has_table_privilege('anon','purchase_wait.request','SELECT'),'anon table denied';
  assert not has_function_privilege('authenticated','public.purchase_wait_push_claim()','EXECUTE'),'worker not customer callable';
end
$test$;
select 'purchase_wait SQL assertions passed' as result;
rollback;
