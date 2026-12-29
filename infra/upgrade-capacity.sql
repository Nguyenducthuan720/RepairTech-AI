-- Corrects drive capacities that the source dataset rounded (12 TB stored as 1000 GB).
-- The product name carries the real size. Back up first. Safe to run twice.
BEGIN;
CREATE TEMP TABLE drive_size ON COMMIT DROP AS
SELECT p.id, round(m[1]::numeric * CASE upper(m[2]) WHEN 'TB' THEN 1000 ELSE 1 END)::text || ' GB' AS size
FROM products p JOIN categories c ON c.id = p.category_id
CROSS JOIN LATERAL regexp_match(p.name, '(\d+(?:\.\d+)?)\s*(GB|TB)\M', 'i') m
WHERE c.code IN ('SSD', 'HDD') AND m IS NOT NULL;
UPDATE product_specifications s SET value = d.size
FROM drive_size d WHERE s.product_id = d.id AND s.name = 'Capacity' AND s.value <> d.size;
UPDATE products p SET description = regexp_replace(p.description, '^(SSD|HDD) \d+ GB \(', '\1 ' || d.size || ' (')
FROM drive_size d WHERE p.id = d.id AND p.description ~ '^(SSD|HDD) \d+ GB \('
    AND p.description !~ ('^(SSD|HDD) ' || d.size || ' \(');
COMMIT;
