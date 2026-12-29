-- Requires fixtures.sql. All changes rolled back.
BEGIN;
DO $$
DECLARE
    buyer uuid := (SELECT id FROM users WHERE email='buyer@demo.invalid');
    part uuid := (SELECT id FROM products WHERE sku='BAT-45' AND provider_id IN (SELECT id FROM providers WHERE is_demo));
    shop uuid := (SELECT provider_id FROM products WHERE id=part);
    tech provider_members := (SELECT m FROM provider_members m WHERE provider_id=shop AND technician_active);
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
    INSERT INTO ai_analyses(conversation_id,user_id,device_model_id,model_version,prompt_version,result,disclaimer,recommendations)
        VALUES (convo,buyer,model,'demo','v1','{}','demo',
            jsonb_build_array(jsonb_build_object('option_no',1,'product_id',part,'unit_price',1,'advice','demo'))) RETURNING id INTO analysis;
    IF NOT EXISTS (SELECT FROM ai_analyses WHERE id=analysis AND recommendations @> '[{"unit_price":650000,"available_stock":1}]')
        THEN RAISE EXCEPTION 'Wrong AI snapshot'; END IF;
    INSERT INTO checkout_groups(id,customer_id,shipping_address) VALUES (grp,buyer,'{}');
    INSERT INTO orders(id,checkout_group_id,customer_id,provider_id) VALUES (sale,grp,buyer,shop);
    BEGIN
        INSERT INTO order_items(order_id,provider_id,product_id,unit_price,quantity,hold_expires_at) VALUES (sale,shop,part,1,1,now()+interval '1 hour');
        RAISE EXCEPTION 'Stale price accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    INSERT INTO order_items(id,order_id,provider_id,product_id,unit_price,quantity,hold_expires_at) VALUES (line,sale,shop,part,650000,1,now()+interval '1 hour');
    UPDATE products SET price=700000 WHERE id=part;
    IF (SELECT total FROM order_totals WHERE order_id=sale) <> 650000 THEN RAISE EXCEPTION 'Price snapshot changed'; END IF;
    IF (SELECT available FROM products WHERE id=part) <> 0 THEN RAISE EXCEPTION 'Not held'; END IF;
    UPDATE orders SET status='cancelled' WHERE id=sale;
    UPDATE order_items SET hold_status='released' WHERE id=line;
    IF (SELECT available FROM products WHERE id=part) <> 1 THEN RAISE EXCEPTION 'Incorrect release'; END IF;
    BEGIN
        INSERT INTO reviews(customer_id,order_item_id,rating) VALUES (buyer,line,5);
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
    INSERT INTO payment_transactions(payment_id,kind,gateway,provider_transaction_id,amount,reason,status)
        VALUES (pay,'refund','refund','test-a',150000,'demo','succeeded');
    BEGIN
        INSERT INTO payment_transactions(payment_id,kind,gateway,provider_transaction_id,amount,reason,status)
            VALUES (pay,'refund','refund','test-b',500001,'demo','pending');
        RAISE EXCEPTION 'Over-refund';
    EXCEPTION WHEN check_violation THEN NULL; END;

    FOR n IN 1..3 LOOP
        INSERT INTO repair_requests(customer_id,device_description,symptoms,city,recipient_ids)
            VALUES (buyer,'Book 15','Demo','Demo',ARRAY[shop]) RETURNING id INTO req;
        INSERT INTO quotations(request_id,provider_id,version,kind,terms,warranty_terms,duration_minutes,items,created_at,expires_at)
            VALUES (req,shop,1,'preliminary','demo','demo',60,'[{"id":"1","kind":"labor","description":"demo","unit_price":150000,"quantity":1}]',now()-interval '2 days',
                CASE WHEN n=3 THEN now()-interval '1 day' ELSE now()+interval '1 day' END)
            RETURNING id INTO quote;
        IF n=3 THEN
            BEGIN
                UPDATE quotations SET status='accepted' WHERE id=quote;
                RAISE EXCEPTION 'Expired quote accepted';
            EXCEPTION WHEN check_violation THEN NULL; END;
            CONTINUE;
        END IF;
        UPDATE quotations SET status='accepted' WHERE id=quote;
        BEGIN
            UPDATE quotations SET items='[]' WHERE id=quote;
            RAISE EXCEPTION 'Quote changed';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
            INSERT INTO repair_orders(quotation_id,request_id,provider_id,customer_id,technician_id,technician_user_id,start_at,end_at)
                VALUES (quote,req,shop,buyer,tech.technician_id,tech.user_id,visit,visit+interval '1 hour');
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
BEGIN
    INSERT INTO checkout_groups(customer_id,shipping_address) VALUES (buyer,'{}') RETURNING id INTO grp;
    INSERT INTO orders(checkout_group_id,customer_id,provider_id) VALUES (grp,buyer,shop) RETURNING id INTO sale;
    INSERT INTO order_items(order_id,provider_id,product_id,unit_price,quantity,hold_expires_at)
        VALUES (sale,shop,part,700000,1,clock_timestamp()+interval '200 milliseconds');
END $$;
SELECT pg_sleep(0.25);
DO $$
BEGIN
    IF expire_reservations() <> 1 THEN RAISE EXCEPTION 'Expected one timeout'; END IF;
    IF expire_reservations() <> 0 THEN RAISE EXCEPTION 'Timeout processed twice'; END IF;
    IF EXISTS (SELECT FROM products WHERE reserved <> 0) THEN RAISE EXCEPTION 'Outstanding holds'; END IF;
END $$;
ROLLBACK;
