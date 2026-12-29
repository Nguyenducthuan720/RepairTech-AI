"""Normalize Kaggle PC Parts by Type (CC0) into RepairTech draft product JSONL.

Follows docs/datasets.md Section 2:
- Uses Memory.csv (RAM, detects DIMM vs SO-DIMM), Storage.csv (splits SSD vs HDD),
  PSU.csv (PSU), and Cooler.csv (FAN, flags air vs liquid for manual review).
- Normalizes brand, part number, and structured specifications; deduplicates by part number/name.
- Sets status='draft', price=None (NULL in DB), and image_url=None (no unverified hotlinks).
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

RAW_BASE = Path(__file__).resolve().parent / "raw" / "datasets" / "rohitmit98" / "pc-parts-by-type" / "versions"
OUT_DIR = Path(__file__).resolve().parent / "raw" / "prepared"

KNOWN_MULTIWORD_BRANDS = [
    "Cooler Master", "Western Digital", "be quiet!", "G.Skill", "Team Group",
    "Silicon Power", "Fractal Design", "Super Flower", "Thermal Grizzly",
    "Lian Li", "NZXT", "ADATA", "Corsair", "Kingston", "Crucial", "Samsung",
    "Seagate", "Toshiba", "Sabrent", "SK Hynix", "SanDisk", "Micron",
    "Patriot", "Mushkin", "PNY", "EVGA", "Seasonic", "Silverstone", "Thermaltake",
    "Antec", "ASUS", "MSI", "Gigabyte", "Deepcool", "Noctua", "Arctic", "Scythe",
    "Phanteks", "FSP", "Enermax", "Cougar", "XPG", "Kioxia", "Solidigm", "Lexar",
]
SIZE_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(GB|TB)\b", re.I)
PART_NO_RE = re.compile(r"\(([A-Za-z0-9._/-]{3,40})\)\s*$")


def latest_version_dir() -> Path:
    versions = [p for p in RAW_BASE.iterdir() if p.is_dir() and p.name.isdigit()]
    if not versions:
        raise FileNotFoundError(f"No downloaded PC parts dataset found under {RAW_BASE}")
    return max(versions, key=lambda p: int(p.name))


def extract_brand(name: str) -> str:
    lower = name.lower()
    for b in KNOWN_MULTIWORD_BRANDS:
        if lower.startswith(b.lower() + " "):
            return b
    first = name.split(" ", 1)[0].strip()
    return first[:60] if first else "Unknown"


def extract_sku(name: str, category_code: str) -> str:
    m = PART_NO_RE.search(name.strip())
    if m:
        cleaned = re.sub(r"[^A-Za-z0-9._-]", "-", m.group(1)).strip("-")
        if len(cleaned) >= 3:
            return cleaned[:64]
    digest = hashlib.sha1(name.strip().lower().encode("utf-8")).hexdigest()[:10].upper()
    return f"{category_code}-{digest}"


def process_memory(row: dict) -> dict | None:
    name = (row.get("name") or "").strip()
    if not name:
        return None
    form = "SO-DIMM" if re.search(r"so-?dimm|laptop", name, re.I) else "DIMM"
    specs = [{"name": "Form Factor", "value": form}]
    if row.get("type"):
        specs.append({"name": "Memory Type", "value": row["type"].strip()})
    if row.get("size"):
        specs.append({"name": "Capacity", "value": f"{row['size'].strip()} GB"})
    return {
        "category_code": "RAM",
        "brand": extract_brand(name),
        "sku": extract_sku(name, "RAM"),
        "name": name[:200],
        "description": f"RAM {row.get('type', '').strip()} {row.get('size', '').strip()} GB ({form}) — chuẩn hóa từ Kaggle CC0.",
        "price": None,
        "image_url": None,
        "status": "draft",
        "source_url": (row.get("url") or "").strip() or None,
        "specifications": specs,
    }


def drive_capacity(name: str, space: str) -> str:
    """The dataset rounds unusual sizes (12 TB becomes 1000), so the name wins."""
    if m := SIZE_RE.search(name):
        return f"{round(float(m[1]) * (1000 if m[2].upper() == 'TB' else 1))} GB"
    return f"{space.strip()} GB" if space.strip() else ""


def process_storage(row: dict) -> dict | None:
    name = (row.get("name") or "").strip()
    if not name:
        return None
    stype = (row.get("type") or "").strip().upper()
    is_hdd = "HDD" in stype or "RPM" in name.upper() or "HARD DRIVE" in name.upper()
    category_code = "HDD" if is_hdd else "SSD"
    specs = [{"name": "Interface/Type", "value": stype or category_code}]
    capacity = drive_capacity(name, row.get("space") or "")
    if capacity:
        specs.append({"name": "Capacity", "value": capacity})
    ff_match = re.search(r'(M\.2-\d{4}|2\.5"|3\.5"|PCIe [0-9.]+)', name, re.I)
    if ff_match:
        specs.append({"name": "Form Factor", "value": ff_match.group(1)})
    return {
        "category_code": category_code,
        "brand": extract_brand(name),
        "sku": extract_sku(name, category_code),
        "name": name[:200],
        "description": f"{category_code} {capacity} ({stype}) — chuẩn hóa từ Kaggle CC0.",
        "price": None,
        "image_url": None,
        "status": "draft",
        "source_url": (row.get("url") or "").strip() or None,
        "specifications": specs,
    }


def process_psu(row: dict) -> dict | None:
    name = (row.get("name") or "").strip()
    if not name:
        return None
    specs = []
    if row.get("power"):
        specs.append({"name": "Wattage", "value": f"{row['power'].strip()} W"})
    if row.get("size"):
        specs.append({"name": "Form Factor", "value": row["size"].strip()})
    eff = re.search(r"80\+\s*(?:Titanium|Platinum|Gold|Silver|Bronze)?", name, re.I)
    if eff:
        specs.append({"name": "Efficiency", "value": eff.group(0).strip()})
    return {
        "category_code": "PSU",
        "brand": extract_brand(name),
        "sku": extract_sku(name, "PSU"),
        "name": name[:200],
        "description": f"Bộ nguồn {row.get('size', '').strip()} {row.get('power', '').strip()} W — chuẩn hóa từ Kaggle CC0.",
        "price": None,
        "image_url": None,
        "status": "draft",
        "source_url": (row.get("url") or "").strip() or None,
        "specifications": specs,
    }


def process_cooler(row: dict) -> dict | None:
    name = (row.get("name") or "").strip()
    if not name:
        return None
    ctype = (row.get("type") or "air").strip().lower()
    return {
        "category_code": "FAN",
        "brand": extract_brand(name),
        "sku": extract_sku(name, "FAN"),
        "name": name[:200],
        "description": f"Tản nhiệt ({ctype}, cần phân loại thủ công quạt rời/tản khối) — chuẩn hóa từ Kaggle CC0.",
        "price": None,
        "image_url": None,
        "status": "draft",
        "source_url": (row.get("url") or "").strip() or None,
        "specifications": [
            {"name": "Cooling Type", "value": ctype},
            {"name": "Manual Review", "value": "Required (air vs liquid / fan vs heatsink)"},
        ],
    }


def run(version_dir: Path, out_dir: Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    processors = [
        ("Memory.csv", process_memory),
        ("Storage.csv", process_storage),
        ("PSU.csv", process_psu),
        ("Cooler.csv", process_cooler),
    ]
    seen_skus: set[str] = set()
    items: list[dict] = []
    counts = Counter()

    for filename, fn in processors:
        path = version_dir / filename
        if not path.exists():
            continue
        with open(path, encoding="utf-8", errors="replace") as f:
            for row in csv.DictReader(f):
                counts["raw_rows"] += 1
                item = fn(row)
                if not item:
                    continue
                dedupe_key = f"{item['category_code']}:{item['sku'].upper()}"
                if dedupe_key in seen_skus:
                    counts["duplicates_skipped"] += 1
                    continue
                seen_skus.add(dedupe_key)
                items.append(item)
                counts[f"cat_{item['category_code']}"] += 1

    with open(out_dir / "pc_parts_draft.jsonl", "w", encoding="utf-8") as f:
        for item in items:
            f.write(json.dumps(item, ensure_ascii=False) + "\n")

    brands = sorted({i["brand"] for i in items})
    summary = {
        "dataset": "rohitmit98/pc-parts-by-type (CC0)",
        "dataset_version": version_dir.name,
        "exported_draft_products": len(items),
        "unique_brands": len(brands),
        "counts": dict(counts),
        "note": "All records have status='draft', price=null, image_url=null per docs/datasets.md.",
    }
    with open(out_dir / "pc_parts_summary.json", "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Prepare Kaggle PC Parts dataset into RepairTech draft JSONL.")
    parser.add_argument("--version-dir", type=Path, default=None)
    parser.add_argument("--out-dir", type=Path, default=OUT_DIR)
    args = parser.parse_args()
    summary = run(args.version_dir or latest_version_dir(), args.out_dir)
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
