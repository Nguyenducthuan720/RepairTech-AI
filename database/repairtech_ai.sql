-- RepairTech AI | Migration 001. Run once in an empty UTF-8 database.
-- See docs/database.md. No demo data, credentials or destructive reset.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
SET LOCAL TIME ZONE 'UTC';
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 1. Identity and providers
CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text NOT NULL CHECK (email = btrim(email) AND position('@' in email) > 1),
    password_hash text CHECK (length(password_hash) > 0),
    full_name text NOT NULL,
    phone text,
    email_verified_at timestamptz,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','locked','archived')),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_ci ON users (lower(email));

CREATE TABLE roles (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE
);
INSERT INTO roles(code) VALUES ('customer'),('seller'),('service_provider'),('technician'),('admin');

CREATE TABLE user_roles (
    user_id uuid REFERENCES users,
    role_id uuid REFERENCES roles,
    PRIMARY KEY (user_id, role_id)
);
CREATE TABLE user_tokens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users,
    purpose text NOT NULL CHECK (purpose IN ('refresh','verify_email','reset_password')),
    token_hash text NOT NULL UNIQUE,
    family_id uuid NOT NULL DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
    revoked_at timestamptz
);
CREATE INDEX tokens_family ON user_tokens(family_id);
CREATE TABLE addresses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users,
    recipient text NOT NULL,
    phone text NOT NULL,
    address_line text NOT NULL,
    city text NOT NULL,
    is_default boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX addresses_default ON addresses(user_id) WHERE is_default;

CREATE TABLE providers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    city text NOT NULL,
    address_line text NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected','suspended')),
    verified_at timestamptz,
    verified_by uuid REFERENCES users,
    is_demo boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (status <> 'verified' OR (verified_at IS NOT NULL AND verified_by IS NOT NULL))
);
CREATE INDEX providers_area ON providers(city,status);
CREATE TABLE provider_members (
    provider_id uuid REFERENCES providers,
    user_id uuid REFERENCES users,
    member_role text NOT NULL CHECK (member_role IN ('owner','manager','staff')),
    active boolean NOT NULL DEFAULT true,
    PRIMARY KEY (provider_id,user_id)
);
CREATE TABLE seller_profiles (
    provider_id uuid PRIMARY KEY REFERENCES providers,
    return_policy text
);
CREATE TABLE service_profiles (
    provider_id uuid PRIMARY KEY REFERENCES providers,
    specialties text[] NOT NULL DEFAULT '{}',
    opening_hours jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE technicians (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_id uuid NOT NULL REFERENCES service_profiles,
    user_id uuid NOT NULL,
    active boolean NOT NULL DEFAULT true,
    skills text[] NOT NULL DEFAULT '{}',
    FOREIGN KEY (provider_id,user_id) REFERENCES provider_members,
    UNIQUE (provider_id,user_id),
    UNIQUE (id,provider_id,user_id)
);

-- 2. Devices, catalog, verified mappings
CREATE TABLE device_types (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE
);
INSERT INTO device_types(code) VALUES ('laptop'),('pc');
CREATE TABLE brands (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL UNIQUE
);
CREATE TABLE device_models (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    device_type_id uuid NOT NULL REFERENCES device_types,
    brand_id uuid NOT NULL REFERENCES brands,
    model text NOT NULL,
    specifications jsonb NOT NULL DEFAULT '{}',
    source_ref text NOT NULL,
    UNIQUE (brand_id,device_type_id,model)
);
CREATE INDEX models_name ON device_models(lower(model));
CREATE TABLE categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE,
    name text NOT NULL
);
INSERT INTO categories(code,name) VALUES
 ('RAM','RAM'),('SSD','Ổ SSD'),('HDD','Ổ HDD'),('LAPTOP_BATTERY','Pin laptop'),
 ('CHARGER','Sạc'),('FAN','Quạt'),('SCREEN','Màn hình'),('KEYBOARD','Bàn phím'),('PSU','Bộ nguồn');

