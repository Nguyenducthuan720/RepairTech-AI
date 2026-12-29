-- pgbench -h 127.0.0.1 -p 5433 -U repairtech_owner -n -c 20 -j 4 -t 1 -f backend/test/sql/race.sql DB_NAME
-- Disposable demo DB only. Independent transactions for stock and bookings.
DO $$
DECLARE
    buyer uuid := (SELECT id FROM users WHERE email='buyer@demo.invalid');
    shop uuid := (SELECT id FROM providers WHERE is_demo AND name='TechLab Demo');
    part uuid := (SELECT id FROM products WHERE sku='BAT-45' AND provider_id=shop);
    grp uuid;
    sale uuid;
BEGIN
    BEGIN
        INSERT INTO checkout_groups(customer_id,shipping_address) VALUES (buyer,'{}') RETURNING id INTO grp;
        INSERT INTO orders(checkout_group_id,customer_id,provider_id) VALUES (grp,buyer,shop) RETURNING id INTO sale;
        INSERT INTO order_items(order_id,provider_id,product_id,unit_price,quantity,hold_expires_at)
            VALUES (sale,shop,part,650000,1,now()+interval '1 hour');
        PERFORM pg_sleep(0.1);
    EXCEPTION WHEN check_violation THEN
        IF SQLERRM <> 'Insufficient stock' THEN RAISE; END IF;
    END;
END $$;

DO $$
DECLARE
    buyer uuid := (SELECT id FROM users WHERE email='buyer@demo.invalid');
    shop uuid := (SELECT id FROM providers WHERE is_demo AND name='TechLab Demo');
    tech provider_members := (SELECT m FROM provider_members m WHERE provider_id=shop AND technician_active);
    req uuid;
    quote uuid;
    slot timestamptz := date_trunc('day',now())+interval '7 days 10 hours';
BEGIN
    BEGIN
        INSERT INTO repair_requests(customer_id,device_description,symptoms,city,recipient_ids)
            VALUES (buyer,'Book 15','Demo','Demo',ARRAY[shop]) RETURNING id INTO req;
        INSERT INTO quotations(request_id,provider_id,version,kind,terms,warranty_terms,duration_minutes,items,expires_at)
            VALUES (req,shop,1,'preliminary','demo','demo',60,'[{"id":"1","kind":"labor","description":"demo","unit_price":150000,"quantity":1}]',now()+interval '1 day') RETURNING id INTO quote;
        UPDATE quotations SET status='accepted' WHERE id=quote;
        INSERT INTO repair_orders(quotation_id,request_id,provider_id,customer_id,technician_id,technician_user_id,start_at,end_at)
            VALUES (quote,req,shop,buyer,tech.technician_id,tech.user_id,slot,slot+interval '1 hour');
        PERFORM pg_sleep(0.1);
    EXCEPTION WHEN exclusion_violation THEN NULL;
    END;
END $$;
