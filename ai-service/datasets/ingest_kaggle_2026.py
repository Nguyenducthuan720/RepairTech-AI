"""Load two 2026 Kaggle sets: laptop models (device_models) and PC parts (draft products).

Preview is the default. --apply writes to the thesis database, adds missing rows only,
and never changes an existing model, product, price or stock level.
    python ai-service/datasets/ingest_kaggle_2026.py [--laptops] [--parts] [--apply]
"""
import argparse
from collections import Counter
import csv
import json
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from project_db import project_connection

RAW = Path(__file__).resolve().parent / "raw" / "datasets"
# The "cleaned" CSV fills missing weights, refresh rates and RAM with defaults. Read the raw one.
LAPTOP_CSV = RAW / "vibishjoe/2026-laptop-prices-and-specifications-in16k-items/versions/1/laptops_uncleaned.csv"
LAPTOP_REF = "kaggle:vibishjoe/2026-laptop-prices-and-specifications-in16k-items@v1"
PARTS_JSON = RAW / "lowellwoodiblessi/pc-builder-parts-dataset-2026/versions/4/pc-builder-parts.json"
PARTS_CREDIT = "TechFuelHQ PC Builder Parts Dataset (CC BY 4.0) https://techfuelhq.com/tools/pc-builder/"
STORE = "09558186-0c61-4bf4-9452-f2893042ac0d"
BRANDS = {"Lenovo", "HP", "Asus", "Dell", "Acer", "MSI", "Apple"}

# Roughly 2019 and later: Intel 10th gen+, Core Ultra and Core 3/5/7, Ryzen 4000+, Apple M, Snapdragon X.
MODERN_CPU = re.compile(
    r"\b1[0-4]th Gen Intel|\bCore Ultra\b|\bCore [3579] (?:Series \d )?\d{3}[A-Z]*\b"
    r"|Ryzen (?:AI\b|(?:Threadripper )?[3579](?: PRO)?\s+[4-9]\d{3})|\bApple M\d|\bSnapdragon X\b", re.I)
DESKTOP_WORDS = re.compile(r"\b(?:desktop|all[- ]in[- ]one|tablet|chromebox|mini pc)\b", re.I)
FAMILIES = {f.lower(): f for f in (
    "IdeaPad", "ThinkPad", "ThinkBook", "Legion", "Yoga", "LOQ", "VivoBook", "ZenBook", "ExpertBook",
    "ProArt", "ROG", "TUF", "Inspiron", "Latitude", "Vostro", "XPS", "Precision", "Alienware", "Aspire",
    "Swift", "Nitro", "Predator", "TravelMate", "Pavilion", "EliteBook", "ProBook", "ZBook", "Victus",
    "Omen", "Envy", "Spectre", "OmniBook", "MacBook", "Chromebook")}


NOISE = re.compile(r"(?:Gaming|Business|Thin|Light|&|and|Series|Edition|New|Powered|Foldable|Next|Inch(?:es)?|AI|PC"
                   r"|2[- ]?in[- ]?1|20[12]\d)", re.I)
# The code on the bottom label identifies the chassis, however the listing words the name.
CHASSIS = {"Asus": re.compile(r"\b[A-Z]{1,3}\d{3,4}[A-Z]{1,4}\b"),
           "Acer": re.compile(r"\b[A-Z]{1,5}\d{2,3}[A-Z]?-\d{2}[A-Z]{0,3}\b")}


def key(brand: str, model: str) -> tuple[str, str]:
    brand = brand.lower()
    return brand, " ".join(model.lower().split()).removeprefix(brand + " ")