CREATE TABLE products (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_id uuid NOT NULL REFERENCES seller_profiles,
    category_id uuid NOT NULL REFERENCES categories,
    brand_id uuid NOT NULL REFERENCES brands,
    sku text NOT NULL CHECK (btrim(sku) <> ''),
    name text NOT NULL,
    description text,
    image_url text,
    price bigint CHECK (price >= 0),
    price_as_of timestamptz NOT NULL DEFAULT now(),
    warranty_months integer NOT NULL DEFAULT 0 CHECK (warranty_months >= 0),
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','published','rejected','archived')),
    reviewed_by uuid REFERENCES users,
    reviewed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (provider_id,sku),
    UNIQUE (id,provider_id),
    CHECK (status <> 'published' OR (reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL))
);
CREATE INDEX products_filter ON products(category_id,brand_id,price) WHERE status='published';
CREATE INDEX products_price ON products(price);
CREATE INDEX products_search ON products USING gin(to_tsvector('simple', name || ' ' || sku));
CREATE TABLE product_specifications (
    product_id uuid REFERENCES products,
    name text,
    value text NOT NULL,
    PRIMARY KEY (product_id,name)
);
CREATE TABLE product_compatibility (
    product_id uuid REFERENCES products,
    device_model_id uuid REFERENCES device_models,
    status text NOT NULL DEFAULT 'unknown' CHECK (status IN ('unknown','verified','incompatible')),
    requirements jsonb NOT NULL DEFAULT '{}',
    source_ref text,
    reviewed_by uuid REFERENCES users,
    reviewed_at timestamptz,
    PRIMARY KEY (product_id,device_model_id),
    CHECK (status = 'unknown' OR (nullif(btrim(source_ref),'') IS NOT NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX compatibility_model ON product_compatibility(device_model_id,status);

CREATE TABLE inventories (
    product_id uuid PRIMARY KEY REFERENCES products,
    on_hand integer NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
    reserved integer NOT NULL DEFAULT 0 CHECK (reserved BETWEEN 0 AND on_hand),
    available integer GENERATED ALWAYS AS (on_hand - reserved) STORED
);
CREATE FUNCTION init_inventory() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO inventories(product_id) VALUES (NEW.id);
    RETURN NEW;
END $$;
CREATE TRIGGER inventory_for_product AFTER INSERT ON products FOR EACH ROW EXECUTE FUNCTION init_inventory();
CREATE FUNCTION stamp_price() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.price_as_of := clock_timestamp();
    RETURN NEW;
END $$;
CREATE TRIGGER reprice BEFORE UPDATE OF price ON products FOR EACH ROW
    WHEN (OLD.price IS DISTINCT FROM NEW.price) EXECUTE FUNCTION stamp_price();

CREATE VIEW catalog AS
SELECT p.id, p.sku, p.name, p.description, p.image_url, p.price, p.price_as_of, p.warranty_months,
       b.name AS brand, c.name AS category, c.code AS category_code, v.name AS seller, v.is_demo, i.available
FROM products p JOIN inventories i ON i.product_id=p.id JOIN brands b ON b.id=p.brand_id
JOIN categories c ON c.id=p.category_id JOIN providers v ON v.id=p.provider_id
WHERE p.status='published' AND v.status='verified';

-- 3. Knowledge, conversation and analysis snapshots
CREATE TABLE fault_categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL UNIQUE
);
CREATE TABLE faults (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    fault_category_id uuid NOT NULL REFERENCES fault_categories,
    code text NOT NULL UNIQUE,
    name text NOT NULL
);
CREATE TABLE fault_part_mappings (
    fault_id uuid REFERENCES faults,
    category_id uuid REFERENCES categories,
    source_ref text NOT NULL,
    PRIMARY KEY (fault_id,category_id)
);
CREATE TABLE knowledge_documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL,
    title text NOT NULL,
    version text NOT NULL,
    source_url text NOT NULL,
    metadata jsonb NOT NULL DEFAULT '{}',
    is_demo boolean NOT NULL DEFAULT false,
    reviewed_at timestamptz,
    reviewed_by uuid REFERENCES users,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','archived')),
    CHECK (status <> 'approved' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
    UNIQUE (code,version)
);
CREATE TABLE knowledge_chunks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    doc_id uuid NOT NULL REFERENCES knowledge_documents,
    chunk_no integer NOT NULL CHECK (chunk_no >= 0),
    content text NOT NULL,
    embedding_model text,
    UNIQUE (doc_id,chunk_no)
);
-- The embedding model and its dimensionality have not been selected in the SRS.
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_available_extensions WHERE name='vector') THEN
        CREATE EXTENSION IF NOT EXISTS vector;
        ALTER TABLE knowledge_chunks ADD COLUMN embedding vector;
    ELSE
        ALTER TABLE knowledge_chunks ADD COLUMN embedding real[];
        RAISE NOTICE 'pgvector unavailable. See docs/database.md after installing pgvector.';
    END IF;
END $$;
CREATE VIEW approved_knowledge AS
SELECT k.*, d.code, d.version, d.source_url, d.is_demo
FROM knowledge_chunks k JOIN knowledge_documents d ON d.id=k.doc_id WHERE d.status='approved';

