-- Adds the store-and-online repair flow to an existing database. Back up first. Safe to run twice.
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_walk_in boolean NOT NULL DEFAULT false;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS hotline text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS latitude double precision CHECK (latitude BETWEEN -90 AND 90);
ALTER TABLE providers ADD COLUMN IF NOT EXISTS longitude double precision CHECK (longitude BETWEEN -180 AND 180);
ALTER TABLE repair_requests ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'web' CHECK (origin IN ('web','counter'));
ALTER TABLE repair_requests ADD COLUMN IF NOT EXISTS customer_group text
    CHECK (customer_group IN ('bought_elsewhere','out_of_warranty','on_site_care'));
ALTER TABLE repair_requests ADD COLUMN IF NOT EXISTS service_mode text NOT NULL DEFAULT 'at_store' CHECK (service_mode IN ('at_store','on_site'));
ALTER TABLE repair_requests ADD COLUMN IF NOT EXISTS visit_address text;
ALTER TABLE repair_requests ADD COLUMN IF NOT EXISTS distance_km double precision CHECK (distance_km >= 0);
ALTER TABLE repair_requests ADD COLUMN IF NOT EXISTS needs_consult boolean NOT NULL DEFAULT false;
ALTER TABLE repair_requests ADD COLUMN IF NOT EXISTS serial_number text;
ALTER TABLE repair_requests ADD COLUMN IF NOT EXISTS intake_note text;
ALTER TABLE repair_requests ADD COLUMN IF NOT EXISTS awaiting_callback boolean NOT NULL DEFAULT false;
ALTER TABLE warranties ADD COLUMN IF NOT EXISTS serial_number text;
CREATE INDEX IF NOT EXISTS warranties_serial ON warranties(serial_number) WHERE serial_number IS NOT NULL;
GRANT UPDATE (serial_number) ON warranties TO repairtech_api;
COMMIT;
