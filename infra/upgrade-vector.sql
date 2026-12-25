-- Preserve previously embedded real[] values when enabling pgvector in an existing cluster.
BEGIN;
CREATE EXTENSION IF NOT EXISTS vector;
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='knowledge_chunks'::regclass
               AND attname='embedding' AND atttypid='real[]'::regtype) THEN
        DROP VIEW approved_knowledge;
        ALTER TABLE knowledge_chunks ALTER COLUMN embedding TYPE vector USING embedding::vector;
        CREATE VIEW approved_knowledge AS
        SELECT k.*, d.code, d.version, d.source_url, d.is_demo
        FROM knowledge_chunks k JOIN knowledge_documents d ON d.id=k.doc_id WHERE d.status='approved';
    END IF;
END $$;
GRANT SELECT ON approved_knowledge TO repairtech_ai_reader, repairtech_api;
COMMIT;
