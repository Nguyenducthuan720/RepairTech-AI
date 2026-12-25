"""Ingest prepared fault taxonomy and draft knowledge documents into PostgreSQL.

Follows docs/datasets.md:
- Inserts knowledge_documents strictly with status='draft' and is_demo=false.
- Never modifies published catalog tables or prices.
- Optionally computes Gemini embeddings for approved chunks when --embed is passed.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

from project_db import project_connection
from reviewed_vi import publish_cards
import psycopg

PREPARED_DIR = Path(__file__).resolve().parent / "raw" / "prepared"


def ingest_taxonomy(conn: psycopg.Connection, taxonomy_path: Path) -> dict:
    data = json.loads(taxonomy_path.read_text(encoding="utf-8"))
    source_ref = data["source_ref"]
    cat_ids: dict[str, str] = {}
    for name in data["fault_categories"]:
        row = conn.execute(
            """
            INSERT INTO fault_categories(name) VALUES (%s)
            ON CONFLICT (name) DO NOTHING
            RETURNING id::text
            """,
            (name,),
        ).fetchone()
        cat_ids[name] = (row or conn.execute(
            "SELECT id::text FROM fault_categories WHERE name=%s", (name,)
        ).fetchone())[0]

    part_cats = {
        r[0]: r[1]
        for r in conn.execute("SELECT code, id::text FROM categories").fetchall()
    }
    fault_count = 0
    mapping_count = 0
    for f in data["faults"]:
        row = conn.execute(
            """
            INSERT INTO faults(fault_category_id, code, name)
            VALUES (%s::uuid, %s, %s)
            ON CONFLICT (code) DO NOTHING
            RETURNING id::text
            """,
            (cat_ids[f["category"]], f["code"], f["name"]),
        ).fetchone()
        fault_id = (row or conn.execute(
            "SELECT id::text FROM faults WHERE code=%s", (f["code"],)
        ).fetchone())[0]
        fault_count += 1
        for pcode in f["part_categories"]:
            if pcode in part_cats:
                conn.execute(
                    """
                    INSERT INTO fault_part_mappings(fault_id, category_id, source_ref)
                    VALUES (%s::uuid, %s::uuid, %s)
                    ON CONFLICT (fault_id, category_id) DO NOTHING
                    """,
                    (fault_id, part_cats[pcode], source_ref),
                )
                mapping_count += 1
    return {"fault_categories": len(cat_ids), "faults": fault_count, "fault_part_mappings": mapping_count}


def ingest_draft_knowledge(conn: psycopg.Connection, jsonl_path: Path, limit: int | None = None) -> dict:
    inserted_docs = 0
    inserted_chunks = 0
    with open(jsonl_path, encoding="utf-8") as f:
        for idx, line in enumerate(f):
            if limit is not None and idx >= limit:
                break
            doc = json.loads(line)
            row = conn.execute(
                """
                INSERT INTO knowledge_documents(code, title, version, source_url, metadata, is_demo, status)
                VALUES (%s, %s, %s, %s, %s::jsonb, false, 'draft')
                ON CONFLICT (code, version) DO NOTHING
                RETURNING id::text
                """,
                (
                    doc["code"],
                    doc["title"],
                    doc["version"],
                    doc["source_url"],
                    json.dumps(doc["metadata"], ensure_ascii=False),
                ),
            ).fetchone()
            if not row:
                continue
            doc_id = row[0]
            inserted_docs += 1
            for chunk_no, content in enumerate(doc["chunks"]):
                conn.execute(
                    """
                    INSERT INTO knowledge_chunks(doc_id, chunk_no, content)
                    VALUES (%s::uuid, %s, %s)
                    ON CONFLICT (doc_id, chunk_no) DO NOTHING
                    """,
                    (doc_id, chunk_no, content),
                )
                inserted_chunks += 1
    return {"inserted_draft_docs": inserted_docs, "inserted_chunks": inserted_chunks}


def embed_approved_chunks(conn: psycopg.Connection, batch_size: int = 20, limit: int = 200) -> dict:
    from google import genai
    from google.genai import types

    api_key = os.getenv("GEMINI_API_KEY")
    model = os.getenv("GEMINI_EMBEDDING_MODEL")
    if not api_key or not model:
        raise ValueError("GEMINI_API_KEY and GEMINI_EMBEDDING_MODEL are required for --embed")

    has_vector = conn.execute(
        "SELECT 1 FROM pg_extension WHERE extname = 'vector'"
    ).fetchone() is not None

    rows = conn.execute(
        """
        SELECT k.id::text, k.content
        FROM knowledge_chunks k
        JOIN knowledge_documents d ON d.id = k.doc_id
        WHERE d.status = 'approved' AND NOT d.is_demo
          AND (k.embedding IS NULL OR k.embedding_model IS DISTINCT FROM %s)
        ORDER BY k.id
        LIMIT %s
        """,
        (model, limit),
    ).fetchall()

    embedded = 0
    with genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=20000)) as client:
        for i in range(0, len(rows), batch_size):
            batch = rows[i : i + batch_size]
            res = client.models.embed_content(model=model, contents=[r[1] for r in batch])
            for (chunk_id, _), emb in zip(batch, res.embeddings, strict=True):
                values = list(emb.values)
                if has_vector:
                    conn.execute(
                        "UPDATE knowledge_chunks SET embedding = %s::vector, embedding_model = %s WHERE id = %s::uuid",
                        (json.dumps(values, allow_nan=False), model, chunk_id),
                    )
                else:
                    conn.execute(
                        "UPDATE knowledge_chunks SET embedding = %s::real[], embedding_model = %s WHERE id = %s::uuid",
                        (values, model, chunk_id),
                    )
                embedded += 1
    return {"embedded_chunks": embedded, "embedding_model": model, "pgvector": has_vector}


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest RepairTech AI prepared knowledge into PostgreSQL.")
    parser.add_argument("--prepared-dir", type=Path, default=PREPARED_DIR)
    parser.add_argument("--limit", type=int, default=200, help="Max draft docs to insert (default 200)")
    parser.add_argument("--reviewed-vi", action="store_true", help="Publish the curated Vietnamese cards")
    parser.add_argument("--embed", action="store_true", help="Also embed approved chunks using Gemini")
    args = parser.parse_args()

    if args.limit < 1:
        parser.error("--limit must be positive")
    with project_connection() as conn:
        result = {
            "taxonomy": ingest_taxonomy(conn, args.prepared_dir / "fault_taxonomy.json"),
            "knowledge": ingest_draft_knowledge(conn, args.prepared_dir / "knowledge_draft.jsonl", limit=args.limit),
        }
        if args.reviewed_vi:
            result["new_vi_cards"] = publish_cards(conn)
        if args.embed:
            result["embeddings"] = embed_approved_chunks(conn, limit=args.limit)
        conn.commit()
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
