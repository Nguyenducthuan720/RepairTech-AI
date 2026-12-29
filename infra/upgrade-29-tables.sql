-- Moves the data of the 58-table schema (now in schema old58) into the 29-table schema.
-- Run it through infra/upgrade-29-tables.mjs, which wraps everything in one transaction.
DO $$
DECLARE t text;
BEGIN
    FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
        EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', t);
    END LOOP;
END $$;
DELETE FROM categories;

-- Tables whose columns did not change, or only gained a default.
DO $$
DECLARE t text;
DECLARE cols text;
BEGIN
    FOREACH t IN ARRAY ARRAY['users','user_tokens','providers','provider_members','categories'] LOOP
        SELECT string_agg(quote_ident(n.column_name),',') INTO cols
        FROM information_schema.columns n JOIN information_schema.columns o
            ON o.table_schema='old58' AND o.table_name=t AND o.column_name=n.column_name
        WHERE n.table_schema='public' AND n.table_name=t AND n.is_generated='NEVER';
        EXECUTE format('INSERT INTO public.%1$I(%2$s) SELECT %2$s FROM old58.%1$I', t, cols);
    END LOOP;
END $$;

UPDATE users u SET
    roles=coalesce((SELECT array_agg(r.code ORDER BY r.code) FROM old58.user_roles x JOIN old58.roles r ON r.id=x.role_id WHERE x.user_id=u.id),'{}'),
    addresses=coalesce((SELECT jsonb_agg(to_jsonb(a)-'user_id') FROM old58.addresses a WHERE a.user_id=u.id),'[]'),
    favorite_ids=coalesce((SELECT array_agg(f.product_id ORDER BY f.created_at DESC) FROM old58.favorites f WHERE f.user_id=u.id),'{}');
UPDATE providers p SET is_seller=true, return_policy=s.return_policy FROM old58.seller_profiles s WHERE s.provider_id=p.id;
UPDATE providers p SET is_service=true, specialties=s.specialties, opening_hours=s.opening_hours
    FROM old58.service_profiles s WHERE s.provider_id=p.id;
UPDATE provider_members m SET technician_id=t.id, technician_active=t.active, skills=t.skills
    FROM old58.technicians t WHERE (t.provider_id,t.user_id)=(m.provider_id,m.user_id);

INSERT INTO device_models(id,device_type,brand,model,specifications,source_ref)
    SELECT m.id,t.code,b.name,m.model,m.specifications,m.source_ref
    FROM old58.device_models m JOIN old58.device_types t ON t.id=m.device_type_id JOIN old58.brands b ON b.id=m.brand_id;
INSERT INTO products(id,provider_id,category_id,brand,sku,name,description,image_url,price,price_as_of,warranty_months,status,
        reviewed_by,reviewed_at,specifications,on_hand,reserved,created_at)
    SELECT p.id,p.provider_id,p.category_id,b.name,p.sku,p.name,p.description,p.image_url,p.price,p.price_as_of,p.warranty_months,p.status,
        p.reviewed_by,p.reviewed_at,coalesce(s.specs,'{}'),i.on_hand,i.reserved,p.created_at
    FROM old58.products p JOIN old58.brands b ON b.id=p.brand_id JOIN old58.inventories i ON i.product_id=p.id
    LEFT JOIN (SELECT product_id,jsonb_object_agg(name,value) AS specs FROM old58.product_specifications GROUP BY product_id) s ON s.product_id=p.id;
INSERT INTO product_compatibility SELECT * FROM old58.product_compatibility;
INSERT INTO faults(id,category,code,name,parts)
    SELECT f.id,g.name,f.code,f.name,coalesce((SELECT jsonb_object_agg(c.code,m.source_ref)
        FROM old58.fault_part_mappings m JOIN old58.categories c ON c.id=m.category_id WHERE m.fault_id=f.id),'{}')
    FROM old58.faults f JOIN old58.fault_categories g ON g.id=f.fault_category_id;
