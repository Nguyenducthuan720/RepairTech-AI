-- Adds the time agreed with the customer to collect the device (BR-093). Run as repairtech_owner after a backup.
\set ON_ERROR_STOP on
ALTER TABLE repair_orders ADD COLUMN IF NOT EXISTS pickup_at timestamptz;
