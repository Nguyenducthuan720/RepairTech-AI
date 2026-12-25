"""Load a private demo catalog. Never change a seller's stock, prices or published rows."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit

from project_db import project_connection
from prepare_pc_parts import OUT_DIR, RAW_BASE

DEMO = "09558186-0c61-4bf4-9452-f2893042ac0d"
IMAGE_DIR = Path(__file__).resolve().parents[2] / "backend" / "images" / "products"
HOSTS = {"cdna.pcpartpicker.com", "m.media-amazon.com", "images-na.ssl-images-amazon.com",
         "images-eu.ssl-images-amazon.com", "images-fe.ssl-images-amazon.com", "ecx.images-amazon.com"}


def preview_url(url, category):
    parsed = urlsplit(url)
    if parsed.scheme == "https" and parsed.netloc in HOSTS and parsed.path.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
        return url
    return f"/api/v1/part-illustrations/{category}"


def local_image(category, source):
    """Resolve a cached image, keeping the CSV address for attribution and recovery."""
    if category not in {"RAM", "SSD", "HDD", "PSU", "FAN", "CPU", "GPU", "MAINBOARD", "CASE"}:
        raise ValueError("Unexpected part category")
    prefix = "/api/v1/images/products/"
    parsed = urlsplit(source)
    if parsed.scheme == "https" and parsed.netloc in HOSTS and parsed.path.lower().endswith(".jpg"):
        key = ("pcp:" if parsed.netloc == "cdna.pcpartpicker.com" else "amazon:") + unquote(parsed.path)
        name = category.lower() + "-" + hashlib.sha256(key.encode()).hexdigest()[:24] + ".jpg"
        if (IMAGE_DIR / name).is_file():
            return prefix + name
    fallback = "illustration-" + category.lower() + ".svg"
    return prefix + fallback if (IMAGE_DIR / fallback).is_file() else source


def with_local_images(rows):
    for sku, cat, brand, name, desc, price, source, raw_specs in rows:
        image = local_image(cat, source)
        specs = json.loads(raw_specs)
        if image != source:
            if source.startswith("https://"):
                specs["URL ảnh gốc"] = source
            specs["Ảnh"] = "Minh họa nhóm hàng" if image.endswith(".svg") else "Ảnh lưu tại máy"
        yield sku, cat, brand, name, desc, price, image, json.dumps(specs, ensure_ascii=False)


def sample_price(category, specs):
    # Synthetic fixtures in VND. No sales data or exchange rates are implied.
    value = specs.get("Capacity", specs.get("Wattage", "0"))
    match = re.search(r"[0-9]+", value)
    n = int(match.group()) if match else 0
    base, unit = {"RAM": (120000, 40000), "SSD": (280000, 1100), "HDD": (350000, 450),
                  "PSU": (200000, 1200), "FAN": (350000, 0)}[category]
    return base + round(unit * n / 10000) * 10000


PC_GROUPS = {"CPU": "Bộ vi xử lý", "GPU": "Card màn hình", "MAINBOARD": "Bo mạch chủ", "CASE": "Vỏ máy tính"}


def modern_parts():
    """Manufacturer specifications and local photos for the demo store. All prices are simulated."""
    for key, cat, brand, name, price, specs, source, photo in [
        ("r5", "CPU", "AMD", "AMD Ryzen 5 9600X", 4650000,
         {"socket":"AM5","coreCount":"6","threadCount":"12","power":"65","Memory Type":"DDR5"},
         "https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-5-9600x.html",
         "https://www.amd.com/content/dam/amd/en/images/products/processors/ryzen/2613900-ryzen-5-9600x.jpg"),
        ("r7", "CPU", "AMD", "AMD Ryzen 7 9700X", 7100000,
         {"socket":"AM5","coreCount":"8","threadCount":"16","power":"65","Memory Type":"DDR5"},
         "https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-7-9700x.html",
         "https://www.amd.com/content/dam/amd/en/images/products/processors/ryzen/2613900-ryzen-7-9700x.jpg"),
        ("x3", "CPU", "AMD", "AMD Ryzen 7 9850X3D", 12900000,
         {"socket":"AM5","coreCount":"8","threadCount":"16","power":"120","Memory Type":"DDR5"},
         "https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-7-9850x3d.html",
         "https://www.amd.com/content/dam/amd/en/images/products/processors/ryzen/3764700-ryzen-9000-product.jpg"),
        ("r9", "CPU", "AMD", "AMD Ryzen 9 9950X3D2 Dual Edition", 22900000,
         {"socket":"AM5","coreCount":"16","threadCount":"32","power":"200","Memory Type":"DDR5"},
         "https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-9-9950x3d2-dual-edition.html",
         "https://www.amd.com/content/dam/amd/en/images/products/processors/ryzen/4270752-amd-ryzen-9000-series-x3d2/4270752-amd-ryzen-9000-series-x3d2-product-1.jpg"),
        ("b85", "MAINBOARD", "MSI", "MSI MAG B850 TOMAHAWK MAX WIFI", 5500000,
         {"socket":"AM5","size":"ATX","Memory Type":"DDR5"},
         "https://www.msi.com/Motherboard/MAG-B850-TOMAHAWK-MAX-WIFI/Specification",
         "https://p.jarcomputers.com/1000x1000/14/MBAMSI9117E62002_1000x1000.jpg"),
        ("x87", "MAINBOARD", "MSI", "MSI MAG X870 TOMAHAWK WIFI", 7400000,
         {"socket":"AM5","size":"ATX","Memory Type":"DDR5"},
         "https://www.msi.com/Motherboard/MAG-X870-TOMAHAWK-WIFI/Specification",
         "https://p1.akcdn.net/full/1350092641.msi-mag-x870-tomahawk-wifi.jpg"),
        ("g7", "GPU", "NVIDIA", "NVIDIA GeForce RTX 5070 Founders Edition 12GB GDDR7", 15900000,
         {"VRAM":"12","power":"250","Minimum PSU":"650 W","Length":"242 mm"},
         "https://www.nvidia.com/en-us/geforce/graphics-cards/50-series/rtx-5070-family/",
         "https://cdn.idealo.com/folder/Product/207379/6/207379659/s11_produktbild_max/nvidia-geforce-rtx-5070-founders-edition.jpg"),
        ("g8", "GPU", "NVIDIA", "NVIDIA GeForce RTX 5080 Founders Edition 16GB GDDR7", 32900000,
         {"VRAM":"16","power":"360","Minimum PSU":"850 W","Length":"304 mm"},
         "https://www.nvidia.com/en-us/geforce/graphics-cards/50-series/rtx-5080/",
         "https://cdn.idealo.com/folder/Product/208373/3/208373364/s1_produktbild_max/nvidia-geforce-rtx-5080-founders-edition.jpg"),
        ("g9", "GPU", "NVIDIA", "NVIDIA GeForce RTX 5090 Founders Edition 32GB GDDR7", 74900000,
         {"VRAM":"32","power":"575","Minimum PSU":"1000 W","Length":"304 mm"},
         "https://www.nvidia.com/en-us/geforce/graphics-cards/50-series/rtx-5090/",
         "https://cdn.idealo.com/folder/Product/206709/4/206709457/s1_produktbild_max/nvidia-geforce-rtx-5090-founders-edition.jpg"),
    ]:
        filename = "build-" + key + ".jpg"
        if not (IMAGE_DIR / filename).is_file():
            raise ValueError(f"Missing catalog photo {filename}")
        description = " · ".join(f"{k} {v}" for k, v in specs.items())
        specs.update({"Nguồn": source, "URL ảnh gốc": photo, "Ảnh": "Ảnh lưu tại máy",
                      "Loại giá": "VND giả lập, chỉ để kiểm thử", "Dữ liệu": "Thông số nhà sản xuất"})
        yield ("RT26-" + key.upper(), cat, brand, name, description, price,
               "/api/v1/images/products/" + filename, json.dumps(specs, ensure_ascii=False))


def publish_modern_demo(c, items):
    """Append only missing demo SKUs to the already published demo seller."""
    from reviewed_vi import REVIEWER
    if not c.execute("SELECT 1 FROM providers WHERE id=%s AND status='verified' AND is_demo FOR UPDATE",
                     (DEMO,)).fetchone():
        raise ValueError("Expected verified demo seller")
    c.execute("SELECT set_config('app.actor_id',%s,true)", (REVIEWER,))
    inserted = 0
    for sku, cat, brand, name, desc, price, img, spec in items:
        c.execute("INSERT INTO brands(name) VALUES(%s) ON CONFLICT DO NOTHING", (brand,))
        row = c.execute("""INSERT INTO products
            (provider_id,category_id,brand_id,sku,name,description,price,image_url,warranty_months,status,reviewed_at,reviewed_by)
            SELECT %s,c.id,b.id,%s,%s,%s,%s,%s,12,'published',now(),%s FROM categories c,brands b
            WHERE c.code=%s AND b.name=%s ON CONFLICT(provider_id,sku) DO NOTHING RETURNING id""",
            (DEMO,sku,name,'[DEMO • Giá giả lập] '+desc,price,img,REVIEWER,cat,brand)).fetchone()
        if row:
            c.execute("""INSERT INTO product_specifications(product_id,name,value)
                SELECT %s,key,value FROM jsonb_each_text(%s::jsonb)""", (row[0],spec))
            c.execute("UPDATE inventories SET on_hand=15 WHERE product_id=%s", (row[0],))
            inserted += 1
    return {"inserted": inserted}


def pc_components():
    """A bounded, deterministic selection from the four additional Kaggle CSVs."""
    from prepare_pc_parts import latest_version_dir, extract_brand
    base = latest_version_dir()
    for code, filename, pattern in [
        ("CPU", "CPU", r"Ryzen [3579] [57]\d{3}|Core i[3579]-1[23]"),
        ("GPU", "GPU", r"RTX [34]\d{3}|RX [67]\d{3}"),
        ("MAINBOARD", "Motherboard", r"B[56][56]0|Z[67]90|X[56]70"),
        ("CASE", "Case", r"ATX"),
    ]:
        with (base / (filename + ".csv")).open(encoding="utf-8-sig", newline="") as f:
            candidates = [r for r in csv.DictReader(f) if re.search(pattern, r["name"], re.I)
                          and r["image"].startswith("https://cdna.pcpartpicker.com/static/forever/images/product/")
                          and r["image"].endswith(".jpg")]
        seen = set()
        for r in sorted(candidates, key=lambda v: hashlib.sha256(v["url"].encode()).digest()):
            if r["image"] in seen:
                continue
            seen.add(r["image"])
            sku = code + "-" + r["url"].split("/product/")[1].split("/")[0]
            specs = {k:v for k,v in r.items() if k not in ("partType","brand","name","image","url") and v}
            specs.update({"Nguồn":r["url"], "Dữ liệu":"rohitmit98/pc-parts-by-type v" + base.name,
                          "Loại giá":"VND giả lập, chỉ để kiểm thử"})
            price = {"CPU": 2200000, "GPU": 4700000, "MAINBOARD": 1800000, "CASE": 650000}[code]
            yield (sku, code, extract_brand(r["name"]), r["name"][:200],
                   " · ".join(f"{k} {v}" for k,v in specs.items() if k in ('socket','size','VRAM','coreCount','power')),
                   price + len(seen) * 50000, r["image"], json.dumps(specs, ensure_ascii=False))
            if len(seen) == 24:
                break


def read_rows():
    summary = json.loads((OUT_DIR / "pc_parts_summary.json").read_text(encoding="utf8"))
    version = summary["dataset_version"]
    if not version.isdigit():
        raise ValueError("Invalid dataset version")
    images = {}
    for name in ("Memory", "Storage", "PSU", "Cooler"):
        with (RAW_BASE / version / (name + ".csv")).open(encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                images[row["url"].strip()] = row["image"].strip()
    rows = []
    with (OUT_DIR / "pc_parts_draft.jsonl").open(encoding="utf8") as f:
        for line in f:
            part = json.loads(line)
            cat = part["category_code"]
            image = preview_url(images[part["source_url"]], cat)
            specs = {item["name"]: item["value"] for item in part["specifications"]}
            price = sample_price(cat, specs)
            specs.update({"Nguồn": part["source_url"], "Dữ liệu": "rohitmit98/pc-parts-by-type v" + version,
                          "Loại giá": "VND giả lập, chỉ để kiểm thử",
                          "Ảnh": "Minh họa nhóm hàng" if image.startswith("/") else "URL nguồn chưa xác minh"})
            rows.append((part["sku"], cat, part["brand"], part["name"], part["description"],
                         price, image, json.dumps(specs, ensure_ascii=False)))
    if len(rows) != summary["exported_draft_products"] or len(set(r[0] for r in rows)) != len(rows):
        raise ValueError("Unexpected count or repeated SKU")
    return rows


def ingest_parts(conn, rows):
    conn.execute("""INSERT INTO providers(id, name, city, address_line, is_demo)
        VALUES (%s, 'RepairTech • Kho mẫu Kaggle', 'Demo', 'Dữ liệu kiểm thử', true)
        ON CONFLICT (id) DO NOTHING""", (DEMO,))
    if not conn.execute("SELECT 1 FROM providers WHERE id=%s AND is_demo AND status='pending' FOR UPDATE",
                        (DEMO,)).fetchone():
        raise ValueError("Refusing to modify a live provider")
    conn.execute("INSERT INTO seller_profiles(provider_id) VALUES (%s) ON CONFLICT DO NOTHING", (DEMO,))
    conn.execute("""CREATE TEMP TABLE part_stage(sku text PRIMARY KEY, category text, brand text,
        name text, description text, price bigint, image text, specs jsonb) ON COMMIT DROP""")
    with conn.cursor().copy("COPY part_stage FROM STDIN") as copy:
        for row in with_local_images(rows):
            copy.write_row(row)
    conn.execute("INSERT INTO brands(name) SELECT DISTINCT brand FROM part_stage ON CONFLICT DO NOTHING")
    result = conn.execute("""
        WITH added AS (
            INSERT INTO products(provider_id, category_id, brand_id, sku, name, description, price, image_url)
            SELECT %s, c.id, b.id, s.sku, s.name, '[DEMO • Giá giả lập] ' || s.description, s.price, s.image
            FROM part_stage s JOIN categories c ON c.code=s.category JOIN brands b ON b.name=s.brand
            ON CONFLICT (provider_id, sku) DO NOTHING RETURNING id, sku
        ), specs AS (
            INSERT INTO product_specifications(product_id,name,value)
            SELECT a.id, x.key, x.value FROM added a JOIN part_stage s USING(sku)
            CROSS JOIN LATERAL jsonb_each_text(s.specs) x RETURNING product_id
        ) SELECT count(*) FROM added""", (DEMO,)).fetchone()[0]
    count = conn.execute("""SELECT count(*) FROM products p JOIN part_stage s USING(sku)
        JOIN inventories i ON p.id=i.product_id WHERE p.provider_id=%s""", (DEMO,)).fetchone()[0]
    if count != len(rows):
        raise ValueError("Category or inventory missing, rolling back")
    return dict(loaded=count, inserted=result, source_images=sum(r[6].startswith("https://") for r in rows))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--pc-components", action="store_true", help="Select 24 each of CPU, GPU, mainboard and case")
    parser.add_argument("--modern-pc", action="store_true", help="Append modern PC components to published demo store")
    args = parser.parse_args()
    data = list(modern_parts()) if args.modern_pc else list(pc_components()) if args.pc_components else read_rows()
    if args.apply:
        with project_connection() as db:
            print(publish_modern_demo(db, data) if args.modern_pc else ingest_parts(db, data))
    else:
        print({"preview": len(data), "illustrations": sum(r[6].startswith("/") for r in data)})
