-- Explicit predicates are required by PostgREST safeupdate, even for the singleton.
create or replace function public.bank_receipt_open(p_signal uuid) returns text
language plpgsql security definer set search_path='' as $$
declare is_check boolean;
begin
  delete from bank_receipt.signal where id=p_signal and expires>clock_timestamp() returning probe into is_check;
  if not found then return null; end if;
  update bank_receipt.control set last_worker=clock_timestamp() where singleton=true;
  return case when is_check then 'probe' else 'work' end;
end $$;
create or replace function public.bank_receipt_health(p_code text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if p_code ~ '^[A-Z0-9_]{1,64}$' then
    update bank_receipt.control set checked_at=clock_timestamp(), health=p_code where singleton=true;
  end if;
end $$;


alter table bank_receipt.trail add column seq bigint generated always as identity primary key;
create or replace function bank_receipt.log_change() returns trigger language plpgsql set search_path='' as $$
begin
  insert into bank_receipt.trail(ref,at,state,code) values(new.ref, clock_timestamp(),new.state,new.reason);
  return null;
end $$;
-- The new private ledger has no direct Data API users.
do $$ begin perform bank_receipt.wake(true); end $$;
