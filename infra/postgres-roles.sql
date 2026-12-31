-- Run through psql after the schema. Preserve credentials of existing roles.
BEGIN;
\getenv api_password API_DB_PASSWORD
\getenv ai_password AI_DB_PASSWORD
SELECT format('CREATE ROLE repairtech_api LOGIN PASSWORD %L', :'api_password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname='repairtech_api') \gexec
SELECT format('CREATE ROLE repairtech_ai_reader LOGIN PASSWORD %L', :'ai_password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname='repairtech_ai_reader') \gexec
GRANT USAGE ON SCHEMA public TO repairtech_api, repairtech_ai_reader;

-- AI reader stays strictly read-only on approved knowledge.
GRANT SELECT ON approved_knowledge TO repairtech_ai_reader;

-- Views
GRANT SELECT ON catalog, order_totals, approved_knowledge TO repairtech_api;

-- Identity & addresses
GRANT SELECT, INSERT ON users, user_tokens TO repairtech_api;
GRANT UPDATE (full_name, phone, password_hash, email_verified_at, status, roles, addresses, favorite_ids) ON users TO repairtech_api;
GRANT UPDATE (revoked_at) ON user_tokens TO repairtech_api;

-- Providers & technicians
GRANT SELECT, INSERT, UPDATE ON providers, provider_members TO repairtech_api;

-- Devices, catalog & compatibility
GRANT SELECT, INSERT, UPDATE ON device_models, categories, products, product_compatibility TO repairtech_api;

-- Inventory & commerce
GRANT SELECT, INSERT ON checkout_groups, orders, order_items, idempotency_keys TO repairtech_api;
GRANT SELECT, INSERT, DELETE ON cart_items TO repairtech_api;
GRANT UPDATE (quantity, seen_price) ON cart_items TO repairtech_api;
GRANT UPDATE (status, repair_order_id, shipping_fee, discount) ON orders TO repairtech_api;
GRANT UPDATE (hold_status) ON order_items TO repairtech_api;

-- AI & knowledge base
GRANT SELECT, INSERT, UPDATE, DELETE ON faults TO repairtech_api;
GRANT SELECT, INSERT, UPDATE ON knowledge_documents TO repairtech_api;
GRANT SELECT, INSERT, UPDATE ON ai_conversations TO repairtech_api;
GRANT SELECT, INSERT ON ai_messages, ai_analyses TO repairtech_api;

-- Repair lifecycle
GRANT SELECT, INSERT, UPDATE ON service_prices, repair_requests, quotations, repair_orders TO repairtech_api;

-- Billing & refunds
GRANT SELECT, INSERT ON payments, payment_transactions TO repairtech_api;
GRANT UPDATE (amount, status, refund_allocated, refunded, taken_by, taken_at) ON payments TO repairtech_api;
GRANT UPDATE (status) ON payment_transactions TO repairtech_api;

-- After-sales
GRANT SELECT, INSERT ON warranties TO repairtech_api;
GRANT UPDATE (serial_number, ends_at) ON warranties TO repairtech_api;
GRANT SELECT, INSERT, UPDATE ON claims, reviews TO repairtech_api;

-- Notifications & append-only audit logs
GRANT SELECT, INSERT ON notifications, audit_logs TO repairtech_api;
GRANT UPDATE (read_at, emailed_at) ON notifications TO repairtech_api;

-- Keep the snapshot trigger's row locks independent of catalog write permissions.
ALTER FUNCTION public.capture_order_item() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.capture_order_item() SECURITY DEFINER;
REVOKE EXECUTE ON FUNCTION public.capture_order_item() FROM PUBLIC;
COMMIT;