CREATE TABLE ai_conversations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users,
    device_model_id uuid REFERENCES device_models,
    device_description text,
    created_at timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz,
    UNIQUE (id,user_id)
);
CREATE TABLE ai_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id uuid NOT NULL REFERENCES ai_conversations,
    sender text NOT NULL CHECK (sender IN ('user','assistant')),
    content text NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 16000),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX messages_thread ON ai_messages(conversation_id,created_at);
CREATE TABLE ai_analyses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    device_model_id uuid REFERENCES device_models,
    model_version text NOT NULL,
    prompt_version text NOT NULL,
    latency_ms integer CHECK (latency_ms >= 0),
    result jsonb NOT NULL,
    disclaimer text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (conversation_id,user_id) REFERENCES ai_conversations(id,user_id),
    UNIQUE (id,user_id),
    UNIQUE (id,device_model_id)
);
CREATE TABLE analysis_sources (
    analysis_id uuid REFERENCES ai_analyses,
    chunk_id uuid REFERENCES knowledge_chunks,
    relevance real,
    PRIMARY KEY (analysis_id,chunk_id)
);
CREATE TABLE ai_recommendations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    analysis_id uuid NOT NULL REFERENCES ai_analyses,
    option_no integer NOT NULL CHECK (option_no > 0),
    fault_id uuid REFERENCES faults,
    priority text CHECK (priority IN ('high','medium','low')),
    category_id uuid REFERENCES categories,
    product_id uuid REFERENCES products,
    device_model_id uuid REFERENCES device_models,
    compatibility_status text NOT NULL DEFAULT 'unknown' CHECK (compatibility_status IN ('unknown','verified','incompatible')),
    quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
    unit_price bigint CHECK (unit_price >= 0),
    price_as_of timestamptz,
    available_stock integer CHECK (available_stock >= 0),
    labor_min bigint CHECK (labor_min >= 0),
    labor_max bigint CHECK (labor_max >= labor_min),
    fees bigint CHECK (fees >= 0),
    advice text NOT NULL,
    FOREIGN KEY (analysis_id,device_model_id) REFERENCES ai_analyses(id,device_model_id),
    FOREIGN KEY (product_id,device_model_id) REFERENCES product_compatibility,
    CHECK ((labor_min IS NULL) = (labor_max IS NULL)),
    CHECK (product_id IS NULL OR device_model_id IS NOT NULL),
    CHECK (compatibility_status <> 'verified' OR product_id IS NOT NULL),
    CHECK (unit_price IS NULL OR (price_as_of IS NOT NULL AND product_id IS NOT NULL))
);
CREATE FUNCTION snapshot_recommendation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.product_id IS NOT NULL THEN
        SELECT c.status, p.price, p.price_as_of, p.available, pr.category_id
        INTO STRICT NEW.compatibility_status, NEW.unit_price, NEW.price_as_of, NEW.available_stock, NEW.category_id
        FROM catalog p JOIN product_compatibility c ON c.product_id=p.id
        JOIN products pr ON pr.id=p.id
        WHERE p.id=NEW.product_id AND c.device_model_id=NEW.device_model_id AND c.status='verified';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER recommendation_snapshot BEFORE INSERT OR UPDATE OF product_id,device_model_id,compatibility_status,unit_price,price_as_of,available_stock
    ON ai_recommendations FOR EACH ROW EXECUTE FUNCTION snapshot_recommendation();