def clean_model(brand: str, name: str, cpu: str = "", size: float | None = None) -> str | None:
    """Drop configuration text and retailer part numbers. None means the machine cannot be identified."""
    name = re.sub(r"[\u200b-\u200f\u202a-\u202e\ufeff]", "", name)
    if brand == "Apple":
        family = re.search(r"MacBook (Air|Pro|Neo)", name, re.I)
        chip = re.search(r"\bM\d(?: (?:Pro|Max|Ultra))?\b", cpu) or re.search(r"\bM\d(?: (?:Pro|Max|Ultra))?\b", name)
        return f"MacBook {family[1].title()} {int(size)} {chip[0]}" if family and chip and size else None
    head = re.split(r"(?:Laptop|Notebook|Ultrabook)\b", name, maxsplit=1, flags=re.I)[0]
    head = re.sub(r"\([^)]*\)?", " ", head)
    head = re.sub(rf"^\s*{re.escape(brand)}\b", "", head, flags=re.I)
    head = re.sub(r"(?<=[A-Z])Gaming\b", " ", head)  # "15-fa2554TXGaming"
    head = re.sub(r"\bOmen(?=\d)", "Omen ", head, flags=re.I)
    head = re.sub(r"\b2 in 1\b|\bNext Gen\b", " ", head, flags=re.I)
    head = re.sub(r"\b(Pro|Elite|Think|Idea|Vivo|Zen) Book\b", r"\1Book", head, flags=re.I)
    if brand == "Dell":
        g = re.search(r"\b(G\d{1,2})[- ](\d{4})\b", head, re.I)
        if g:
            return f"{g[1].upper()} {g[2]}"
        family = re.search(r"\b(Inspiron|Latitude|Vostro|XPS|Precision)\b", head, re.I)
        number = re.search(r"(?<![A-Z0-9])(\d{4})\b(?<!20[12]\d)", head, re.I)
        if family and number:
            inches = f"{int(size)} " if family[1].upper() == "XPS" and size else ""
            return f"{FAMILIES[family[1].lower()]} {inches}{number[1]}"
        if not re.search(r"\bAlienware\b", head, re.I):
            return None
    if brand == "Lenovo":
        head = re.sub(r"\b(1[3-8]) ?([A-Z]{3}) ?(\d{1,2})\b", r"\1\2\3", head)
        head = re.sub(r"\bG(?:en ?)?(\d{1,2})\b", r"Gen \1", head, flags=re.I)
    tokens = []
    for token in head.replace(",", " ").split():
        if NOISE.fullmatch(token) and not (token.lower() == "gaming" and tokens and
                                           tokens[-1].lower() in ("ideapad", "tuf", "pavilion")):
            continue
        if brand == "Asus" and (m := re.fullmatch(r"([A-Z]{1,3}\d{3,4}[A-Z]{0,4})(?:-[A-Z0-9]+)?", token, re.I)):
            token = m[1].upper()
        elif brand == "Acer" and (m := re.fullmatch(
                r"([A-Z]{1,5}\d{2,3}[A-Z]?-\d{2}[A-Z]{0,3})(-G\d)?(?:-[A-Z0-9]{3,4})?", token, re.I)):
            token = m[1].upper() + (m[2] or "").upper()
        elif brand == "MSI" and (re.fullmatch(r"-?\d{3,4}(?:IN|US|NEU)", token, re.I) or token.upper().startswith("9S7-")):
            continue
        elif brand == "MSI" and (m := re.fullmatch(r"([A-Z0-9]+)-\d{3,4}[A-Z]{0,3}", token, re.I)):
            token = m[1].upper()
        elif brand == "HP" and (m := re.fullmatch(r"(\d{2}(?:\.\d)?[a-z]?-(?:[a-z]{2}|[a-z])\d)\d{2,3}[a-z]{2}", token, re.I)):
            token = m[1].lower() + "xxx"  # HP's own series notation, for example 15-fd0xxx
        elif brand == "HP" and re.fullmatch(r"(?=.*\d)(?=.*[A-Z])[A-Z0-9]{7,}(?:#[A-Z0-9]+)?", token):
            continue
        elif re.fullmatch(r"[A-Z]{2}\.[A-Z0-9]{5}\.[A-Z0-9]{3}", token, re.I):
            continue
        elif re.fullmatch(r"(?=(?:.*\d){3})(?=.*[A-Z])[A-Z0-9]{7,}(?:[-#/][A-Z0-9]+)*", token, re.I):
            continue
        elif re.fullmatch(r"[A-Z]{3}-[A-Z]\d{6}\w*", token, re.I):
            continue
        tokens.append(FAMILIES.get(token.lower(), token))
    if brand in ("Dell", "HP"):  # "15 250R G10", "Pavilion 15 15-eg2xxx": the bare size only repeats
        exact = [t for t in tokens if not re.fullmatch(r"1[3-8]", t)]
        tokens = exact if any(re.search(r"\d", t) and t.lower() != "x360" for t in exact) else tokens
        if brand == "Dell" and tokens is not exact:
            return None
    model = re.sub(r" Gen$", "", " ".join(tokens)).strip(" -/")
    # "15s", "E14" and names with a broken code are shared by several machines.
    if " -" in model or re.fullmatch(r"\d{2}[a-z]?|[ES]\d{2}", model):
        return None
    if brand in CHASSIS and not CHASSIS[brand].search(model):
        return None
    # A family name alone does not identify a machine.
    return model if re.search(r"\d", model) and 3 <= len(model) <= 60 else None


