"""Sync existing local images in backend/images/products/ into PostgreSQL products.image_url.

Usage:
    python ai-service/datasets/sync_product_images.py          # dry-run preview
    python ai-service/datasets/sync_product_images.py --apply  # update DB to /api/v1/images/products/*
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from project_db import project_connection
from ingest_parts import local_image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Write resolved local image_url paths to PostgreSQL")
    args = parser.parse_args()

    with project_connection() as db:
        rows = db.execute(
            """
            SELECT p.id, c.code, p.image_url
            FROM products p
            JOIN categories c ON c.id = p.category_id
            WHERE p.image_url IS NOT NULL
            """
        ).fetchall()

        updates: list[tuple[str, str, str, str]] = []
        local_jpg_count = 0
        fallback_svg_count = 0

        for pid, cat, url in rows:
            if url.startswith("/api/v1/images/products/"):
                if url.endswith(".jpg") or url.endswith(".png") or url.endswith(".webp"):
                    local_jpg_count += 1
                else:
                    fallback_svg_count += 1
                continue
            if url.startswith("/api/v1/part-illustrations/"):
                fallback_svg_count += 1
                continue
            if cat in {"RAM", "SSD", "HDD", "PSU", "FAN"}:
                resolved = local_image(cat, url)
                if resolved.endswith(".jpg"):
                    local_jpg_count += 1
                    label = "Ảnh lưu tại máy"
                else:
                    fallback_svg_count += 1
                    label = "Minh họa nhóm hàng"
                if resolved != url:
                    updates.append((str(pid), resolved, url, label))

        if args.apply and updates:
            db.execute(
                """
                CREATE TEMP TABLE img_sync(
                    id uuid PRIMARY KEY,
                    new_url text NOT NULL,
                    orig_url text NOT NULL,
                    img_label text NOT NULL
                ) ON COMMIT DROP
                """
            )
            with db.cursor().copy("COPY img_sync FROM STDIN") as copy:
                for row in updates:
                    copy.write_row(row)

            db.execute(
                """
                UPDATE products p
                SET image_url = s.new_url
                FROM img_sync s
                WHERE p.id = s.id
                """
            )
            db.execute(
                """
                INSERT INTO product_specifications(product_id, name, value)
                SELECT s.id, 'URL ảnh gốc', s.orig_url FROM img_sync s
                ON CONFLICT (product_id, name) DO UPDATE SET value = EXCLUDED.value
                """
            )
            db.execute(
                """
                INSERT INTO product_specifications(product_id, name, value)
                SELECT s.id, 'Ảnh', s.img_label FROM img_sync s
                ON CONFLICT (product_id, name) DO UPDATE SET value = EXCLUDED.value
                """
            )

        print(
            {
                "total_products": len(rows),
                "local_photo_total": local_jpg_count,
                "fallback_svg_total": fallback_svg_count,
                "updated_in_db": len(updates) if args.apply else 0,
                "pending_updates": 0 if args.apply else len(updates),
            }
        )


if __name__ == "__main__":
    main()

