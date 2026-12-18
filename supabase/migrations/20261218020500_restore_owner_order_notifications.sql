-- Restore the existing owner-only order notification route. No customer data is published.
DO $restore_ntfy$
DECLARE changed integer;
BEGIN
  UPDATE public.sec_settings
  SET notify_topic = 'hoonie-dangu-order-914288', updated_at = clock_timestamp()
  WHERE id = 1 AND enabled AND notify_topic IS NULL;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 1 THEN RAISE EXCEPTION 'Order notification setting changed since review'; END IF;
END;
$restore_ntfy$;