-- 4. Repair and appointment lifecycle
CREATE TABLE service_prices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_id uuid NOT NULL REFERENCES service_profiles,
    category_id uuid REFERENCES categories,
    service_name text NOT NULL,
    labor_min bigint NOT NULL CHECK (labor_min >= 0),
    labor_max bigint NOT NULL CHECK (labor_max >= labor_min),
    inspection_fee bigint NOT NULL DEFAULT 0 CHECK (inspection_fee >= 0),
    source_ref text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    approved_at timestamptz
);
CREATE TABLE repair_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL REFERENCES users,
    device_model_id uuid REFERENCES device_models,
    device_description text NOT NULL,
    symptoms text NOT NULL,
    city text NOT NULL,
    analysis_id uuid,
    status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','quoted','scheduled','cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (analysis_id,customer_id) REFERENCES ai_analyses(id,user_id),
    UNIQUE (id,customer_id)
);
CREATE TABLE request_recipients (
    request_id uuid REFERENCES repair_requests,
    provider_id uuid REFERENCES service_profiles,
    status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','received','declined','quoted')),
    PRIMARY KEY (request_id,provider_id)
);
CREATE TABLE quotations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    version integer NOT NULL CHECK (version > 0),
    kind text NOT NULL CHECK (kind IN ('preliminary','official')),
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','rejected','expired','superseded')),
    terms text NOT NULL,
    warranty_terms text NOT NULL,
    duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
    accepted_at timestamptz,
    FOREIGN KEY (request_id,provider_id) REFERENCES request_recipients,
    UNIQUE (request_id,provider_id,version),
    UNIQUE (id,request_id,provider_id),
    CHECK ((status IN ('accepted','superseded')) = (accepted_at IS NOT NULL))
);
CREATE UNIQUE INDEX one_selected_quote ON quotations(request_id) WHERE status='accepted';
CREATE TABLE quotation_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    quotation_id uuid NOT NULL REFERENCES quotations,
    kind text NOT NULL CHECK (kind IN ('part','labor','fee')),
    description text NOT NULL,
    product_id uuid REFERENCES products,
    unit_price bigint NOT NULL CHECK (unit_price >= 0),
    quantity integer NOT NULL CHECK (quantity > 0),
    subtotal bigint GENERATED ALWAYS AS (unit_price * quantity) STORED
);
CREATE FUNCTION protect_quote() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'INSERT' AND OLD.status IN ('accepted','superseded') THEN
        IF TG_OP = 'UPDATE' AND OLD.status='accepted' AND NEW.status='superseded'
            AND to_jsonb(NEW)-'status' = to_jsonb(OLD)-'status' THEN
            RETURN NEW;
        END IF;
        RAISE EXCEPTION 'Accepted quote is immutable' USING ERRCODE='23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF NEW.status='superseded' THEN RAISE EXCEPTION 'Only accepted quotes can be superseded'; END IF;
    IF NEW.status='accepted' THEN
        NEW.accepted_at := clock_timestamp();
        IF NEW.expires_at <= NEW.accepted_at OR NOT EXISTS
            (SELECT FROM quotation_items WHERE quotation_id=NEW.id) THEN
            RAISE EXCEPTION 'Expired or empty quote' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER lock_quote BEFORE INSERT OR UPDATE OR DELETE ON quotations
    FOR EACH ROW EXECUTE FUNCTION protect_quote();
CREATE FUNCTION protect_quote_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='UPDATE' AND NEW.quotation_id <> OLD.quotation_id THEN
        RAISE EXCEPTION 'Cannot transfer a quote item';
    END IF;
    IF (SELECT status FROM quotations WHERE id=coalesce(NEW.quotation_id,OLD.quotation_id) FOR UPDATE) <> 'draft' THEN
        RAISE EXCEPTION 'Only draft quote items can change' USING ERRCODE='23514';
    END IF;
    RETURN coalesce(NEW,OLD);
END $$;
CREATE TRIGGER lock_quote_line BEFORE INSERT OR UPDATE OR DELETE ON quotation_items
    FOR EACH ROW EXECUTE FUNCTION protect_quote_line();

CREATE TABLE appointments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    quotation_id uuid NOT NULL,
    request_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    technician_id uuid NOT NULL,
    technician_user_id uuid NOT NULL,
    start_at timestamptz NOT NULL,
    end_at timestamptz NOT NULL CHECK (end_at > start_at),
    status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','in_progress','completed','cancelled')),
    FOREIGN KEY (quotation_id,request_id,provider_id) REFERENCES quotations(id,request_id,provider_id),
    FOREIGN KEY (technician_id,provider_id,technician_user_id) REFERENCES technicians(id,provider_id,user_id),
    UNIQUE (id,request_id,provider_id),
    EXCLUDE USING gist (technician_user_id WITH =, tstzrange(start_at,end_at,'[)') WITH &&)
        WHERE (status IN ('scheduled','in_progress'))
);
CREATE UNIQUE INDEX one_active_visit ON appointments(request_id) WHERE status IN ('scheduled','in_progress');
CREATE FUNCTION validate_appointment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status='scheduled' THEN
        PERFORM FROM quotations q JOIN providers p ON p.id=q.provider_id
        JOIN technicians t ON t.provider_id=p.id JOIN provider_members m ON (m.provider_id,m.user_id)=(t.provider_id,t.user_id)
        WHERE q.id=NEW.quotation_id AND q.status='accepted' AND q.expires_at > clock_timestamp()
            AND p.status='verified' AND t.id=NEW.technician_id AND t.active AND m.active FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Invalid quote or technician' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_booking BEFORE INSERT OR UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION validate_appointment();

