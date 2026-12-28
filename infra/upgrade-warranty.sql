-- Adds warranty tracking and favorites to an existing database. Back up first. Safe to run twice.
BEGIN;
ALTER TABLE warranty_requests ADD COLUMN IF NOT EXISTS due_on date;
ALTER TABLE warranty_requests ADD COLUMN IF NOT EXISTS outcome text
    CHECK (outcome IN ('repaired','replaced','refunded','no_fault'));
ALTER TABLE warranty_requests DROP CONSTRAINT IF EXISTS warranty_requests_status_check;
ALTER TABLE warranty_requests ADD CONSTRAINT warranty_requests_status_check
    CHECK (status IN ('pending','accepted','ready','rejected','resolved'));
CREATE TABLE IF NOT EXISTS warranty_request_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    warranty_request_id uuid NOT NULL REFERENCES warranty_requests,
    status text NOT NULL,
    note text NOT NULL,
    due_on date,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS warranty_request_events_warranty_request_id_idx ON warranty_request_events(warranty_request_id);
CREATE TABLE IF NOT EXISTS favorites (
    user_id uuid REFERENCES users,
    product_id uuid REFERENCES products,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id,product_id)
);
CREATE INDEX IF NOT EXISTS favorites_product_id_idx ON favorites(product_id);
GRANT SELECT, INSERT ON warranty_request_events TO repairtech_api;
GRANT SELECT, INSERT, DELETE ON favorites TO repairtech_api;
COMMIT;
