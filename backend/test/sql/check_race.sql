-- Run on the isolated database used by race.sql.
DO $$
BEGIN
    IF (SELECT count(*) FROM order_items WHERE hold_status='held') <> 1
        OR (SELECT count(*) FROM orders) <> 1
        OR (SELECT sum(reserved) FROM products) <> 1
        OR (SELECT count(*) FROM repair_orders WHERE visit_status='scheduled') <> 1 THEN
        RAISE EXCEPTION 'Expected exactly one hold, order and appointment';
    END IF;
END $$;
