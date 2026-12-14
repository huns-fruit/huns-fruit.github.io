-- Schema removal only after backup and explicit approval. Disable and revert UI first.
-- If the optional worker was installed, unschedule it in the target project first.
drop trigger if exists purchase_wait_delivery_capacity on public.retail_orders;
drop trigger if exists purchase_wait_order_guard on public.retail_orders;
drop function if exists public.purchase_wait_push_finish(uuid,text);
drop function if exists public.purchase_wait_push_claim();
drop function if exists public.purchase_wait_admin();
drop function if exists public.purchase_wait_publish(jsonb);
drop function if exists public.purchase_wait_cancel(text,uuid);
drop function if exists public.purchase_wait_list(text);
drop function if exists public.purchase_wait_save(text,text,jsonb,jsonb,uuid);
drop function if exists public.purchase_wait_status();
drop schema if exists purchase_wait cascade;
