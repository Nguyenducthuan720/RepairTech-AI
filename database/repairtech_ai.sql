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
    is_walk_in boolean NOT NULL DEFAULT false,
    roles text[] NOT NULL DEFAULT '{customer}'
        CHECK (roles <@ ARRAY['customer','seller','service_provider','technician','admin']),
    -- Delivery addresses: [{id, recipient, phone, address_line, city, is_default}]
    addresses jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(addresses)='array'),
    favorite_ids uuid[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_ci ON users (lower(email));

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
CREATE TABLE providers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    city text NOT NULL,
    address_line text NOT NULL,
    hotline text,
    latitude double precision CHECK (latitude BETWEEN -90 AND 90),
    longitude double precision CHECK (longitude BETWEEN -180 AND 180),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected','suspended')),
    verified_at timestamptz,
    verified_by uuid REFERENCES users,
    is_demo boolean NOT NULL DEFAULT false,
    is_seller boolean NOT NULL DEFAULT false,
    is_service boolean NOT NULL DEFAULT false,
    return_policy text,
    specialties text[] NOT NULL DEFAULT '{}',
    opening_hours jsonb NOT NULL DEFAULT '{}',
    -- Where the shop fetches devices, for how much per trip, and the repair total that makes trips free.
    pickup_areas text[] NOT NULL DEFAULT '{}',
    pickup_fee bigint NOT NULL DEFAULT 30000 CHECK (pickup_fee >= 0),
    pickup_free_from bigint CHECK (pickup_free_from > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (status <> 'verified' OR (verified_at IS NOT NULL AND verified_by IS NOT NULL))
);
CREATE INDEX providers_area ON providers(city,status);
CREATE TABLE provider_members (
    provider_id uuid REFERENCES providers,
    user_id uuid REFERENCES users,
    member_role text NOT NULL CHECK (member_role IN ('owner','manager','staff')),
    active boolean NOT NULL DEFAULT true,
    -- Set only for members who also repair.
    technician_id uuid UNIQUE,
    technician_active boolean NOT NULL DEFAULT false,
    skills text[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (provider_id,user_id),
    UNIQUE (technician_id,provider_id,user_id),
    CHECK (NOT technician_active OR technician_id IS NOT NULL)
);
-- 2. Devices, catalog, verified mappings
CREATE TABLE device_models (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    device_type text NOT NULL CHECK (device_type IN ('laptop','pc')),
    brand text NOT NULL CHECK (btrim(brand) <> ''),
    model text NOT NULL,
    specifications jsonb NOT NULL DEFAULT '{}',
    source_ref text NOT NULL,
    UNIQUE (brand,device_type,model)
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
    provider_id uuid NOT NULL REFERENCES providers,
    category_id uuid NOT NULL REFERENCES categories,
    brand text NOT NULL CHECK (btrim(brand) <> ''),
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
    -- {"Dung lượng": "16 GB", ...}
    specifications jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(specifications)='object'),
    on_hand integer NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
    reserved integer NOT NULL DEFAULT 0 CHECK (reserved BETWEEN 0 AND on_hand),
    available integer GENERATED ALWAYS AS (on_hand - reserved) STORED,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (provider_id,sku),
    UNIQUE (id,provider_id),
    CHECK (status <> 'published' OR (reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL))
);
CREATE INDEX products_filter ON products(category_id,brand,price) WHERE status='published';
CREATE INDEX products_price ON products(price);
CREATE INDEX products_search ON products USING gin(to_tsvector('simple', name || ' ' || sku));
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

CREATE FUNCTION stamp_price() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.price_as_of := clock_timestamp();
    RETURN NEW;
END $$;
CREATE TRIGGER reprice BEFORE UPDATE OF price ON products FOR EACH ROW
    WHEN (OLD.price IS DISTINCT FROM NEW.price) EXECUTE FUNCTION stamp_price();

CREATE VIEW catalog AS
SELECT p.id, p.sku, p.name, p.description, p.image_url, p.price, p.price_as_of, p.warranty_months,
       p.brand, c.name AS category, c.code AS category_code, v.name AS seller, v.is_demo, p.available, p.specifications
FROM products p JOIN categories c ON c.id=p.category_id JOIN providers v ON v.id=p.provider_id
WHERE p.status='published' AND v.status='verified';

-- 3. Knowledge, conversation and analysis snapshots
CREATE TABLE faults (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    category text NOT NULL CHECK (btrim(category) <> ''),
    code text NOT NULL UNIQUE,
    name text NOT NULL,
    -- Part categories that can fix the fault, each with its source: {"RAM": "source"}
    parts jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(parts)='object')
);
CREATE TABLE knowledge_documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL,
    title text NOT NULL,
    version text NOT NULL,
    source_url text NOT NULL,
    metadata jsonb NOT NULL DEFAULT '{}',
    content text NOT NULL CHECK (btrim(content) <> ''),
    embedding_model text,
    is_demo boolean NOT NULL DEFAULT false,
    reviewed_at timestamptz,
    reviewed_by uuid REFERENCES users,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','archived')),
    CHECK (status <> 'approved' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
    UNIQUE (code,version)
);
-- The embedding model and its dimensionality have not been selected in the SRS.
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_available_extensions WHERE name='vector') THEN
        CREATE EXTENSION IF NOT EXISTS vector;
        ALTER TABLE knowledge_documents ADD COLUMN embedding vector;
    ELSE
        ALTER TABLE knowledge_documents ADD COLUMN embedding real[];
        RAISE NOTICE 'pgvector unavailable. See docs/database.md after installing pgvector.';
    END IF;
