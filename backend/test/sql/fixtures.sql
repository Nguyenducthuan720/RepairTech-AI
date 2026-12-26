-- Fictional fixtures for isolated tests only. No account can log in.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
DO $$
DECLARE
    admin_id uuid := gen_random_uuid();
    buyer uuid := gen_random_uuid();
    owner_id uuid := gen_random_uuid();
    tech uuid := gen_random_uuid();
    shop uuid := gen_random_uuid();
    brand uuid := gen_random_uuid();
    laptop uuid := gen_random_uuid();
    pc uuid := gen_random_uuid();
    fault_group uuid := gen_random_uuid();
    battery_fault uuid := gen_random_uuid();
    doc uuid := gen_random_uuid();
BEGIN
    IF EXISTS (SELECT FROM users WHERE email='admin@demo.invalid') THEN
        RAISE NOTICE 'Demo already loaded';
        RETURN;
    END IF;
    INSERT INTO users(id,email,full_name,status) VALUES
        (admin_id,'admin@demo.invalid','Quản trị demo','locked'),
        (owner_id,'shop@demo.invalid','Chủ cửa hàng demo','locked'),
        (tech,'tech@demo.invalid','Kỹ thuật viên demo','locked'),
        (buyer,'buyer@demo.invalid','Khách hàng demo','locked');
    INSERT INTO user_roles
        SELECT CASE code WHEN 'admin' THEN admin_id WHEN 'customer' THEN buyer
                        WHEN 'technician' THEN tech ELSE owner_id END, id FROM roles;
    INSERT INTO providers(id,name,city,address_line,status,verified_at,verified_by,is_demo)
        VALUES (shop,'TechLab Demo','TP. Hồ Chí Minh','Cửa hàng giả lập','verified',now(),admin_id,true);
    INSERT INTO provider_members(provider_id,user_id,member_role) VALUES (shop,owner_id,'owner'),(shop,tech,'staff');
    INSERT INTO seller_profiles(provider_id) VALUES (shop);
    INSERT INTO service_profiles(provider_id,specialties) VALUES (shop,ARRAY['Laptop','PC']);
    INSERT INTO technicians(provider_id,user_id) VALUES (shop,tech);
    INSERT INTO brands(id,name) VALUES (brand,'Nova Demo');
    INSERT INTO device_models(id,device_type_id,brand_id,model,source_ref)
        SELECT CASE code WHEN 'laptop' THEN laptop ELSE pc END,id,brand,
            CASE code WHEN 'laptop' THEN 'Book 15' ELSE 'Tower X' END,'DEMO-001' FROM device_types;
    INSERT INTO products(provider_id,category_id,brand_id,sku,name,description,price,warranty_months,status,reviewed_by,reviewed_at)
        SELECT shop,c.id,brand,d.sku,d.name,d.description,d.price,d.months,'published',admin_id,now()
        FROM (VALUES
            ('LAPTOP_BATTERY','BAT-45','Pin laptop 45 Wh','3 cell · 11,4 V',650000,12),
            ('RAM','RAM-16','RAM DDR4 16 GB','SO-DIMM · 3200 MHz',890000,36),
            ('SSD','SSD-512','SSD NVMe 512 GB','M.2 2280 · PCIe 3.0',1050000,36),
            ('CHARGER','AC-65','Sạc USB-C 65 W','Power Delivery · 20 V',450000,12),
            ('FAN','FAN-120','Quạt tản nhiệt 120 mm','PWM · 4 chân',185000,6),
            ('PSU','PSU-550','Bộ nguồn ATX 550 W','ATX · 120 mm',1190000,24),
            ('KEYBOARD','KB-15','Bàn phím laptop 15 inch','Layout US · Có đèn nền',520000,6),
            ('SCREEN','LCD-156','Màn hình IPS 15,6 inch','Full HD · 60 Hz',1750000,12)
        ) d(code,sku,name,description,price,months) JOIN categories c ON c.code=d.code;
    UPDATE inventories i SET on_hand=CASE p.sku WHEN 'LCD-156' THEN 0 WHEN 'BAT-45' THEN 1 ELSE 8 END
        FROM products p WHERE i.product_id=p.id AND p.provider_id=shop;
    INSERT INTO stock_movements(product_id,delta_on_hand,delta_reserved,reason)
        SELECT p.id,i.on_hand,0,'demo' FROM products p JOIN inventories i ON i.product_id=p.id
        WHERE p.provider_id=shop AND i.on_hand>0;
    INSERT INTO product_compatibility(product_id,device_model_id,status,source_ref,reviewed_by,reviewed_at)
        SELECT id,CASE WHEN sku IN ('PSU-550','FAN-120') THEN pc ELSE laptop END,'verified','DEMO-001',admin_id,now()
        FROM products WHERE provider_id=shop;
    INSERT INTO product_specifications SELECT id,'Dung lượng','45 Wh' FROM products WHERE provider_id=shop AND sku='BAT-45';
    INSERT INTO service_prices(provider_id,category_id,service_name,labor_min,labor_max,source_ref,approved_at)
        SELECT shop,id,'Lắp pin laptop',150000,150000,'DEMO-001',now() FROM categories WHERE code='LAPTOP_BATTERY';
    INSERT INTO fault_categories VALUES (fault_group,'Nguồn điện demo');
    INSERT INTO faults VALUES (battery_fault,fault_group,'BATTERY_FAILURE','Pin không tích điện (demo)');
    INSERT INTO fault_part_mappings SELECT battery_fault,id,'DEMO-001' FROM categories WHERE code='LAPTOP_BATTERY';
    INSERT INTO faults(fault_category_id,code,name)
        SELECT fault_category_id,'DISPLAY_FAILURE','Lỗi hiển thị' FROM faults WHERE code='BATTERY_FAILURE'
        ON CONFLICT (code) DO NOTHING;
    INSERT INTO fault_part_mappings SELECT f.id,c.id,'DEMO-001' FROM faults f CROSS JOIN categories c
        WHERE f.code='DISPLAY_FAILURE' AND c.code='SCREEN'
        ON CONFLICT DO NOTHING;
    INSERT INTO faults(fault_category_id,code,name)
        SELECT fault_category_id,'STORAGE_FAILURE','Lỗi ổ lưu trữ' FROM faults WHERE code='BATTERY_FAILURE'
        ON CONFLICT (code) DO NOTHING;
    INSERT INTO faults(fault_category_id,code,name)
        SELECT fault_category_id,'MEMORY_FAILURE','Lỗi bộ nhớ' FROM faults WHERE code='BATTERY_FAILURE'
        ON CONFLICT (code) DO NOTHING;
    INSERT INTO fault_part_mappings SELECT f.id,c.id,'DEMO-001' FROM faults f CROSS JOIN categories c
        WHERE (f.code,c.code) IN (('STORAGE_FAILURE','SSD'),('MEMORY_FAILURE','RAM'))
        ON CONFLICT DO NOTHING;
    INSERT INTO faults(fault_category_id,code,name)
        SELECT f.fault_category_id,n.code,n.name FROM faults f CROSS JOIN (VALUES
            ('CHARGING_ISSUE','Lỗi sạc'),('PSU_POWER_FAILURE','Lỗi nguồn'),('WIFI_CONNECTIVITY','Lỗi Wi-Fi')) n(code,name)
        WHERE f.code='BATTERY_FAILURE'
        ON CONFLICT (code) DO NOTHING;
    INSERT INTO fault_part_mappings SELECT f.id,c.id,'DEMO-001' FROM faults f CROSS JOIN categories c
        WHERE (f.code,c.code) IN (('CHARGING_ISSUE','CHARGER'),('CHARGING_ISSUE','LAPTOP_BATTERY'),
            ('PSU_POWER_FAILURE','PSU'),('PSU_POWER_FAILURE','CHARGER'))
        ON CONFLICT DO NOTHING;
    INSERT INTO knowledge_documents(id,code,title,version,source_url,is_demo,reviewed_by,reviewed_at,status)
        VALUES (doc,'DEMO-001','Tình huống mô phỏng Book 15','1','https://demo.invalid/book-15',true,admin_id,now(),'approved');
    INSERT INTO knowledge_chunks(doc_id,chunk_no,content)
        VALUES (doc,0,'Giả lập. Máy Book 15 tắt khi rút sạc. Cần kiểm tra pin và mạch sạc trước khi kết luận.');
END $$;
COMMIT;
