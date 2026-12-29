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
    part_codes = {r[0] for r in conn.execute("SELECT code FROM categories")}
    mapping_count = 0
    for f in data["faults"]:
        parts = {code: source_ref for code in f["part_categories"] if code in part_codes}
        # Links an admin has edited win over the taxonomy file.
        conn.execute(
            """
            INSERT INTO faults(category, code, name, parts) VALUES (%s, %s, %s, %s::jsonb)
            ON CONFLICT (code) DO UPDATE SET parts = EXCLUDED.parts || faults.parts
            """,
            (f["category"], f["code"], f["name"], json.dumps(parts, ensure_ascii=False)),
        )
        mapping_count += len(parts)
    return {"faults": len(data["faults"]), "part_links": mapping_count}


def ingest_draft_knowledge(conn: psycopg.Connection, jsonl_path: Path, limit: int | None = None) -> dict:
    inserted_docs = 0
    with open(jsonl_path, encoding="utf-8") as f:
        for idx, line in enumerate(f):
            if limit is not None and idx >= limit:
                break
            doc = json.loads(line)
            inserted_docs += conn.execute(
                """
                INSERT INTO knowledge_documents(code, title, version, source_url, metadata, is_demo, status, content)
                VALUES (%s, %s, %s, %s, %s::jsonb, false, 'draft', %s)
                ON CONFLICT (code, version) DO NOTHING
                """,
                (
                    doc["code"],
                    doc["title"],
                    doc["version"],
                    doc["source_url"],
                    json.dumps(doc["metadata"], ensure_ascii=False),
                    "\n\n".join(doc["chunks"]),
                ),
            ).rowcount
    return {"inserted_draft_docs": inserted_docs}


def embed_approved_documents(conn: psycopg.Connection, batch_size: int = 20, limit: int = 200) -> dict:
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
        SELECT id::text, content
        FROM knowledge_documents
        WHERE status = 'approved' AND NOT is_demo
          AND (embedding IS NULL OR embedding_model IS DISTINCT FROM %s)
        ORDER BY id
        LIMIT %s
        """,
        (model, limit),
    ).fetchall()

    embedded = 0
    with genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=20000)) as client:
        for i in range(0, len(rows), batch_size):
            batch = rows[i : i + batch_size]
            res = client.models.embed_content(model=model, contents=[r[1] for r in batch])
            for (doc_id, _), emb in zip(batch, res.embeddings, strict=True):
                values = list(emb.values)
                if has_vector:
                    conn.execute(
                        "UPDATE knowledge_documents SET embedding = %s::vector, embedding_model = %s WHERE id = %s::uuid",
                        (json.dumps(values, allow_nan=False), model, doc_id),
                    )
                else:
                    conn.execute(
                        "UPDATE knowledge_documents SET embedding = %s::real[], embedding_model = %s WHERE id = %s::uuid",
                        (values, model, doc_id),
                    )
                embedded += 1
    return {"embedded_documents": embedded, "embedding_model": model, "pgvector": has_vector}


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
            result["embeddings"] = embed_approved_documents(conn, limit=args.limit)
        conn.commit()
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
