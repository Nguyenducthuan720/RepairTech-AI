-- pgbench -h 127.0.0.1 -p 5433 -U repairtech_owner -n -c 20 -j 4 -t 1 -f backend/test/sql/race.sql DB_NAME
-- Disposable demo DB only. Independent transactions for stock and bookings.
DO $$
DECLARE
    buyer uuid := (SELECT id FROM users WHERE email='buyer@demo.invalid');
    shop uuid := (SELECT id FROM providers WHERE is_demo AND name='TechLab Demo');
    part uuid := (SELECT id FROM products WHERE sku='BAT-45' AND provider_id=shop);
    grp uuid;
    sale uuid;
    line uuid;
BEGIN
    BEGIN
        INSERT INTO checkout_groups(customer_id,shipping_address) VALUES (buyer,'{}') RETURNING id INTO grp;
        INSERT INTO orders(checkout_group_id,customer_id,provider_id) VALUES (grp,buyer,shop) RETURNING id INTO sale;
        INSERT INTO order_items(order_id,provider_id,product_id,unit_price,quantity)
            VALUES (sale,shop,part,650000,1) RETURNING id INTO line;
        INSERT INTO stock_reservations(order_item_id,product_id,quantity,expires_at)
            VALUES (line,part,1,now()+interval '1 hour');
        PERFORM pg_sleep(0.1);
    EXCEPTION WHEN check_violation THEN
        IF SQLERRM <> 'Insufficient stock' THEN RAISE; END IF;
    END;
END $$;

DO $$
DECLARE
    buyer uuid := (SELECT id FROM users WHERE email='buyer@demo.invalid');
    shop uuid := (SELECT id FROM providers WHERE is_demo AND name='TechLab Demo');
    tech technicians := (SELECT t FROM technicians t WHERE provider_id=shop);
    req uuid;
    quote uuid;
    slot timestamptz := date_trunc('day',now())+interval '7 days 10 hours';
BEGIN
    BEGIN
        INSERT INTO repair_requests(customer_id,device_description,symptoms,city)
            VALUES (buyer,'Book 15','Demo','Demo') RETURNING id INTO req;
        INSERT INTO request_recipients(request_id,provider_id) VALUES (req,shop);
        INSERT INTO quotations(request_id,provider_id,version,kind,terms,warranty_terms,duration_minutes,expires_at)
            VALUES (req,shop,1,'preliminary','demo','demo',60,now()+interval '1 day') RETURNING id INTO quote;
        INSERT INTO quotation_items(quotation_id,kind,description,unit_price,quantity) VALUES (quote,'labor','demo',150000,1);
        UPDATE quotations SET status='accepted' WHERE id=quote;
        INSERT INTO appointments(quotation_id,request_id,provider_id,technician_id,technician_user_id,start_at,end_at)
            VALUES (quote,req,shop,tech.id,tech.user_id,slot,slot+interval '1 hour');
        PERFORM pg_sleep(0.1);
    EXCEPTION WHEN exclusion_violation THEN NULL;
    END;
END $$;