def identity(brand: str, model: str) -> tuple[str, str]:
    code = CHASSIS[brand].search(model) if brand in CHASSIS else None
    return key(brand, code[0] if code else model)


def first_number(text: str):
    found = re.search(r"\d+(?:\.\d+)?", text or "")
    return float(found[0]) if found else None


def observed(row: dict) -> dict:
    """Only values stated by the listing. A blank cell stays absent."""
    value = lambda name: " ".join((row.get(name) or "").split())
    ram = re.search(r"(LP)?DDR\d[A-Z]?", value("RAM"), re.I)
    limit = first_number(value("Maximum RAM Supported"))
    adapter = re.search(r"(\d{2,3}(?:\.\d+)?) ?W", value("Adapter Type"), re.I)
    slots = re.match(r"([1-4])\b", value("RAM Slots"))
    size = first_number(value("Size"))
    return {k: v for k, v in {
        "cpu": value("Processor"), "gpu": value("GPU"),
        "ramType": ram[0].upper() if ram else None,
        "ramSlots": int(slots[1]) if slots else None,
        "maxRamGb": int(limit) if limit and limit >= 4 else None,
        "ssdInterface": value("SSD Interface"),
        "screenInches": size if size and 9 <= size <= 19 else None,
        "resolution": value("Resolution").replace(" pixels", ""),
        "battery": value("Battery"),
        "adapterWatts": float(adapter[1]) if adapter else None,
    }.items() if v}


def laptop_models(path=LAPTOP_CSV) -> tuple[list[dict], Counter]:
    models, skipped = {}, Counter()
    with path.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            brand = row["brand"].strip()
            if brand not in BRANDS:
                skipped["other_brand"] += 1
                continue
            if DESKTOP_WORDS.search(row["name"]):
                skipped["not_laptop"] += 1
                continue
            if not MODERN_CPU.search(row["Processor"] or ""):
                skipped["old_or_unknown_cpu"] += 1
                continue
            model = clean_model(brand, row["name"], row["Processor"] or "", first_number(row["Size"]))
            if not model:
                skipped["unclear_model"] += 1
                continue
            entry = models.setdefault(identity(brand, model), {"brand": brand, "names": Counter(), "variants": 0, "seen": {}, "urls": []})
            entry["names"][model] += 1
            entry["variants"] += 1
            if len(entry["urls"]) < 3:
                entry["urls"].append(row["url"])
            for name, item in observed(row).items():
                values = entry["seen"].setdefault(name, [])
                if item not in values:
                    values.append(item)
    result = []
    for e in models.values():
        # Most frequent wording wins. Ties go to the more descriptive one.
        e["model"] = max(e["names"], key=lambda n: (e["names"][n], len(n), n))
    for e in sorted(models.values(), key=lambda e: key(e["brand"], e["model"])):
        # Variants of one model differ, so every field is a list of what listings reported.
        result.append({"brand": e["brand"], "model": e["model"], "specifications": {
            **e["seen"], "variants": e["variants"], "urls": e["urls"],
            "verified": False, "note": "Tổng hợp từ tin đăng bán lẻ, chưa đối chiếu tài liệu hãng."}})
    return result, skipped