-- A document split into several passages becomes one text and has to be embedded again.
INSERT INTO knowledge_documents(id,code,title,version,source_url,metadata,content,embedding_model,is_demo,reviewed_at,reviewed_by,status)
    SELECT d.id,d.code,d.title,d.version,d.source_url,d.metadata,k.content,
        CASE WHEN k.n=1 THEN k.model END,
        d.is_demo,d.reviewed_at,d.reviewed_by,d.status
    FROM old58.knowledge_documents d JOIN (
        SELECT doc_id,count(*) AS n,string_agg(content,E'\n\n' ORDER BY chunk_no) AS content,
            max(embedding_model) AS model
        FROM old58.knowledge_chunks GROUP BY doc_id) k ON k.doc_id=d.id;
-- The column is vector or real[], and an older database can hold the other of the two.
DO $$
DECLARE kind text := (SELECT format_type(atttypid,NULL) FROM pg_attribute WHERE attrelid='knowledge_documents'::regclass AND attname='embedding');
BEGIN
    EXECUTE format('UPDATE knowledge_documents d SET embedding=translate(k.embedding::text,%L,%L)::%s
        FROM old58.knowledge_chunks k WHERE k.doc_id=d.id AND d.embedding_model IS NOT NULL',
        CASE WHEN kind LIKE '%vector' THEN '{}' ELSE '[]' END,CASE WHEN kind LIKE '%vector' THEN '[]' ELSE '{}' END,kind);
END $$;

INSERT INTO ai_conversations SELECT * FROM old58.ai_conversations;
INSERT INTO ai_messages SELECT * FROM old58.ai_messages;
INSERT INTO ai_analyses(id,conversation_id,user_id,device_model_id,model_version,prompt_version,latency_ms,result,disclaimer,sources,recommendations,created_at)
    SELECT a.id,a.conversation_id,a.user_id,a.device_model_id,a.model_version,a.prompt_version,a.latency_ms,a.result,a.disclaimer,
        coalesce((SELECT jsonb_agg(jsonb_build_object('doc_id',s.doc_id,'relevance',s.relevance)) FROM (
            SELECT k.doc_id,max(x.relevance) AS relevance FROM old58.analysis_sources x JOIN old58.knowledge_chunks k ON k.id=x.chunk_id
            WHERE x.analysis_id=a.id GROUP BY k.doc_id) s),'[]'),
        coalesce((SELECT jsonb_agg(to_jsonb(r)-'analysis_id' ORDER BY r.option_no) FROM old58.ai_recommendations r WHERE r.analysis_id=a.id),'[]'),
        a.created_at
    FROM old58.ai_analyses a;

-- Saved AI answers cite passages by id. Point them at the documents instead.
DO $$
DECLARE s record;
BEGIN
    FOR s IN SELECT x.analysis_id,x.chunk_id,k.doc_id FROM old58.analysis_sources x JOIN old58.knowledge_chunks k ON k.id=x.chunk_id LOOP
        UPDATE ai_analyses SET result=replace(result::text,s.chunk_id::text,s.doc_id::text)::jsonb WHERE id=s.analysis_id;
    END LOOP;
END $$;

INSERT INTO service_prices SELECT * FROM old58.service_prices;
INSERT INTO repair_requests(id,customer_id,device_model_id,device_description,symptoms,city,analysis_id,origin,customer_group,service_mode,
        visit_address,distance_km,needs_consult,serial_number,intake_note,awaiting_callback,status,created_at,recipient_ids,received_ids,declined_ids)
    SELECT r.id,r.customer_id,r.device_model_id,r.device_description,r.symptoms,r.city,r.analysis_id,r.origin,r.customer_group,r.service_mode,
        r.visit_address,r.distance_km,r.needs_consult,r.serial_number,r.intake_note,r.awaiting_callback,r.status,r.created_at,
        coalesce(p.sent,'{}'),coalesce(p.received,'{}'),coalesce(p.declined,'{}')
    FROM old58.repair_requests r LEFT JOIN (
        SELECT request_id,array_agg(provider_id) AS sent,
            array_agg(provider_id) FILTER (WHERE status='received') AS received,
            array_agg(provider_id) FILTER (WHERE status='declined') AS declined
        FROM old58.request_recipients GROUP BY request_id) p ON p.request_id=r.id;
