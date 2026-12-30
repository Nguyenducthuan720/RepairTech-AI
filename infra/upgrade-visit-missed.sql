-- Marks a booked visit the customer did not come to (BR-088). Safe to run twice.
BEGIN;
ALTER TABLE repair_orders ADD COLUMN IF NOT EXISTS missed_at timestamptz;
COMMIT;
