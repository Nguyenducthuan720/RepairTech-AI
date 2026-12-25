-- Run on the isolated database used by race.sql.
DO $$
BEGIN
    IF (SELECT count(*) FROM stock_reservations WHERE status='held') <> 1
        OR (SELECT count(*) FROM orders) <> 1
        OR (SELECT sum(reserved) FROM inventories) <> 1
        OR (SELECT count(*) FROM appointments WHERE status='scheduled') <> 1 THEN
        RAISE EXCEPTION 'Expected exactly one hold, order and appointment';
    END IF;
END $$;
