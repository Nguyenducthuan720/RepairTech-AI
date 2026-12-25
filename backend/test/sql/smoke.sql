-- Requires fixtures.sql. All changes rolled back.
BEGIN;
DO $$
DECLARE
    buyer uuid := (SELECT id FROM users WHERE email='buyer@demo.invalid');
    part uuid := (SELECT id FROM products WHERE sku='BAT-45' AND provider_id IN (SELECT id FROM providers WHERE is_demo));
    shop uuid := (SELECT provider_id FROM products WHERE id=part);
    tech technicians := (SELECT t FROM technicians t WHERE provider_id=shop);
    grp uuid := gen_random_uuid();
    sale uuid := gen_random_uuid();
    line uuid := gen_random_uuid();
    pay uuid := gen_random_uuid();
    req uuid;
    quote uuid;
    convo uuid;
    analysis uuid;
    model uuid := (SELECT device_model_id FROM product_compatibility WHERE product_id=part);
    visit timestamptz := now()+interval '1 day';
BEGIN
    IF buyer IS NULL OR part IS NULL THEN RAISE EXCEPTION 'Load demo first'; END IF;
    BEGIN
        INSERT INTO users(email,full_name) VALUES ('BUYER@demo.invalid','Duplicate');
        RAISE EXCEPTION 'Duplicate email accepted';
    EXCEPTION WHEN unique_violation THEN NULL; END;

    INSERT INTO ai_conversations(user_id,device_model_id) VALUES (buyer,model) RETURNING id INTO convo;
    INSERT INTO ai_analyses(conversation_id,user_id,device_model_id,model_version,prompt_version,result,disclaimer)
        VALUES (convo,buyer,model,'demo','v1','{}','demo') RETURNING id INTO analysis;
    INSERT INTO ai_recommendations(analysis_id,device_model_id,option_no,product_id,unit_price,advice)
        VALUES (analysis,model,1,part,1,'demo');
    IF NOT EXISTS (SELECT FROM ai_recommendations WHERE analysis_id=analysis AND unit_price=650000 AND available_stock=1)
        THEN RAISE EXCEPTION 'Wrong AI snapshot'; END IF;
    INSERT INTO checkout_groups(id,customer_id,shipping_address) VALUES (grp,buyer,'{}');
    INSERT INTO orders(id,checkout_group_id,customer_id,provider_id) VALUES (sale,grp,buyer,shop);
    BEGIN
        INSERT INTO order_items(order_id,provider_id,product_id,unit_price,quantity) VALUES (sale,shop,part,1,1);
        RAISE EXCEPTION 'Stale price accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    INSERT INTO order_items(id,order_id,provider_id,product_id,unit_price,quantity) VALUES (line,sale,shop,part,650000,1);
    UPDATE products SET price=700000 WHERE id=part;
    IF (SELECT total FROM order_totals WHERE order_id=sale) <> 650000 THEN RAISE EXCEPTION 'Price snapshot changed'; END IF;
    INSERT INTO stock_reservations(order_item_id,product_id,quantity,expires_at) VALUES (line,part,1,now()+interval '1 hour');
    IF (SELECT available FROM inventories WHERE product_id=part) <> 0 THEN RAISE EXCEPTION 'Not held'; END IF;
    UPDATE orders SET status='cancelled' WHERE id=sale;
    UPDATE stock_reservations SET status='released' WHERE order_item_id=line;
    IF (SELECT available FROM inventories WHERE product_id=part) <> 1 THEN RAISE EXCEPTION 'Incorrect release'; END IF;
    BEGIN
        INSERT INTO product_reviews(customer_id,order_item_id,rating) VALUES (buyer,line,5);
        RAISE EXCEPTION 'Premature review accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    INSERT INTO payments(id,checkout_group_id,method,amount,status) VALUES (pay,grp,'cod',650000,'paid');
    INSERT INTO payment_transactions(payment_id,gateway,provider_transaction_id,status,amount)
        VALUES (pay,'demo','demo-1','succeeded',650000);
    BEGIN
        INSERT INTO payment_transactions(payment_id,gateway,provider_transaction_id,status,amount)
            VALUES (pay,'demo','demo-1','succeeded',650000);
        RAISE EXCEPTION 'Callback replay';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    INSERT INTO refunds(payment_id,reference,amount,reason,status) VALUES (pay,'test-a',150000,'demo','succeeded');
    BEGIN
        INSERT INTO refunds(payment_id,reference,amount,reason) VALUES (pay,'test-b',500001,'demo');
        RAISE EXCEPTION 'Over-refund';
    EXCEPTION WHEN check_violation THEN NULL; END;

    FOR n IN 1..3 LOOP
        INSERT INTO repair_requests(customer_id,device_description,symptoms,city)
            VALUES (buyer,'Book 15','Demo','Demo') RETURNING id INTO req;
        INSERT INTO request_recipients(request_id,provider_id) VALUES (req,shop);
        INSERT INTO quotations(request_id,provider_id,version,kind,terms,warranty_terms,duration_minutes,created_at,expires_at)
            VALUES (req,shop,1,'preliminary','demo','demo',60,now()-interval '2 days',
                CASE WHEN n=3 THEN now()-interval '1 day' ELSE now()+interval '1 day' END)
            RETURNING id INTO quote;
        INSERT INTO quotation_items(quotation_id,kind,description,unit_price,quantity) VALUES (quote,'labor','demo',150000,1);
        IF n=3 THEN
            BEGIN
                UPDATE quotations SET status='accepted' WHERE id=quote;
                RAISE EXCEPTION 'Expired quote accepted';
            EXCEPTION WHEN check_violation THEN NULL; END;
            CONTINUE;
        END IF;
        UPDATE quotations SET status='accepted' WHERE id=quote;
        BEGIN
            UPDATE quotation_items SET unit_price=1 WHERE quotation_id=quote;
            RAISE EXCEPTION 'Quote changed';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
            INSERT INTO appointments(quotation_id,request_id,provider_id,technician_id,technician_user_id,start_at,end_at)
                VALUES (quote,req,shop,tech.id,tech.user_id,visit,visit+interval '1 hour');
            IF n=2 THEN RAISE EXCEPTION 'Overlapping slot accepted'; END IF;
        EXCEPTION WHEN exclusion_violation THEN IF n=1 THEN RAISE; END IF; END;
        visit := visit+interval '30 minutes';
    END LOOP;