CREATE TABLE repair_orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    appointment_id uuid NOT NULL UNIQUE,
    request_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    official_quotation_id uuid,
    inspection_result text,
    test_result text,
    accepted_at timestamptz,
    status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','inspecting','awaiting_approval','repairing',
        'awaiting_additional_approval','testing','awaiting_acceptance','awaiting_settlement','completed','cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (appointment_id,request_id,provider_id) REFERENCES appointments(id,request_id,provider_id),
    CONSTRAINT repair_visit_unique UNIQUE (appointment_id,request_id,provider_id),
    FOREIGN KEY (request_id,customer_id) REFERENCES repair_requests(id,customer_id),
    FOREIGN KEY (official_quotation_id,request_id,provider_id) REFERENCES quotations(id,request_id,provider_id),
    UNIQUE (id,provider_id,customer_id),
    UNIQUE (id,customer_id)
);
CREATE TABLE repair_change_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    repair_order_id uuid NOT NULL REFERENCES repair_orders,
    reason text NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    created_at timestamptz NOT NULL DEFAULT now(),
    decided_at timestamptz,
    CHECK ((status='pending') = (decided_at IS NULL)),
    UNIQUE (id,repair_order_id)
);
CREATE TABLE repair_change_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    change_request_id uuid NOT NULL REFERENCES repair_change_requests,
    description text NOT NULL,
    product_id uuid REFERENCES products,
    unit_price bigint NOT NULL CHECK (unit_price >= 0),
    quantity integer NOT NULL CHECK (quantity > 0)
);

-- 5. Commerce and inventory
CREATE TABLE carts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL UNIQUE REFERENCES users,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE cart_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    cart_id uuid NOT NULL REFERENCES carts ON DELETE CASCADE,
    product_id uuid NOT NULL REFERENCES products,
    quantity integer NOT NULL CHECK (quantity > 0),
    seen_price bigint NOT NULL CHECK (seen_price >= 0),
    UNIQUE (cart_id,product_id)
);
CREATE TABLE favorites (
    user_id uuid REFERENCES users,
    product_id uuid REFERENCES products,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id,product_id)
);
CREATE TABLE checkout_groups (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL REFERENCES users,
    shipping_address jsonb NOT NULL CHECK (jsonb_typeof(shipping_address)='object'),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id,customer_id)
);
CREATE TABLE orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    checkout_group_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    provider_id uuid NOT NULL REFERENCES seller_profiles,
    repair_order_id uuid,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','processing','shipping',
        'delivered','delivery_failed','completed','cancelled','return_requested','returned')),
    shipping_fee bigint NOT NULL DEFAULT 0 CHECK (shipping_fee >= 0),
    discount bigint NOT NULL DEFAULT 0 CHECK (discount >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (checkout_group_id,customer_id) REFERENCES checkout_groups(id,customer_id),
    FOREIGN KEY (repair_order_id,provider_id,customer_id) REFERENCES repair_orders(id,provider_id,customer_id),
    UNIQUE (checkout_group_id,provider_id),
    UNIQUE (id,provider_id)
);
CREATE TABLE order_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    product_id uuid NOT NULL,
    sku text NOT NULL,
    product_name text NOT NULL,
    unit_price bigint NOT NULL CHECK (unit_price >= 0),
    quantity integer NOT NULL CHECK (quantity > 0),
    warranty_months integer NOT NULL CHECK (warranty_months >= 0),
    subtotal bigint GENERATED ALWAYS AS (unit_price * quantity) STORED,
    FOREIGN KEY (order_id,provider_id) REFERENCES orders(id,provider_id),
    FOREIGN KEY (product_id,provider_id) REFERENCES products(id,provider_id),
    UNIQUE (order_id,product_id),
    UNIQUE (id,product_id,quantity)
);
CREATE VIEW order_totals AS
SELECT o.id AS order_id, o.checkout_group_id, sum(i.subtotal)::bigint AS items_total,
    o.shipping_fee, o.discount, sum(i.subtotal)::bigint + o.shipping_fee - o.discount AS total
FROM orders o JOIN order_items i ON i.order_id=o.id GROUP BY o.id;

CREATE FUNCTION capture_order_item() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p products;
BEGIN
    IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Order snapshots are immutable' USING ERRCODE='23514'; END IF;
    PERFORM FROM orders WHERE id=NEW.order_id AND status='pending' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Order is not pending' USING ERRCODE='23514'; END IF;
    SELECT pr.* INTO p FROM products pr JOIN providers v ON v.id=pr.provider_id
    WHERE pr.id=NEW.product_id AND pr.status='published' AND v.status='verified' FOR SHARE;
    IF NOT FOUND OR p.price IS NULL OR NEW.unit_price IS DISTINCT FROM p.price THEN
        RAISE EXCEPTION 'Unavailable product or price changed' USING ERRCODE='23514';
    END IF;
    NEW.sku := p.sku;
    NEW.product_name := p.name;
    NEW.warranty_months := p.warranty_months;
    RETURN NEW;
