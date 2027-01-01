-- Run only after notice is live and the dedicated shop API key passes a read-only check.
-- Replaying migrations on a fresh database must never arm live issuance.
do $activate$
declare cut constant timestamptz:='2027-01-09 00:00:00+09'; c bank_receipt.control;
begin
  select * into c from bank_receipt.control where singleton for update;
  if c.health is null then return; end if;
  if c.health is distinct from 'OK' or c.checked_at is null or c.checked_at<now()-interval '1 hour'
     or c.starts_at is not null or now()>cut-interval '7 days' then
    raise exception 'Check receipt gateway and notice period before activation';
  end if;
  update bank_receipt.control set enabled=true,starts_at=cut where singleton;
  perform cron.schedule('retail_bank_receipt_minute','* * * * *','select bank_receipt.tick()');
end $activate$;