END $$;
CREATE VIEW approved_knowledge AS
SELECT id, content, embedding_model, embedding, code, version, source_url, is_demo
FROM knowledge_documents WHERE status='approved';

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
    -- [{doc_id, relevance}]
    sources jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(sources)='array'),
    -- [{option_no, fault_id, priority, category_id, product_id, compatibility_status, quantity, unit_price, ...}]
    recommendations jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(recommendations)='array'),
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (conversation_id,user_id) REFERENCES ai_conversations(id,user_id),
    UNIQUE (id,user_id)
);
-- Price, stock and compatibility are read here, never taken from the AI.
CREATE FUNCTION snapshot_recommendations() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE item jsonb;
DECLARE live jsonb;
DECLARE done jsonb := '[]';
BEGIN
    FOR item IN SELECT value FROM jsonb_array_elements(NEW.recommendations) LOOP
        IF item->>'product_id' IS NOT NULL THEN
            SELECT jsonb_build_object('compatibility_status',c.status,'unit_price',p.price,'price_as_of',p.price_as_of,
                'available_stock',p.available,'category_id',pr.category_id,'device_model_id',c.device_model_id)
            INTO STRICT live
            FROM catalog p JOIN product_compatibility c ON c.product_id=p.id JOIN products pr ON pr.id=p.id
            WHERE p.id=(item->>'product_id')::uuid AND c.device_model_id=NEW.device_model_id AND c.status='verified';
            item := item || live;
        ELSIF item->>'unit_price' IS NOT NULL OR item->>'compatibility_status'='verified' THEN
            RAISE EXCEPTION 'Recommendation without a product' USING ERRCODE='23514';
        END IF;
        done := done || jsonb_build_array(item);
    END LOOP;
    NEW.recommendations := done;
    RETURN NEW;
END $$;
CREATE TRIGGER recommendation_snapshot BEFORE INSERT OR UPDATE OF recommendations,device_model_id
    ON ai_analyses FOR EACH ROW EXECUTE FUNCTION snapshot_recommendations();