END $$;
CREATE TRIGGER order_snapshot BEFORE INSERT OR UPDATE OR DELETE ON order_items
    FOR EACH ROW EXECUTE FUNCTION capture_order_item();

CREATE TABLE stock_reservations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_item_id uuid NOT NULL UNIQUE,
    product_id uuid NOT NULL REFERENCES inventories,
    quantity integer NOT NULL CHECK (quantity > 0),
    status text NOT NULL DEFAULT 'held' CHECK (status IN ('held','released','consumed','expired')),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
    CONSTRAINT held_line_unique UNIQUE (order_item_id,product_id,quantity),
    FOREIGN KEY (order_item_id,product_id,quantity) REFERENCES order_items(id,product_id,quantity)
);
CREATE INDEX reservations_due ON stock_reservations(expires_at) WHERE status='held';
CREATE TABLE stock_movements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id uuid NOT NULL REFERENCES inventories,
    reservation_id uuid REFERENCES stock_reservations,
    delta_on_hand integer NOT NULL,
    delta_reserved integer NOT NULL,
    reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (delta_on_hand <> 0 OR delta_reserved <> 0)
);
-- AFTER triggers avoid changing inventory on INSERT ... ON CONFLICT DO NOTHING.
CREATE FUNCTION apply_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE hand_delta integer := 0;
DECLARE held_delta integer;
BEGIN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Use released status'; END IF;
    IF TG_OP='INSERT' THEN
        IF NEW.status <> 'held' OR NEW.expires_at <= clock_timestamp() THEN
            RAISE EXCEPTION 'Expected new unexpired hold' USING ERRCODE='23514';
        END IF;
        PERFORM FROM orders o JOIN order_items i ON i.order_id=o.id
            WHERE i.id=NEW.order_item_id AND o.status='pending' FOR UPDATE OF o;
        IF NOT FOUND THEN RAISE EXCEPTION 'Order is not pending' USING ERRCODE='23514'; END IF;
        held_delta := NEW.quantity;
    ELSE
        IF to_jsonb(NEW)-'status' <> to_jsonb(OLD)-'status' THEN RAISE EXCEPTION 'Immutable reservation'; END IF;
        IF OLD.status=NEW.status THEN RETURN NEW; END IF;
        IF OLD.status <> 'held' OR (NEW.status='consumed' AND OLD.expires_at <= clock_timestamp()) THEN
            RAISE EXCEPTION 'Invalid reservation transition' USING ERRCODE='23514';
        END IF;
        held_delta := -NEW.quantity;
        IF NEW.status='consumed' THEN hand_delta := -NEW.quantity; END IF;
    END IF;
    UPDATE inventories SET reserved=reserved+held_delta, on_hand=on_hand+hand_delta
        WHERE product_id=NEW.product_id AND available >= held_delta;
    IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient stock' USING ERRCODE='23514'; END IF;
    INSERT INTO stock_movements(product_id,reservation_id,delta_on_hand,delta_reserved,reason)
    VALUES (NEW.product_id,NEW.id,hand_delta,held_delta,NEW.status);
    RETURN NEW;
END $$;
CREATE TRIGGER reserve_stock AFTER INSERT OR UPDATE OR DELETE ON stock_reservations
    FOR EACH ROW EXECUTE FUNCTION apply_reservation();
CREATE FUNCTION expire_reservations() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
DECLARE cutoff timestamptz := clock_timestamp();
BEGIN
    UPDATE stock_reservations SET status='expired' WHERE status='held' AND expires_at <= cutoff;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $$;
CREATE FUNCTION cancel_holds() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE stock_reservations r SET status='released' FROM order_items i
        WHERE r.order_item_id=i.id AND i.order_id=NEW.id AND r.status='held';
    RETURN NEW;
END $$;
CREATE TRIGGER release_cancelled AFTER UPDATE OF status ON orders FOR EACH ROW
    WHEN (NEW.status='cancelled' AND OLD.status <> NEW.status) EXECUTE FUNCTION cancel_holds();