INSERT INTO quotations(id,request_id,provider_id,version,kind,status,terms,warranty_terms,duration_minutes,items,created_at,expires_at,accepted_at)
    SELECT q.id,q.request_id,q.provider_id,q.version,q.kind,q.status,q.terms,q.warranty_terms,q.duration_minutes,
        coalesce((SELECT jsonb_agg(to_jsonb(i)-'quotation_id'-'subtotal' ORDER BY i.id) FROM old58.quotation_items i WHERE i.quotation_id=q.id),'[]'),
        q.created_at,q.expires_at,q.accepted_at
    FROM old58.quotations q;
INSERT INTO repair_orders(id,quotation_id,request_id,provider_id,customer_id,technician_id,technician_user_id,start_at,end_at,visit_status,
        official_quotation_id,items,inspection_result,test_result,accepted_at,status,created_at)
    SELECT o.id,a.quotation_id,o.request_id,o.provider_id,o.customer_id,a.technician_id,a.technician_user_id,a.start_at,a.end_at,a.status,
        o.official_quotation_id,
        coalesce((SELECT jsonb_agg((to_jsonb(i)-'repair_order_id'-'subtotal'-'change_request_id')||jsonb_build_object('change_id',i.change_request_id) ORDER BY i.id)
            FROM old58.repair_order_items i WHERE i.repair_order_id=o.id),'[]'),
        o.inspection_result,o.test_result,o.accepted_at,o.status,o.created_at
    FROM old58.repair_orders o JOIN old58.appointments a ON a.id=o.appointment_id;
INSERT INTO quotations(id,request_id,provider_id,repair_order_id,version,kind,status,terms,warranty_terms,duration_minutes,items,created_at,expires_at,accepted_at)
    SELECT c.id,o.request_id,o.provider_id,o.id,
        (SELECT max(version) FROM old58.quotations q WHERE (q.request_id,q.provider_id)=(o.request_id,o.provider_id))
            + row_number() OVER (PARTITION BY o.request_id,o.provider_id ORDER BY c.created_at),
        'change',CASE c.status WHEN 'pending' THEN 'sent' WHEN 'approved' THEN 'accepted' ELSE 'rejected' END,c.reason,'',0,
        coalesce((SELECT jsonb_agg((to_jsonb(i)-'change_request_id')||'{"kind":"part"}' ORDER BY i.id) FROM old58.repair_change_items i WHERE i.change_request_id=c.id),'[]'),
        c.created_at,c.created_at+interval '30 days',CASE WHEN c.status='approved' THEN c.decided_at END
    FROM old58.repair_change_requests c JOIN old58.repair_orders o ON o.id=c.repair_order_id;

INSERT INTO cart_items(id,customer_id,product_id,quantity,seen_price)
    SELECT i.id,c.customer_id,i.product_id,i.quantity,i.seen_price FROM old58.cart_items i JOIN old58.carts c ON c.id=i.cart_id;
INSERT INTO checkout_groups SELECT * FROM old58.checkout_groups;
INSERT INTO orders SELECT * FROM old58.orders;
INSERT INTO order_items(id,order_id,provider_id,product_id,sku,product_name,unit_price,quantity,warranty_months,hold_status,hold_expires_at)
    SELECT i.id,i.order_id,i.provider_id,i.product_id,i.sku,i.product_name,i.unit_price,i.quantity,i.warranty_months,r.status,r.expires_at
    FROM old58.order_items i JOIN old58.stock_reservations r ON r.order_item_id=i.id;
INSERT INTO payments SELECT * FROM old58.payments;
INSERT INTO payment_transactions(id,payment_id,kind,gateway,provider_transaction_id,status,amount,received_at)
    SELECT id,payment_id,'capture',gateway,provider_transaction_id,status,amount,received_at FROM old58.payment_transactions;
INSERT INTO payment_transactions(id,payment_id,kind,gateway,provider_transaction_id,status,amount,reason,received_at)
    SELECT id,payment_id,'refund','refund',reference,status,amount,reason,created_at FROM old58.refunds;
INSERT INTO idempotency_keys(user_id,operation,request_key,request_hash,response_status,resource_id,created_at)
    SELECT k.user_id,k.operation,k.request_key,k.request_hash,k.response_status,coalesce(o.id,k.resource_id),k.created_at
    FROM old58.idempotency_keys k LEFT JOIN old58.repair_orders o ON o.appointment_id=k.resource_id;