-- 4. Repair and appointment lifecycle
CREATE TABLE service_prices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_id uuid NOT NULL REFERENCES providers,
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
    origin text NOT NULL DEFAULT 'web' CHECK (origin IN ('web','counter')),
    customer_group text CHECK (customer_group IN ('bought_elsewhere','out_of_warranty','on_site_care')),
    service_mode text NOT NULL DEFAULT 'at_store' CHECK (service_mode IN ('at_store','on_site','pickup')),
    visit_address text,
    contact_phone text,
    distance_km double precision CHECK (distance_km >= 0),
    needs_consult boolean NOT NULL DEFAULT false,
    serial_number text,
    intake_note text,
    awaiting_callback boolean NOT NULL DEFAULT false,
    -- Shops that were sent the request, and how they answered. A quote is the third possible answer.
    recipient_ids uuid[] NOT NULL DEFAULT '{}',
    received_ids uuid[] NOT NULL DEFAULT '{}' CHECK (received_ids <@ recipient_ids),
    declined_ids uuid[] NOT NULL DEFAULT '{}' CHECK (declined_ids <@ recipient_ids),
    status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','quoted','scheduled','cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pickup_address CHECK (service_mode <> 'pickup' OR visit_address IS NOT NULL),
    FOREIGN KEY (analysis_id,customer_id) REFERENCES ai_analyses(id,user_id),
    UNIQUE (id,customer_id)
);
CREATE INDEX requests_recipients ON repair_requests USING gin(recipient_ids);
-- Lines of a quote or a repair: [{id, kind, description, product_id, unit_price, quantity, ...}]
CREATE FUNCTION valid_lines(lines jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN jsonb_typeof(lines) <> 'array' THEN false ELSE NOT EXISTS (
        SELECT FROM jsonb_array_elements(lines) l
        WHERE coalesce(btrim(l->>'description'),'')='' OR l->>'id' IS NULL
            OR coalesce((l->>'unit_price')::bigint,-1) < 0 OR coalesce((l->>'quantity')::integer,0) <= 0
    ) END
$$;
CREATE FUNCTION lines_total(lines jsonb) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
    SELECT coalesce(sum((l->>'unit_price')::bigint * (l->>'quantity')::integer),0)::bigint FROM jsonb_array_elements(lines) l
$$;
CREATE TABLE quotations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id uuid NOT NULL REFERENCES repair_requests,
    provider_id uuid NOT NULL REFERENCES providers,
    -- Set for extra work found during a repair (kind 'change').
    repair_order_id uuid,
    version integer NOT NULL CHECK (version > 0),
    kind text NOT NULL CHECK (kind IN ('preliminary','official','change')),
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','rejected','expired','superseded')),
    terms text NOT NULL,
    warranty_terms text NOT NULL,
    duration_minutes integer NOT NULL CHECK (duration_minutes > 0 OR kind='change'),
    items jsonb NOT NULL DEFAULT '[]' CHECK (valid_lines(items)),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
    accepted_at timestamptz,
    UNIQUE (request_id,provider_id,version),
    UNIQUE (id,request_id,provider_id),
    CHECK ((status IN ('accepted','superseded')) = (accepted_at IS NOT NULL)),
    CHECK ((kind='change') = (repair_order_id IS NOT NULL))
);
CREATE UNIQUE INDEX one_selected_quote ON quotations(request_id) WHERE status='accepted' AND kind <> 'change';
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
    IF TG_OP = 'INSERT' AND NOT EXISTS
        (SELECT FROM repair_requests WHERE id=NEW.request_id AND NEW.provider_id=ANY(recipient_ids)) THEN
        RAISE EXCEPTION 'Shop was not sent this request' USING ERRCODE='23514';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.items IS DISTINCT FROM OLD.items AND OLD.status <> 'draft' THEN
        RAISE EXCEPTION 'Only draft quote items can change' USING ERRCODE='23514';
    END IF;
    IF NEW.status='superseded' THEN RAISE EXCEPTION 'Only accepted quotes can be superseded'; END IF;
    IF NEW.status='accepted' THEN
        NEW.accepted_at := clock_timestamp();
        IF (NEW.expires_at <= NEW.accepted_at AND NEW.kind <> 'change') OR jsonb_array_length(NEW.items)=0 THEN
            RAISE EXCEPTION 'Expired or empty quote' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER lock_quote BEFORE INSERT OR UPDATE OR DELETE ON quotations
    FOR EACH ROW EXECUTE FUNCTION protect_quote();
