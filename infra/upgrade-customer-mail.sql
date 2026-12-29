-- Email for customers at four moments (BR-085). Notices that already exist are marked, so nobody
-- receives old news when the feature is switched on. Safe to run twice: only the first run marks them.
BEGIN;
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM information_schema.columns
        WHERE table_schema='public' AND table_name='notifications' AND column_name='emailed_at') THEN
        ALTER TABLE notifications ADD COLUMN emailed_at timestamptz;
        UPDATE notifications SET emailed_at = now();
    END IF;
END $$;
GRANT UPDATE (read_at, emailed_at) ON notifications TO repairtech_api;
COMMIT;
