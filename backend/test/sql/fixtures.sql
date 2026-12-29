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
    laptop uuid := gen_random_uuid();
    pc uuid := gen_random_uuid();
    doc uuid := gen_random_uuid();
BEGIN
    IF EXISTS (SELECT FROM users WHERE email='admin@demo.invalid') THEN
        RAISE NOTICE 'Demo already loaded';
        RETURN;
    END IF;
    INSERT INTO users(id,email,full_name,status,roles) VALUES
        (admin_id,'admin@demo.invalid','Quản trị demo','locked','{admin}'),
        (owner_id,'shop@demo.invalid','Chủ cửa hàng demo','locked','{seller,service_provider}'),
        (tech,'tech@demo.invalid','Kỹ thuật viên demo','locked','{technician}'),
        (buyer,'buyer@demo.invalid','Khách hàng demo','locked','{customer}');
    INSERT INTO providers(id,name,city,address_line,status,verified_at,verified_by,is_demo,is_seller,is_service,specialties)
        VALUES (shop,'TechLab Demo','TP. Hồ Chí Minh','Cửa hàng giả lập','verified',now(),admin_id,true,true,true,ARRAY['Laptop','PC']);
    INSERT INTO provider_members(provider_id,user_id,member_role) VALUES (shop,owner_id,'owner');
    INSERT INTO provider_members(provider_id,user_id,member_role,technician_id,technician_active) VALUES (shop,tech,'staff',gen_random_uuid(),true);
    INSERT INTO device_models(id,device_type,brand,model,source_ref) VALUES
        (laptop,'laptop','Nova Demo','Book 15','DEMO-001'),(pc,'pc','Nova Demo','Tower X','DEMO-001');
    INSERT INTO products(provider_id,category_id,brand,sku,name,description,price,warranty_months,status,reviewed_by,reviewed_at,on_hand,specifications)
        SELECT shop,c.id,'Nova Demo',d.sku,d.name,d.description,d.price,d.months,'published',admin_id,now(),
            CASE d.sku WHEN 'LCD-156' THEN 0 WHEN 'BAT-45' THEN 1 ELSE 8 END,
            CASE d.sku WHEN 'BAT-45' THEN '{"Dung lượng":"45 Wh"}' ELSE '{}' END::jsonb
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
    INSERT INTO product_compatibility(product_id,device_model_id,status,source_ref,reviewed_by,reviewed_at)
        SELECT id,CASE WHEN sku IN ('PSU-550','FAN-120') THEN pc ELSE laptop END,'verified','DEMO-001',admin_id,now()
        FROM products WHERE provider_id=shop;
    INSERT INTO service_prices(provider_id,category_id,service_name,labor_min,labor_max,source_ref,approved_at)
        SELECT shop,id,'Lắp pin laptop',150000,150000,'DEMO-001',now() FROM categories WHERE code='LAPTOP_BATTERY';
    INSERT INTO faults(category,code,name,parts) VALUES
        ('Nguồn điện demo','BATTERY_FAILURE','Pin không tích điện (demo)','{"LAPTOP_BATTERY":"DEMO-001"}'),
        ('Nguồn điện demo','DISPLAY_FAILURE','Lỗi hiển thị','{"SCREEN":"DEMO-001"}'),
        ('Nguồn điện demo','STORAGE_FAILURE','Lỗi ổ lưu trữ','{"SSD":"DEMO-001"}'),
        ('Nguồn điện demo','MEMORY_FAILURE','Lỗi bộ nhớ','{"RAM":"DEMO-001"}'),
        ('Nguồn điện demo','CHARGING_ISSUE','Lỗi sạc','{"CHARGER":"DEMO-001","LAPTOP_BATTERY":"DEMO-001"}'),
        ('Nguồn điện demo','PSU_POWER_FAILURE','Lỗi nguồn','{"PSU":"DEMO-001","CHARGER":"DEMO-001"}'),
        ('Nguồn điện demo','WIFI_CONNECTIVITY','Lỗi Wi-Fi','{}')
        ON CONFLICT (code) DO NOTHING;
    INSERT INTO knowledge_documents(id,code,title,version,source_url,content,is_demo,reviewed_by,reviewed_at,status)
        VALUES (doc,'DEMO-001','Tình huống mô phỏng Book 15','1','https://demo.invalid/book-15',
            'Giả lập. Máy Book 15 tắt khi rút sạc. Cần kiểm tra pin và mạch sạc trước khi kết luận.',true,admin_id,now(),'approved');
END $$;
COMMIT;