-- One booked visit and the work done in it.
CREATE TABLE repair_orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    quotation_id uuid NOT NULL,
    request_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    technician_id uuid NOT NULL,
    technician_user_id uuid NOT NULL,
    start_at timestamptz NOT NULL,
    end_at timestamptz NOT NULL CHECK (end_at > start_at),
    visit_status text NOT NULL DEFAULT 'scheduled' CHECK (visit_status IN ('scheduled','in_progress','completed','cancelled')),
    official_quotation_id uuid,
    -- Charged lines. change_id is the approved extra-work quote, purchased_item_id a part bought with the visit.
    items jsonb NOT NULL DEFAULT '[]' CHECK (valid_lines(items)),
    inspection_result text,
    test_result text,
    accepted_at timestamptz,
    -- The customer did not come to a booked visit.
    missed_at timestamptz,
    -- When the shop agreed the customer may collect the device.
    pickup_at timestamptz,
    -- When the shop phoned the customer about the price.
    called_at timestamptz,
    -- Set when the shop fetches the device: start of the two-hour window, and the terms shown at booking.
    collect_from timestamptz,
    trip_fee bigint CHECK (trip_fee >= 0),
    trip_free_from bigint,
    -- Who makes the current trip, there or back.
    courier_id uuid REFERENCES users,
    return_home boolean NOT NULL DEFAULT false,
    device_photos bytea[],
    CONSTRAINT trip_terms CHECK ((trip_fee IS NULL) = (collect_from IS NULL) AND (trip_fee IS NOT NULL OR NOT return_home)),
    status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','collected','inspecting','awaiting_approval','repairing',
        'awaiting_additional_approval','testing','awaiting_acceptance','awaiting_settlement','completed','cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (quotation_id,request_id,provider_id) REFERENCES quotations(id,request_id,provider_id),
    FOREIGN KEY (official_quotation_id,request_id,provider_id) REFERENCES quotations(id,request_id,provider_id),
    FOREIGN KEY (technician_id,provider_id,technician_user_id) REFERENCES provider_members(technician_id,provider_id,user_id),
    FOREIGN KEY (request_id,customer_id) REFERENCES repair_requests(id,customer_id),
    UNIQUE (id,provider_id,customer_id),
    UNIQUE (id,customer_id),
    EXCLUDE USING gist (technician_user_id WITH =, tstzrange(start_at,end_at,'[)') WITH &&)
        WHERE (visit_status IN ('scheduled','in_progress'))
);
ALTER TABLE quotations ADD FOREIGN KEY (repair_order_id) REFERENCES repair_orders;
CREATE UNIQUE INDEX one_active_visit ON repair_orders(request_id) WHERE visit_status IN ('scheduled','in_progress');
CREATE FUNCTION validate_visit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.visit_status='scheduled' THEN
        PERFORM FROM quotations q JOIN providers p ON p.id=q.provider_id JOIN provider_members m ON m.provider_id=p.id
        WHERE q.id=NEW.quotation_id AND q.status='accepted' AND q.expires_at > clock_timestamp()
            AND p.status='verified' AND m.technician_id=NEW.technician_id AND m.technician_active AND m.active FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Invalid quote or technician' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_booking BEFORE INSERT OR UPDATE OF quotation_id,provider_id,technician_id,technician_user_id,start_at,end_at,visit_status
    ON repair_orders FOR EACH ROW EXECUTE FUNCTION validate_visit();

-- 5. Commerce and inventory
CREATE TABLE cart_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL REFERENCES users,
    product_id uuid NOT NULL REFERENCES products,
    quantity integer NOT NULL CHECK (quantity > 0),
    seen_price bigint NOT NULL CHECK (seen_price >= 0),
    UNIQUE (customer_id,product_id)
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
    provider_id uuid NOT NULL REFERENCES providers,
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
    -- Stock held for this line. Adding a line takes the hold; it then ends once.
    hold_status text NOT NULL DEFAULT 'held' CHECK (hold_status IN ('held','released','consumed','expired')),
    hold_expires_at timestamptz NOT NULL,
    FOREIGN KEY (order_id,provider_id) REFERENCES orders(id,provider_id),
    FOREIGN KEY (product_id,provider_id) REFERENCES products(id,provider_id),
    UNIQUE (order_id,product_id)
);
CREATE INDEX holds_due ON order_items(hold_expires_at) WHERE hold_status='held';
CREATE VIEW order_totals AS
SELECT o.id AS order_id, o.checkout_group_id, sum(i.subtotal)::bigint AS items_total,
    o.shipping_fee, o.discount, sum(i.subtotal)::bigint + o.shipping_fee - o.discount AS total
FROM orders o JOIN order_items i ON i.order_id=o.id GROUP BY o.id;