def import_laptops(db, models):
    existing = {key(b, m) for b, m in db.execute(
        "SELECT b.name, m.model FROM device_models m JOIN brands b ON b.id=m.brand_id")}
    new = [m for m in models if key(m["brand"], m["model"]) not in existing]
    for m in new:
        added = db.execute("""INSERT INTO device_models(device_type_id,brand_id,model,specifications,source_ref)
            SELECT t.id,b.id,%s,%s::jsonb,%s FROM device_types t, brands b WHERE t.code='laptop' AND b.name=%s
            ON CONFLICT (brand_id,device_type_id,model) DO NOTHING""",
            (m["model"], json.dumps(m["specifications"], ensure_ascii=False), LAPTOP_REF, m["brand"])).rowcount
        if added != 1:
            raise ValueError(f"Cannot add {m['brand']} {m['model']}, rolling back")
    return {"laptops_added": len(new), "already_present": len(models) - len(new)}


VENDORS = {"WD": "Western Digital", "Fractal": "Fractal Design", "NVIDIA FE": "NVIDIA"}
CATEGORIES = {"cpu": "CPU", "gpu": "GPU", "motherboard": "MAINBOARD", "ram": "RAM",
              "storage": "SSD", "psu": "PSU", "case": "CASE"}


def part_specs(group: str, p: dict) -> dict:
    unit = lambda name, suffix="": f"{p[name]}{suffix}" if p.get(name) is not None else None
    # Names match the specification keys that catalog filters and PC Build already read.
    fields = {
        "cpu": lambda: {"socket": p["socket"].replace("LGA1", "LGA 1"), "coreCount": unit("cores"),
                        "threadCount": unit("threads"), "power": unit("tdp_w"), "Memory Type": p["ram_type"],
                        "Boost": unit("boost_ghz", " GHz")},
        "gpu": lambda: {"VRAM": unit("vram_gb"), "power": unit("tgp_w"), "Minimum PSU": unit("psu_min_w", " W"),
                        "Length": unit("length_mm", " mm"), "PCIe": p["pcie"]},
        "motherboard": lambda: {"socket": p["socket"].replace("LGA1", "LGA 1"), "size": p["form_factor"],
                                "Memory Type": p["ram_type"], "Chipset": p["chipset"], "RAM Slots": unit("ram_slots"),
                                "Max Memory": unit("ram_max_gb", " GB"), "M.2 Slots": unit("m2_slots")},
        "ram": lambda: {"Capacity": unit("capacity_gb", " GB"), "Form Factor": "DIMM", "Memory Type": p["ram_type"],
                        "Kit": p["kit"], "Speed": unit("speed_mtps", " MT/s"), "CAS": unit("cas_latency")},
        "storage": lambda: {"Capacity": unit("capacity_gb", " GB"), "Interface/Type": p["interface"],
                            "Form Factor": p["form_factor"], "Read": unit("read_mbps", " MB/s"),
                            "Write": unit("write_mbps", " MB/s")},
        "psu": lambda: {"Wattage": unit("wattage_w", " W"), "Efficiency": p["efficiency"],
                        "Form Factor": p["form_factor"], "Modular": p["modular"]},
        "case": lambda: {"size": p["form_factor"], "Supports": ", ".join(p["supports_form_factors"]),
                         "Max GPU Length": unit("max_gpu_length_mm", " mm"),
                         "Max Cooler Height": unit("max_cpu_cooler_mm", " mm")},
    }[group]()
    return {k: str(v) for k, v in {**fields, "Nguồn": p.get("source"), "Dữ liệu": PARTS_CREDIT}.items() if v}


