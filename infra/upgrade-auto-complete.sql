-- Orders complete on delivery (BR-042). A returned order ends its certificates, so the shop's own rule
-- "completed purchase required" now guards only what a certificate belongs to. Safe to run twice.
BEGIN;
DROP TRIGGER check_coverage ON warranties;
CREATE TRIGGER check_coverage BEFORE INSERT OR UPDATE OF customer_id, order_item_id, repair_order_id ON warranties
    FOR EACH ROW EXECUTE FUNCTION check_after_sale();
GRANT UPDATE (serial_number, ends_at) ON warranties TO repairtech_api;
COMMIT;
