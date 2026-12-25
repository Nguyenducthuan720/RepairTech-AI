-- Back up first. Retain all transaction history. Ambiguous paid duplicates fail the unique index.
BEGIN;
LOCK TABLE payments IN SHARE ROW EXCLUSIVE MODE;
WITH ranked AS (
    SELECT id, row_number() OVER (
        PARTITION BY checkout_group_id, repair_order_id
        ORDER BY (status IN ('paid','refunded','refund_pending')) DESC, created_at DESC, id
    ) AS position
    FROM payments WHERE status NOT IN ('expired','failed')
)
UPDATE payments p SET status='expired' FROM ranked r
WHERE p.id=r.id AND r.position>1 AND p.status IN ('pending','unpaid')
  AND NOT EXISTS (SELECT FROM payment_transactions t WHERE t.payment_id=p.id AND t.status IN ('succeeded','reconciliation_required'));
CREATE UNIQUE INDEX IF NOT EXISTS payments_checkout_current ON payments(checkout_group_id)
    WHERE checkout_group_id IS NOT NULL AND status NOT IN ('expired','failed');
CREATE UNIQUE INDEX IF NOT EXISTS payments_repair_current ON payments(repair_order_id)
    WHERE repair_order_id IS NOT NULL AND status NOT IN ('expired','failed');
COMMIT;