def pc_parts(path=PARTS_JSON) -> tuple[list[dict], Counter]:
    data, rows, skipped = json.loads(path.read_text(encoding="utf-8")), [], Counter()
    for group, category in CATEGORIES.items():
        for p in data[group]:
            if p["vendor"].endswith(" AIB"):  # a chip family, not something a shop can sell
                skipped["chip_family"] += 1
                continue
            brand = VENDORS.get(p["vendor"], p["vendor"])
            model = re.sub(r"^(?:WD[ _])", "WD ", p["model"], flags=re.I)
            name = model if model.lower().startswith(brand.lower()) else f"{brand} {model}"
            specs = part_specs(group, p)
            rows.append({"sku": "TF26-" + p["id"].upper(), "category": category, "brand": brand, "name": name[:200],
                         "description": " · ".join(f"{k} {v}" for k, v in list(specs.items())[:4] if k != "Nguồn"),
                         "specs": specs})
    if len({r["sku"] for r in rows}) != len(rows):
        raise ValueError("Repeated part id")
    return rows, skipped


def name_tokens(text: str) -> frozenset:
    noise = {"geforce", "radeon", "gddr7", "gddr6", "intel", "amd", "nvidia", "gb", "processor"}
    return frozenset(t for t in re.findall(r"[a-z0-9]+", re.sub(r"(\d+) ?gb\b", r"\1gb", text.lower()))
                     if t not in noise and not re.fullmatch(r"\d+gb", t))


def import_parts(db, rows):
    if not db.execute("SELECT 1 FROM providers p JOIN seller_profiles s ON s.provider_id=p.id WHERE p.id=%s",
                      (STORE,)).fetchone():
        raise ValueError("Missing RepairTech store")
    # The nine RT26 products describe some of the same retail parts.
    listed = {(c, name_tokens(n)) for c, n in db.execute("""SELECT c.code,p.name FROM products p
        JOIN categories c ON c.id=p.category_id WHERE p.sku LIKE 'RT26-%%'""")}
    result = Counter()
    for r in rows:
        if (r["category"], name_tokens(r["name"])) in listed:
            result["already_sold"] += 1
            continue
        # "Asus" and "ASUS" both exist. Reuse the spelling that existing products use.
        brand = db.execute("""SELECT b.id FROM brands b LEFT JOIN products p ON p.brand_id=b.id
            WHERE lower(b.name)=lower(%s) GROUP BY b.id,b.name ORDER BY count(p.id) DESC, b.name LIMIT 1""",
            (r["brand"],)).fetchone() or db.execute(
            "INSERT INTO brands(name) VALUES(%s) RETURNING id", (r["brand"],)).fetchone()
        row = db.execute("""INSERT INTO products(provider_id,category_id,brand_id,sku,name,description,price,status)
            SELECT %s,c.id,%s,%s,%s,%s,NULL,'draft' FROM categories c WHERE c.code=%s
            ON CONFLICT(provider_id,sku) DO NOTHING RETURNING id""",
            (STORE, brand[0], r["sku"], r["name"], r["description"], r["category"])).fetchone()
        if not row:
            result["already_present"] += 1
            continue
        db.execute("""INSERT INTO product_specifications(product_id,name,value)
            SELECT %s,key,value FROM jsonb_each_text(%s::jsonb)""", (row[0], json.dumps(r["specs"], ensure_ascii=False)))
        result["parts_added"] += 1
    return dict(result)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--laptops", action="store_true")
    parser.add_argument("--parts", action="store_true")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    both = not args.laptops and not args.parts
    models, skipped_models = laptop_models() if args.laptops or both else ([], {})
    parts, skipped_parts = pc_parts() if args.parts or both else ([], {})
    print({"laptop_models": len(models), "skipped_listings": dict(skipped_models),
           "parts": len(parts), "skipped_parts": dict(skipped_parts)})
    if not args.apply:
        return
    with project_connection() as db:  # one transaction for both sets
        if models:
            print(import_laptops(db, models))
        if parts:
            print(import_parts(db, parts))


if __name__ == "__main__":
    main()
