-- Run only a read-only Toss capability check. No order ids or customer data in the signal.
do $$ begin perform bank_receipt.wake(true); end $$;