END $$;

-- Exercise an actual timeout across statements within the rolled-back test.
DO $$
DECLARE
    buyer uuid := (SELECT id FROM users WHERE email='buyer@demo.invalid');
    shop uuid := (SELECT id FROM providers WHERE name='TechLab Demo' AND is_demo);
    part uuid := (SELECT id FROM products WHERE sku='BAT-45' AND provider_id=shop);
    grp uuid;
    sale uuid;
    line uuid;
BEGIN
    INSERT INTO checkout_groups(customer_id,shipping_address) VALUES (buyer,'{}') RETURNING id INTO grp;
    INSERT INTO orders(checkout_group_id,customer_id,provider_id) VALUES (grp,buyer,shop) RETURNING id INTO sale;
    INSERT INTO order_items(order_id,provider_id,product_id,unit_price,quantity)
        VALUES (sale,shop,part,700000,1) RETURNING id INTO line;
    INSERT INTO stock_reservations(order_item_id,product_id,quantity,expires_at)
        VALUES (line,part,1,clock_timestamp()+interval '200 milliseconds');
END $$;
SELECT pg_sleep(0.25);
DO $$
BEGIN
    IF expire_reservations() <> 1 THEN RAISE EXCEPTION 'Expected one timeout'; END IF;
    IF expire_reservations() <> 0 THEN RAISE EXCEPTION 'Timeout processed twice'; END IF;
    IF EXISTS (SELECT FROM inventories WHERE reserved <> 0) THEN RAISE EXCEPTION 'Outstanding holds'; END IF;
END $$;
ROLLBACK;
