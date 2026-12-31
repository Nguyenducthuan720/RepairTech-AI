-- Fetching and returning devices, the time of the price call, and a contact number of its own (BR-101 to BR-107).
-- Adds columns only, no tables. Run as repairtech_owner after a backup.
\set ON_ERROR_STOP on
BEGIN;
ALTER TABLE providers
    ADD COLUMN IF NOT EXISTS pickup_areas text[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS pickup_fee bigint NOT NULL DEFAULT 30000 CHECK (pickup_fee >= 0),
    ADD COLUMN IF NOT EXISTS pickup_free_from bigint CHECK (pickup_free_from > 0);

ALTER TABLE repair_requests ADD COLUMN IF NOT EXISTS contact_phone text;
ALTER TABLE repair_requests DROP CONSTRAINT IF EXISTS repair_requests_service_mode_check;
ALTER TABLE repair_requests ADD CONSTRAINT repair_requests_service_mode_check CHECK (service_mode IN ('at_store','on_site','pickup'));
ALTER TABLE repair_requests DROP CONSTRAINT IF EXISTS pickup_address;
ALTER TABLE repair_requests ADD CONSTRAINT pickup_address CHECK (service_mode <> 'pickup' OR visit_address IS NOT NULL);
-- Older bookings carried the number inside the description.
UPDATE repair_requests SET contact_phone=substring(symptoms FROM 'SĐT: ([0-9+]+)$'),
    symptoms=regexp_replace(symptoms, '\s*[—·]\s*SĐT: [0-9+]+$', '')
WHERE contact_phone IS NULL AND symptoms ~ '[—·]\s*SĐT: [0-9+]+$';

ALTER TABLE repair_orders
    ADD COLUMN IF NOT EXISTS called_at timestamptz,
    ADD COLUMN IF NOT EXISTS collect_from timestamptz,
    ADD COLUMN IF NOT EXISTS trip_fee bigint CHECK (trip_fee >= 0),
    ADD COLUMN IF NOT EXISTS trip_free_from bigint,
    ADD COLUMN IF NOT EXISTS courier_id uuid REFERENCES users,
    ADD COLUMN IF NOT EXISTS return_home boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS device_photos bytea[];
ALTER TABLE repair_orders DROP CONSTRAINT IF EXISTS repair_orders_status_check;
ALTER TABLE repair_orders ADD CONSTRAINT repair_orders_status_check CHECK (status IN ('scheduled','collected','inspecting','awaiting_approval','repairing',
    'awaiting_additional_approval','testing','awaiting_acceptance','awaiting_settlement','completed','cancelled'));
ALTER TABLE repair_orders DROP CONSTRAINT IF EXISTS trip_terms;
ALTER TABLE repair_orders ADD CONSTRAINT trip_terms CHECK ((trip_fee IS NULL) = (collect_from IS NULL) AND (trip_fee IS NOT NULL OR NOT return_home));
CREATE INDEX IF NOT EXISTS repair_orders_courier_id_idx ON repair_orders(courier_id);

ALTER TABLE payments
    ADD COLUMN IF NOT EXISTS taken_by uuid REFERENCES users,
    ADD COLUMN IF NOT EXISTS taken_at timestamptz;
CREATE INDEX IF NOT EXISTS payments_taken_by_idx ON payments(taken_by);
GRANT UPDATE (taken_by, taken_at) ON payments TO repairtech_api;

CREATE OR REPLACE FUNCTION audit_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE fields text[] := ARRAY['id','user_id','roles','provider_id','member_role','status','price',
    'amount','refunded','product_id','on_hand','reserved','rating','version','unit_price','quantity','active','technician_active','visit_status','hold_status','items','kind',
    'courier_id','called_at','taken_by'];
BEGIN
    -- A customer's own lists are not business records.
    IF TG_TABLE_NAME='users' AND TG_OP='UPDATE'
        AND to_jsonb(NEW)-'addresses'-'favorite_ids' = to_jsonb(OLD)-'addresses'-'favorite_ids' THEN RETURN NULL; END IF;
    INSERT INTO audit_logs(actor_id,entity,action,before_values,after_values) VALUES
    (nullif(current_setting('app.actor_id',true),'')::uuid,TG_TABLE_NAME,TG_OP,
        (SELECT jsonb_object_agg(key,value) FROM jsonb_each(to_jsonb(OLD)) WHERE key=ANY(fields)),
        (SELECT jsonb_object_agg(key,value) FROM jsonb_each(to_jsonb(NEW)) WHERE key=ANY(fields))
            || jsonb_strip_nulls(jsonb_build_object('reason',nullif(current_setting('app.reason',true),''))));
    RETURN NULL;
END $$;
COMMIT;