INSERT INTO warranties(id,customer_id,order_item_id,repair_order_id,terms,serial_number,starts_at,ends_at)
    SELECT id,customer_id,order_item_id,repair_order_id,terms,serial_number,starts_at,ends_at FROM old58.warranties;
INSERT INTO claims(id,kind,customer_id,warranty_id,description,status,resolution,due_on,outcome,events,created_at)
    SELECT r.id,'warranty',r.customer_id,r.warranty_id,r.description,r.status,r.resolution,r.due_on,r.outcome,
        coalesce((SELECT jsonb_agg(jsonb_build_object('status',e.status,'note',e.note,'due_on',e.due_on,'created_at',e.created_at) ORDER BY e.created_at)
            FROM old58.warranty_request_events e WHERE e.warranty_request_id=r.id),'[]'),r.created_at
    FROM old58.warranty_requests r;
INSERT INTO claims(id,kind,customer_id,order_id,repair_order_id,description,status,resolution,created_at)
    SELECT id,'dispute',customer_id,order_id,repair_order_id,description,status,resolution,created_at FROM old58.disputes;
INSERT INTO reviews(id,customer_id,order_item_id,rating,comment,created_at)
    SELECT id,customer_id,order_item_id,rating,comment,created_at FROM old58.product_reviews;
INSERT INTO reviews(id,customer_id,repair_order_id,rating,comment,created_at)
    SELECT id,customer_id,repair_order_id,rating,comment,created_at FROM old58.service_reviews;

INSERT INTO notifications(id,user_id,kind,body,resource_id,created_at,read_at)
    SELECT n.id,n.user_id,n.kind,n.body,coalesce(o.id,n.resource_id),n.created_at,n.read_at
    FROM old58.notifications n LEFT JOIN old58.repair_orders o ON o.appointment_id=n.resource_id;
-- Role codes are written out, because the table that named them is gone.
INSERT INTO audit_logs(id,actor_id,entity,action,before_values,after_values,created_at)
    SELECT l.id,l.actor_id,l.entity,l.action,
        CASE WHEN b.code IS NULL THEN l.before_values ELSE l.before_values||jsonb_build_object('role',b.code) END,
        CASE WHEN a.code IS NULL THEN l.after_values ELSE l.after_values||jsonb_build_object('role',a.code) END,l.created_at
    FROM old58.audit_logs l
    LEFT JOIN old58.roles b ON l.entity='user_roles' AND b.id::text=l.before_values->>'role_id'
    LEFT JOIN old58.roles a ON l.entity='user_roles' AND a.id::text=l.after_values->>'role_id';
-- The stock ledger is kept as history. New changes are logged on products.
INSERT INTO audit_logs(id,entity,action,after_values,created_at)
    SELECT id,'stock_movements','INSERT',to_jsonb(m)-'created_at',created_at FROM old58.stock_movements m;