CREATE TABLE repair_order_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    repair_order_id uuid NOT NULL REFERENCES repair_orders,
    change_request_id uuid,
    product_id uuid REFERENCES products,
    purchased_item_id uuid UNIQUE REFERENCES order_items,
    description text NOT NULL,
    quantity integer NOT NULL CHECK (quantity > 0),
    unit_price bigint NOT NULL CHECK (unit_price >= 0),
    subtotal bigint GENERATED ALWAYS AS (unit_price * quantity) STORED,
    FOREIGN KEY (change_request_id,repair_order_id) REFERENCES repair_change_requests(id,repair_order_id),
    CHECK (purchased_item_id IS NULL OR (unit_price=0 AND product_id IS NOT NULL))
);
CREATE FUNCTION check_repair_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.change_request_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM repair_change_requests WHERE id=NEW.change_request_id AND status='approved'
    ) THEN RAISE EXCEPTION 'Unapproved change' USING ERRCODE='23514'; END IF;
    IF NEW.purchased_item_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM order_items i JOIN orders o ON i.order_id=o.id
        WHERE i.id=NEW.purchased_item_id AND o.repair_order_id=NEW.repair_order_id
            AND i.product_id=NEW.product_id AND i.quantity >= NEW.quantity
    ) THEN RAISE EXCEPTION 'Invalid installation bundle' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER validate_work BEFORE INSERT OR UPDATE ON repair_order_items FOR EACH ROW EXECUTE FUNCTION check_repair_item();

-- 6. Billing and idempotency
CREATE TABLE payments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    checkout_group_id uuid REFERENCES checkout_groups,
    repair_order_id uuid REFERENCES repair_orders,
    method text NOT NULL CHECK (method IN ('cod','cash','vnpay_sandbox')),
    amount bigint NOT NULL CHECK (amount >= 0),
    currency text NOT NULL DEFAULT 'VND' CHECK (currency='VND'),
    status text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','pending','paid','failed','expired','refund_pending','refunded')),
    refund_allocated bigint NOT NULL DEFAULT 0 CHECK (refund_allocated BETWEEN 0 AND amount),
    refunded bigint NOT NULL DEFAULT 0 CHECK (refunded BETWEEN 0 AND refund_allocated),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(checkout_group_id,repair_order_id)=1)
);
CREATE UNIQUE INDEX IF NOT EXISTS payments_checkout_current ON payments(checkout_group_id)
    WHERE checkout_group_id IS NOT NULL AND status NOT IN ('expired','failed');
CREATE UNIQUE INDEX IF NOT EXISTS payments_repair_current ON payments(repair_order_id)
    WHERE repair_order_id IS NOT NULL AND status NOT IN ('expired','failed');
CREATE TABLE payment_transactions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id uuid NOT NULL REFERENCES payments,
    gateway text NOT NULL,
    provider_transaction_id text NOT NULL,
    status text NOT NULL CHECK (status IN ('pending','succeeded','failed','reconciliation_required')),
    amount bigint NOT NULL CHECK (amount >= 0),
    received_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (gateway,provider_transaction_id)
);
CREATE UNIQUE INDEX one_successful_capture ON payment_transactions(payment_id) WHERE status='succeeded';
CREATE TABLE refunds (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id uuid NOT NULL REFERENCES payments,
    reference text NOT NULL UNIQUE,
    amount bigint NOT NULL CHECK (amount > 0),
    reason text NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed')),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION apply_refund() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE allocated bigint := 0;
BEGIN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Keep refund history'; END IF;
    IF TG_OP='INSERT' THEN
        IF NEW.status <> 'failed' THEN allocated := NEW.amount; END IF;
    ELSE
        IF OLD.status <> 'pending' OR to_jsonb(NEW)-'status' <> to_jsonb(OLD)-'status' THEN
            RAISE EXCEPTION 'Immutable refund' USING ERRCODE='23514';
        END IF;
        IF NEW.status='failed' THEN allocated := -NEW.amount; END IF;
    END IF;
    UPDATE payments SET refund_allocated=refund_allocated+allocated,
        refunded=refunded+CASE WHEN NEW.status='succeeded' THEN NEW.amount ELSE 0 END
    WHERE id=NEW.payment_id AND status IN ('paid','refund_pending');
    IF NOT FOUND THEN RAISE EXCEPTION 'Payment has not been captured' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER update_refunds AFTER INSERT OR UPDATE OR DELETE ON refunds FOR EACH ROW EXECUTE FUNCTION apply_refund();
CREATE TABLE idempotency_keys (
    user_id uuid REFERENCES users,
    operation text,
    request_key varchar(255),
    request_hash text NOT NULL,
    response_status integer,
    resource_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id,operation,request_key)
);