CREATE FUNCTION capture_order_item() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p products;
BEGIN
    -- subtotal is generated after this trigger runs, so it is still empty in NEW.
    IF TG_OP='UPDATE' AND to_jsonb(NEW)-'hold_status'-'subtotal' = to_jsonb(OLD)-'hold_status'-'subtotal' THEN
        IF OLD.hold_status=NEW.hold_status THEN RETURN NEW; END IF;
        IF OLD.hold_status <> 'held' OR (NEW.hold_status='consumed' AND OLD.hold_expires_at <= clock_timestamp()) THEN
            RAISE EXCEPTION 'Invalid reservation transition' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
    END IF;
    IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Order snapshots are immutable' USING ERRCODE='23514'; END IF;
    IF NEW.hold_status <> 'held' OR NEW.hold_expires_at <= clock_timestamp() THEN
        RAISE EXCEPTION 'Expected new unexpired hold' USING ERRCODE='23514';
    END IF;
    PERFORM FROM orders WHERE id=NEW.order_id AND status='pending' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Order is not pending' USING ERRCODE='23514'; END IF;
    SELECT pr.* INTO p FROM products pr JOIN providers v ON v.id=pr.provider_id
    WHERE pr.id=NEW.product_id AND pr.status='published' AND v.status='verified' FOR NO KEY UPDATE OF pr FOR SHARE OF v;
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

-- The audit log on products keeps every change of on_hand and reserved, with who made it.
CREATE FUNCTION apply_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE hand_delta integer := 0;
DECLARE held_delta integer := NEW.quantity;
BEGIN
    IF TG_OP='UPDATE' THEN
        IF OLD.hold_status=NEW.hold_status THEN RETURN NEW; END IF;
        held_delta := -NEW.quantity;
        IF NEW.hold_status='consumed' THEN hand_delta := -NEW.quantity; END IF;
    END IF;
    UPDATE products SET reserved=reserved+held_delta, on_hand=on_hand+hand_delta
        WHERE id=NEW.product_id AND available >= held_delta;
    IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient stock' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER reserve_stock AFTER INSERT OR UPDATE OF hold_status ON order_items
    FOR EACH ROW EXECUTE FUNCTION apply_reservation();
CREATE FUNCTION expire_reservations() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
DECLARE cutoff timestamptz := clock_timestamp();
BEGIN
    UPDATE order_items SET hold_status='expired' WHERE hold_status='held' AND hold_expires_at <= cutoff;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $$;
CREATE FUNCTION cancel_holds() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE order_items SET hold_status='released' WHERE order_id=NEW.id AND hold_status='held';
    RETURN NEW;
END $$;
CREATE TRIGGER release_cancelled AFTER UPDATE OF status ON orders FOR EACH ROW
    WHEN (NEW.status='cancelled' AND OLD.status <> NEW.status) EXECUTE FUNCTION cancel_holds();

CREATE FUNCTION check_repair_items() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE l jsonb;
BEGIN
    IF TG_OP='UPDATE' AND NEW.items IS NOT DISTINCT FROM OLD.items THEN RETURN NEW; END IF;
    FOR l IN SELECT value FROM jsonb_array_elements(NEW.items) LOOP
        IF l->>'change_id' IS NOT NULL AND NOT EXISTS (
            SELECT FROM quotations WHERE id=(l->>'change_id')::uuid AND repair_order_id=NEW.id AND status='accepted'
        ) THEN RAISE EXCEPTION 'Unapproved change' USING ERRCODE='23514'; END IF;
        IF l->>'purchased_item_id' IS NOT NULL AND ((l->>'unit_price')::bigint <> 0 OR NOT EXISTS (
            SELECT FROM order_items i JOIN orders o ON i.order_id=o.id
            WHERE i.id=(l->>'purchased_item_id')::uuid AND o.repair_order_id=NEW.id
                AND i.product_id=(l->>'product_id')::uuid AND i.quantity >= (l->>'quantity')::integer
        )) THEN RAISE EXCEPTION 'Invalid installation bundle' USING ERRCODE='23514'; END IF;
    END LOOP;
    RETURN NEW;
END $$;
CREATE TRIGGER validate_work BEFORE INSERT OR UPDATE OF items ON repair_orders FOR EACH ROW EXECUTE FUNCTION check_repair_items();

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
    -- Cash a courier took at the customer's door, until a manager confirms it.
    taken_by uuid REFERENCES users,
    taken_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(checkout_group_id,repair_order_id)=1)
);
CREATE UNIQUE INDEX IF NOT EXISTS payments_checkout_current ON payments(checkout_group_id)
    WHERE checkout_group_id IS NOT NULL AND status NOT IN ('expired','failed');