-- Compare before the old tables go. Any difference undoes the whole move.
DO $$
DECLARE c record;
BEGIN
    FOR c IN SELECT * FROM (VALUES
        ('roles',(SELECT count(*) FROM old58.user_roles),(SELECT coalesce(sum(cardinality(roles)),0) FROM users)),
        ('users',(SELECT count(*) FROM old58.users),(SELECT count(*) FROM users)),
        ('addresses',(SELECT count(*) FROM old58.addresses),(SELECT coalesce(sum(jsonb_array_length(addresses)),0) FROM users)),
        ('favorites',(SELECT count(*) FROM old58.favorites),(SELECT coalesce(sum(cardinality(favorite_ids)),0) FROM users)),
        ('sellers',(SELECT count(*) FROM old58.seller_profiles),(SELECT count(*) FROM providers WHERE is_seller)),
        ('services',(SELECT count(*) FROM old58.service_profiles),(SELECT count(*) FROM providers WHERE is_service)),
        ('technicians',(SELECT count(*) FROM old58.technicians),(SELECT count(technician_id) FROM provider_members)),
        ('models',(SELECT count(*) FROM old58.device_models),(SELECT count(*) FROM device_models)),
        ('products',(SELECT count(*) FROM old58.products),(SELECT count(*) FROM products)),
        ('stock',(SELECT sum(on_hand*1000+reserved) FROM old58.inventories),(SELECT sum(on_hand*1000+reserved) FROM products)),
        ('specifications',(SELECT count(*) FROM old58.product_specifications),(SELECT count(*) FROM products, jsonb_object_keys(specifications))),
        ('fault parts',(SELECT count(*) FROM old58.fault_part_mappings),(SELECT count(*) FROM faults, jsonb_object_keys(parts))),
        ('knowledge',(SELECT count(*) FROM old58.knowledge_documents),(SELECT count(*) FROM knowledge_documents)),
        ('embeddings',(SELECT count(embedding) FROM old58.knowledge_chunks WHERE doc_id IN
            (SELECT doc_id FROM old58.knowledge_chunks GROUP BY doc_id HAVING count(*)=1)),(SELECT count(embedding) FROM knowledge_documents)),
        ('recommendations',(SELECT count(*) FROM old58.ai_recommendations),(SELECT coalesce(sum(jsonb_array_length(recommendations)),0) FROM ai_analyses)),
        ('recipients',(SELECT count(*) FROM old58.request_recipients),(SELECT coalesce(sum(cardinality(recipient_ids)),0) FROM repair_requests)),
        ('quotes',(SELECT count(*) FROM old58.quotations)+(SELECT count(*) FROM old58.repair_change_requests),(SELECT count(*) FROM quotations)),
        ('quoted money',(SELECT coalesce(sum(subtotal),0) FROM old58.quotation_items),(SELECT coalesce(sum(lines_total(items)),0) FROM quotations WHERE kind<>'change')),
        ('visits',(SELECT count(*) FROM old58.appointments),(SELECT count(*) FROM repair_orders)),
        ('repair money',(SELECT coalesce(sum(subtotal),0) FROM old58.repair_order_items),(SELECT coalesce(sum(lines_total(items)),0) FROM repair_orders)),
        ('cart',(SELECT count(*) FROM old58.cart_items),(SELECT count(*) FROM cart_items)),
        ('order lines',(SELECT count(*) FROM old58.order_items),(SELECT count(*) FROM order_items)),
        ('order money',(SELECT coalesce(sum(subtotal),0) FROM old58.order_items),(SELECT coalesce(sum(subtotal),0) FROM order_items)),
        ('holds',(SELECT count(*) FROM old58.stock_reservations WHERE status='held'),(SELECT count(*) FROM order_items WHERE hold_status='held')),
        ('payments',(SELECT coalesce(sum(amount),0) FROM old58.payments),(SELECT coalesce(sum(amount),0) FROM payments)),
        ('transactions',(SELECT count(*) FROM old58.payment_transactions)+(SELECT count(*) FROM old58.refunds),(SELECT count(*) FROM payment_transactions)),
        ('warranties',(SELECT count(*) FROM old58.warranties),(SELECT count(*) FROM warranties)),
        ('claims',(SELECT count(*) FROM old58.warranty_requests)+(SELECT count(*) FROM old58.disputes),(SELECT count(*) FROM claims)),
        ('reviews',(SELECT count(*) FROM old58.product_reviews)+(SELECT count(*) FROM old58.service_reviews),(SELECT count(*) FROM reviews)),
        ('messages',(SELECT count(*) FROM old58.ai_messages),(SELECT count(*) FROM ai_messages)),
        ('notifications',(SELECT count(*) FROM old58.notifications),(SELECT count(*) FROM notifications)),
        ('audit log',(SELECT count(*) FROM old58.audit_logs)+(SELECT count(*) FROM old58.stock_movements),(SELECT count(*) FROM audit_logs))
    ) v(what,before,after) LOOP
        IF c.before IS DISTINCT FROM c.after THEN RAISE EXCEPTION 'Mismatch in %: % before, % after', c.what, c.before, c.after; END IF;
        RAISE NOTICE '%: %', c.what, c.after;
    END LOOP;
END $$;
DO $$
DECLARE t text;
BEGIN
    FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', t);
    END LOOP;
END $$;
SET LOCAL client_min_messages=warning;
DROP SCHEMA old58 CASCADE;
