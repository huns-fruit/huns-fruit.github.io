-- Reversible shutdown. Keep application history and remove no data.
update purchase_wait.settings set starts_on=null,pause_until=null,push_enabled=false where singleton;