CREATE UNIQUE INDEX IF NOT EXISTS payments_repair_current ON payments(repair_order_id)
    WHERE repair_order_id IS NOT NULL AND status NOT IN ('expired','failed');
-- Money in (capture) and money back (refund).
CREATE TABLE payment_transactions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id uuid NOT NULL REFERENCES payments,
    kind text NOT NULL DEFAULT 'capture' CHECK (kind IN ('capture','refund')),
    gateway text NOT NULL,
    provider_transaction_id text NOT NULL,
    status text NOT NULL CHECK (status IN ('pending','succeeded','failed','reconciliation_required')),
    amount bigint NOT NULL CHECK (amount >= 0),
    reason text,
    received_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (gateway,provider_transaction_id),
    CHECK (kind='capture' OR (amount > 0 AND reason IS NOT NULL AND status <> 'reconciliation_required'))
);
CREATE UNIQUE INDEX one_successful_capture ON payment_transactions(payment_id) WHERE status='succeeded' AND kind='capture';
CREATE FUNCTION apply_refund() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE allocated bigint := 0;
BEGIN
    IF TG_OP='DELETE' THEN
        IF OLD.kind='refund' THEN RAISE EXCEPTION 'Keep refund history'; END IF;
        RETURN OLD;
    END IF;
    IF NEW.kind <> 'refund' THEN RETURN NEW; END IF;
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
CREATE TRIGGER update_refunds AFTER INSERT OR UPDATE OR DELETE ON payment_transactions FOR EACH ROW EXECUTE FUNCTION apply_refund();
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
    serial_number text,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
    CHECK (num_nonnulls(order_item_id,repair_order_id)=1),
    UNIQUE (id,customer_id)
);
CREATE INDEX warranties_serial ON warranties(serial_number) WHERE serial_number IS NOT NULL;
-- What a customer asks the shop or the administrators to put right.
CREATE TABLE claims (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind text NOT NULL CHECK (kind IN ('warranty','dispute')),
    customer_id uuid NOT NULL REFERENCES users,
    warranty_id uuid,
    order_id uuid REFERENCES orders,
    repair_order_id uuid REFERENCES repair_orders,
    description text NOT NULL,
    status text NOT NULL,
    resolution text,
    due_on date,
    outcome text CHECK (outcome IN ('repaired','replaced','refunded','no_fault')),
    -- Progress of a warranty claim: [{status, note, due_on, created_at}]
    events jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(events)='array'),
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (warranty_id,customer_id) REFERENCES warranties(id,customer_id),
    CHECK (CASE kind
        WHEN 'warranty' THEN status IN ('pending','accepted','ready','rejected','resolved')
            AND warranty_id IS NOT NULL AND num_nonnulls(order_id,repair_order_id)=0
        ELSE status IN ('open','investigating','resolved','closed')
            AND warranty_id IS NULL AND num_nonnulls(order_id,repair_order_id)=1 END)
);
CREATE FUNCTION check_warranty() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.created_at := clock_timestamp();
    IF NOT EXISTS (SELECT FROM warranties WHERE id=NEW.warranty_id AND NEW.created_at >= starts_at AND NEW.created_at < ends_at)
        THEN RAISE EXCEPTION 'Warranty not active' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_claim BEFORE INSERT ON claims FOR EACH ROW WHEN (NEW.kind='warranty') EXECUTE FUNCTION check_warranty();
CREATE TABLE reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL REFERENCES users,
    order_item_id uuid UNIQUE REFERENCES order_items,
    repair_order_id uuid UNIQUE REFERENCES repair_orders,
    rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(order_item_id,repair_order_id)=1)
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
CREATE TRIGGER check_review BEFORE INSERT OR UPDATE ON reviews FOR EACH ROW EXECUTE FUNCTION check_after_sale();
-- A returned order still has to end its certificate, so only what it belongs to is checked.
CREATE TRIGGER check_coverage BEFORE INSERT OR UPDATE OF customer_id, order_item_id, repair_order_id ON warranties FOR EACH ROW EXECUTE FUNCTION check_after_sale();
-- 8. Notifications and audit. Only selected fields are logged.
CREATE TABLE notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users,
    kind text NOT NULL,
    body text NOT NULL,
    resource_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz,
    emailed_at timestamptz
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
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['users','providers','provider_members','products','orders','order_items','quotations',
        'repair_orders','payments','payment_transactions','reviews'] LOOP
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