-- 7. After-sales
CREATE TABLE warranties (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL REFERENCES users,
    order_item_id uuid REFERENCES order_items,
    repair_order_id uuid REFERENCES repair_orders,
    terms text NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
    CHECK (num_nonnulls(order_item_id,repair_order_id)=1),
    UNIQUE (id,customer_id)
);
CREATE TABLE warranty_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    warranty_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    description text NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','ready','rejected','resolved')),
    resolution text,
    due_on date,
    outcome text CHECK (outcome IN ('repaired','replaced','refunded','no_fault')),
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (warranty_id,customer_id) REFERENCES warranties(id,customer_id)
);
CREATE TABLE warranty_request_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    warranty_request_id uuid NOT NULL REFERENCES warranty_requests,
    status text NOT NULL,
    note text NOT NULL,
    due_on date,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION check_warranty() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.created_at := clock_timestamp();
    IF NOT EXISTS (SELECT FROM warranties WHERE id=NEW.warranty_id AND NEW.created_at >= starts_at AND NEW.created_at < ends_at)
        THEN RAISE EXCEPTION 'Warranty not active' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_claim BEFORE INSERT ON warranty_requests FOR EACH ROW EXECUTE FUNCTION check_warranty();
CREATE TABLE product_reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL REFERENCES users,
    order_item_id uuid NOT NULL UNIQUE REFERENCES order_items,
    rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE service_reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL REFERENCES users,
    repair_order_id uuid NOT NULL UNIQUE REFERENCES repair_orders,
    rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION check_after_sale() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (to_jsonb(NEW)->>'order_item_id') IS NOT NULL THEN
        PERFORM FROM order_items i JOIN orders o ON o.id=i.order_id
        WHERE i.id=NEW.order_item_id AND o.customer_id=NEW.customer_id AND o.status='completed';
    ELSE
        PERFORM FROM repair_orders WHERE id=NEW.repair_order_id AND customer_id=NEW.customer_id
            AND status='completed' AND accepted_at IS NOT NULL;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'Completed purchase required' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_product_review BEFORE INSERT OR UPDATE ON product_reviews FOR EACH ROW EXECUTE FUNCTION check_after_sale();
CREATE TRIGGER check_service_review BEFORE INSERT OR UPDATE ON service_reviews FOR EACH ROW EXECUTE FUNCTION check_after_sale();
CREATE TRIGGER check_coverage BEFORE INSERT OR UPDATE ON warranties FOR EACH ROW EXECUTE FUNCTION check_after_sale();
CREATE TABLE disputes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL REFERENCES users,
    order_id uuid REFERENCES orders,
    repair_order_id uuid REFERENCES repair_orders,
    description text NOT NULL,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','resolved','closed')),
    resolution text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(order_id,repair_order_id)=1)
);

-- 8. Notifications and audit. Only selected fields are logged.
CREATE TABLE notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users,
    kind text NOT NULL,
    body text NOT NULL,
    resource_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz
);
CREATE INDEX inbox ON notifications(user_id,created_at DESC);
CREATE TABLE audit_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id uuid REFERENCES users,
    entity text NOT NULL,
    action text NOT NULL,
    before_values jsonb,
    after_values jsonb,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX audit_history ON audit_logs(entity,created_at DESC);
CREATE FUNCTION audit_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE fields text[] := ARRAY['id','user_id','role_id','provider_id','member_role','status','price',
    'amount','refunded','product_id','on_hand','reserved','rating','version','unit_price','quantity','active'];
BEGIN
    INSERT INTO audit_logs(actor_id,entity,action,before_values,after_values) VALUES
    (nullif(current_setting('app.actor_id',true),'')::uuid,TG_TABLE_NAME,TG_OP,
        (SELECT jsonb_object_agg(key,value) FROM jsonb_each(to_jsonb(OLD)) WHERE key=ANY(fields)),
        (SELECT jsonb_object_agg(key,value) FROM jsonb_each(to_jsonb(NEW)) WHERE key=ANY(fields)));
    RETURN NULL;
END $$;
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['users','user_roles','providers','provider_members','products','inventories',
        'orders','quotations','quotation_items','appointments','repair_orders','repair_change_requests',
        'payments','payment_transactions','refunds','product_reviews','service_reviews'] LOOP
        EXECUTE format('CREATE TRIGGER audit_changes AFTER INSERT OR UPDATE OR DELETE ON %I
            FOR EACH ROW EXECUTE FUNCTION audit_event()', t);
    END LOOP;
END $$;

-- Index referencing columns unless the leading column is already covered.
DO $$
DECLARE fk record;
BEGIN
    FOR fk IN
        SELECT DISTINCT c.conrelid::regclass AS tbl, a.attname AS col
        FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
        WHERE c.contype='f' AND c.connamespace='public'::regnamespace
          AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid AND i.indkey[0]=a.attnum AND i.indpred IS NULL)
    LOOP
        EXECUTE format('CREATE INDEX ON %s (%I)', fk.tbl, fk.col);
    END LOOP;
END $$;
COMMIT;
