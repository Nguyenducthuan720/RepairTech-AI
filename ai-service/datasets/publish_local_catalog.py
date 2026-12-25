"""Publish Kaggle products that have verified local .jpg images into public.catalog.

Keeps provider.is_demo = true so simulated Kaggle VND pricing remains transparent per SRS v1.1.
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from project_db import project_connection

DEMO_PROVIDER = "09558186-0c61-4bf4-9452-f2893042ac0d"
REVIEW_ACTOR = "644fed4b-28d2-47eb-b3ef-209d405655bd"


# Demo prices and inventory are separate from the public specification sources.
# Variant-dependent panels remain unverified even when a family name matches.
REPAIR_PARTS = [
    ("SCREEN", "Laptop", "Innolux", "N140HCA-EAC",
     "Màn hình laptop 14″ FHD IPS · 30 pin", 1450000, "",
     "Đối chiếu N140HCA-EAC, cáp 30 pin, vị trí giắc và ngàm của máy.",
     "https://www.laptopscreen.com/English/screen-part-number/N140HCA-EAC/"),
    ("SCREEN", "Laptop", "AUO", "B156HAN02.1",
     "Màn hình laptop 15,6″ FHD IPS · 30 pin", 1550000, "",
     "Đối chiếu B156HAN02.1, cáp 30 pin và tai bắt vít.",
     "https://www.laptopscreen.com/English/screen-part-number/B156HAN02.1/"),
    ("SCREEN", "Laptop", "Lenovo", "LCD-T480-01EN101",
     "Màn hình ThinkPad T480 14″ FHD · 30 pin", 1590000, "ThinkPad T480",
     "FRU 01EN101, eDP 30 pin, không cảm ứng. Không dùng cho bản cảm ứng hoặc WQHD.",
     "https://thinkparts.com/products/new-original-lenovo-thinkpad-t480-t480s-140-fhd-lcd-screen-ips-non-touch-01en101"),
    ("SCREEN", "Laptop", "Lenovo", "LCD-T480-QHD",
     "Màn hình ThinkPad T480 14″ QHD · 40 pin", 2250000, "ThinkPad T480",
     "Bản 2560 × 1440. Đối chiếu mã tấm nền, loại cáp, chiều rộng đầu nối và ngàm.",
     "https://www.laptopscreen.com/English/model/lenovo/THINKPAD~T480~SERIES/"),
    ("SCREEN", "Laptop", "Lenovo", "LCD-P50-FHD",
     "Màn hình ThinkPad P50 15,6″ FHD · 30 pin", 1790000, "ThinkPad P50",
     "Bản FHD 1920 × 1080. Kiểm tra cáp màn hình và vị trí ngàm.",
     "https://www.laptopscreen.com/English/model/Lenovo/THINKPAD~P50~SERIES/"),
    ("SCREEN", "Laptop", "Lenovo", "LCD-P50-4K",
     "Màn hình ThinkPad P50 15,6″ 4K · 40 pin", 3150000, "ThinkPad P50",
     "Bản 4K. Đối chiếu cáp 40 pin và mã tấm nền trước khi đặt.",
     "https://www.laptopscreen.com/English/model/Lenovo/THINKPAD~P50~SERIES/"),
    ("SCREEN", "Laptop", "Lenovo", "LCD-T14-G1-FHD",
     "Màn hình ThinkPad T14 Gen 1 14″ FHD · 30 pin", 1750000, "ThinkPad T14",
     "Chỉ tham khảo cho T14 thế hệ 1. Kiểm tra phiên bản cảm ứng và mã tấm nền.",
     "https://www.laptopscreen.com/English/model/Lenovo/THINKPAD~T14~%281ST~GEN%29/"),
    ("SCREEN", "Laptop", "Lenovo", "LCD-X240-30",
     "Màn hình ThinkPad X240 12,5″ · 30 pin", 1350000, "ThinkPad X240",
     "Đối chiếu phiên bản 20AM0015, độ phân giải và cáp 30 pin.",
     "https://www.laptopscreen.com/English/model/Lenovo/THINKPAD~X240~20AM0015/"),
    ("SCREEN", "Laptop", "Apple", "LCD-A2337",
     "Cụm màn hình MacBook Air 13″ A2337", 4550000, "MacBook Air 13\"",
     "Dành cho phiên bản A2337 cuối năm 2020. Cần đối chiếu mã máy và màu vỏ.",
     "https://www.ifixit.com/products/macbook-air-13-a2337-late-2020-display-assembly"),
    ("SCREEN", "PC", "Dell", "E2425HSM",
     "Màn hình rời Dell Pro 24 E2425HSM", 2690000, "",
     "Đối chiếu cổng HDMI, DisplayPort hoặc VGA với cổng xuất hình trên máy bàn.",
     "https://www.dell.com/en-us/shop/monitors/apd/dell-pro-24-adjustable-stand-monitor-e2425hsm/e2425hsm_monitor/-"),
    ("SCREEN", "PC", "Dell", "S2725DS",
     "Màn hình rời Dell 27 S2725DS QHD", 4790000, "",
     "Đối chiếu cổng xuất hình, cáp và khả năng xuất độ phân giải QHD.",
     "https://www.dell.com/en-us/shop/dell-27-monitor-s2725ds/apd/210-bmhc/monitors-monitor-accessories"),
    ("SCREEN", "PC", "Dell", "P2425H",
     "Màn hình rời Dell Pro 24 Plus P2425H IPS", 3650000, "",
     "Kiểm tra cổng tín hiệu và dây kết nối với máy bàn.",
     "https://www.dell.com/en-us/shop/p2425h-monitor/apd/210-bmgh/monitors-monitor-accessories"),
    ("KEYBOARD", "PC", "Logitech", "K120-USB",
     "Bàn phím USB Logitech K120", 195000, "",
     "Bàn phím rời có dây. Cần cổng USB phù hợp.",
     "https://www.logitech.com/en-us/shop/p/k120-usb-standard-computer.920-004422"),
    ("KEYBOARD", "Laptop", "Lenovo", "KB-T480-US",
     "Bàn phím laptop ThinkPad T480 có đèn nền", 690000, "ThinkPad T480",
     "Bố cục US International. Kiểm tra ngôn ngữ và loại cáp.",
     "https://www.ifixit.com/products/lenovo-thinkpad-t480-backlit-keyboard"),
    ("LAPTOP_BATTERY", "Laptop", "Lenovo", "01AV452",
     "Pin ngoài ThinkPad T480 24 Wh · 01AV452", 920000, "ThinkPad T480",
     "Pin ngoài cho T480 20L5 hoặc 20L6. Kiểm tra mã pin cũ, không thay cho pin trong.",
     "https://www.ifixit.com/products/01av452-lenovo-laptop-battery-genuine"),
    ("LAPTOP_BATTERY", "Laptop", "Dell", "PW23Y",
     "Pin Dell XPS 13 9360 · PW23Y", 1150000, "XPS 13",
     "Đối chiếu bản 9360 và mã pin PW23Y.",
     "https://www.ifixit.com/products/dell-xps-13-9360-replacement-battery"),
    ("CHARGER", "Laptop", "Lenovo", "4X20M26272",
     "Sạc laptop Lenovo USB-C 65 W", 590000, "ThinkPad T480",
     "Kiểm tra cổng USB-C hỗ trợ sạc, công suất và dây nguồn đi kèm.",
     "https://support.lenovo.com/my/en/solutions/ACC100355"),
    ("FAN", "Laptop", "Lenovo", "01YR202",
     "Quạt CPU laptop ThinkPad T480 · 01YR202", 520000, "ThinkPad T480",
     "Cần khớp FRU và phiên bản tản nhiệt của CPU và GPU.",
     "https://www.ifixit.com/Parts/Lenovo_ThinkPad_T480/Fans"),
]


# The old seed used desktop monitor photos for replacement LCD panels.
# Match only the bundled paths when migrating existing demo listings.
REPAIR_PHOTOS = {
    "B156HAN02.1": ("repair-b156han02-1.jpg", "real-monitor-asus-curved.jpg",
        "https://www.laptopscreen.com/img/screens/1000/B156HAN02.1_4.jpg"),
    "N140HCA-EAC": ("repair-n140hca-eac.jpg", "real-monitor-eizo-cg277.jpg",
        "https://www.laptopscreen.com/img/screens/1000/N140HCA-EBC_.jpg"),
    "LCD-X240-30": ("repair-lcd-x240-30.jpg", "real-monitor-benq-sw2700.jpg",
        "https://www.laptopscreen.com/img/screens/1000/LP125WH2(SP)(T1).jpg"),
    "LCD-T14-G1-FHD": ("repair-lcd-t14-g1-fhd.jpg", "real-monitor-asus-proart.jpg",
        "https://www.laptopscreen.com/img/screens/1000/B140HAN04.0.jpg"),
    "LCD-P50-FHD": ("repair-lcd-p50-fhd.jpg", "real-monitor-eizo-1080p.jpg",
        "https://www.laptopscreen.com/img/screens/1000/LP156WFB(SP)(B1)_.jpg"),
    "LCD-P50-4K": ("repair-lcd-p50-4k.jpg", "real-monitor-apple-xdr.jpg",
        "https://www.laptopscreen.com/img/screens/1000/laptop_LCD_screen_.jpg"),
    "LCD-T480-QHD": ("repair-lcd-t480-qhd.jpg", "real-monitor-eizo-ev3240x.jpg",
        "https://www.laptopscreen.com/img/screens/1000/laptop_LCD_screen_inverter.jpg"),
    "LCD-A2337": ("repair-lcd-a2337.jpg", "real-monitor-apple-tb.jpg",
        "https://cdn.shopify.com/s/files/1/0045/4092/4007/files/ZUSBL66BlysqeeKK.jpg?v=1746029562"),
    "PW23Y": ("repair-pw23y.jpg", "real-battery-dell.jpg",
        "https://cdn.shopify.com/s/files/1/0045/4092/4007/files/Hfu5SWn4u5URafHv.jpg?v=1780414482"),
    "KB-T480-US": ("repair-kb-t480-us.jpg", "real-keyboard-tp.jpg",
        "https://cdn.shopify.com/s/files/1/0045/4092/4007/files/3vO5D4WD63PeyRiy_99ecd263-2289-4b61-8955-0919efbce87c.jpg?v=1783012833"),
    "01YR202": ("repair-01yr202.jpg", "real-fan-laptop.jpg",
        "https://cdn.shopify.com/s/files/1/0045/4092/4007/products/hJPscLIt1KvlYQSI.jpg?v=1709224308"),
    "01AV452": ("repair-01av452.jpg", "real-battery-tp.jpg",
        "https://cdn.shopify.com/s/files/1/0045/4092/4007/products/FnYVIA5qxylAuD1M.jpg?v=1709223228"),
    "LCD-T480-01EN101": ("repair-lcd-t14-g1-fhd.jpg", "real-monitor-lg-led.jpg",
        "https://www.laptopscreen.com/img/screens/1000/B140HAN04.0.jpg"),
    "4X20M26272": ("repair-4x20m26272.jpg", "real-charger-usbc.jpg",
        "https://bizweb.dktcdn.net/thumb/grande/100/329/122/products/bo-nguon-laptop-lenovo-ac-65w-usb-c-4x20m26272-02.jpg?v=1725505045253"),
    "K120-USB": ("repair-k120-usb.png", "real-keyboard-k120.jpg",
        "https://resource.logitech.com/c_fill,q_auto,f_auto,dpr_1.0/d_transparent.gif/content/dam/logitech/en/products/keyboards/k120/gallery/k120-gallery-01-new.png"),
    "P2425H": ("repair-p2425h.png", "real-monitor-dell-pro.jpg",
        "https://i.dell.com/assetlink/img/global/monitor-p2425h-black-gallery-1-dl1expj-large.png?fmt=png-alpha&pscan=auto&scl=1&hei=804&wid=913&qlt=100,1&resMode=sharp2&size=913,804&chrss=full"),
    "S2725DS": ("repair-s2725ds.png", "real-monitor-lg-ultrafine.jpg",
        "https://i.dell.com/is/image/DellContent/content/dam/ss2/product-images/dell-client-products/peripherals/monitors/s-series/s2725ds/pdp/monitor-s2725ds-pdp-module-hero.psd?fmt=png-alpha&wid=900&hei=620"),
    "E2425HSM": ("repair-e2425hsm.jpg", "real-monitor-dell-silver.jpg",
        "https://tinviettien.vn/uploads/product/09_2026/52411_m__n_h__nh_dell_pro_e2425hsm__1_.jpg"),
}


def repair_photo(sku):
    filename, previous, source = REPAIR_PHOTOS[sku]
    path = Path(__file__).resolve().parents[2] / "backend" / "images" / "products" / filename
    with path.open("rb") as image:
        signature = b"\x89PNG\r\n\x1a\n" if path.suffix == ".png" else b"\xff\xd8\xff"
        if image.read(len(signature)) != signature:
            raise ValueError("Invalid product photo for " + sku)
    prefix = "/api/v1/images/products/"
    return prefix + filename, prefix + previous, source


def publish_repair_parts(db):
    import json
    if not db.execute("""SELECT 1 FROM providers p, users u WHERE p.id=%s AND p.is_demo AND p.status='verified'
        AND u.id=%s AND u.email='review-bot@repairtech.invalid' AND u.status='archived' AND u.password_hash IS NULL""",
        (DEMO_PROVIDER, REVIEW_ACTOR)).fetchone():
        raise ValueError("Expected the local demo seller and archived curation account")
    db.execute("SELECT set_config('app.actor_id', %s, true)", (REVIEW_ACTOR,))
    added = 0
    for category, scope, brand, sku, name, price, model, note, source in REPAIR_PARTS:
        db.execute("INSERT INTO brands(name) VALUES (%s) ON CONFLICT (name) DO NOTHING", (brand,))
        photo, previous, origin = repair_photo(sku)
        row = db.execute("""INSERT INTO products(provider_id,category_id,brand_id,sku,name,description,
            image_url,price,warranty_months,status,reviewed_by,reviewed_at)
            SELECT %s,c.id,b.id,%s,%s,%s,%s,%s,12,'published',%s,now()
            FROM categories c, brands b WHERE c.code=%s AND b.name=%s
            ON CONFLICT (provider_id,sku) DO NOTHING RETURNING id""",
            (DEMO_PROVIDER, sku, name, note, photo,
             price, REVIEW_ACTOR, category, brand)).fetchone()
        inserted = bool(row)
        if not inserted:
            row = db.execute("""SELECT id,image_url FROM products
                WHERE provider_id=%s AND sku=%s AND name=%s FOR UPDATE""", (DEMO_PROVIDER, sku, name)).fetchone()
            if not row:
                raise ValueError("Missing category or ambiguous SKU " + sku)
            if row[1] != photo:
                if row[1] != previous and not (row[1] or "").startswith("/api/v1/part-illustrations/"):
                    continue
                db.execute("UPDATE products SET image_url=%s WHERE id=%s", (photo, row[0]))
        product = row[0]
        db.execute("""INSERT INTO product_specifications(product_id,name,value)
            VALUES (%s,'Nguồn ảnh tham khảo',%s) ON CONFLICT DO NOTHING""", (product, origin))
        if not inserted:
            continue  # Initial inventory and compatibility belong to new listings only.
        added += 1
        db.execute("UPDATE inventories SET on_hand=10 WHERE product_id=%s", (product,))
        db.execute("""INSERT INTO stock_movements(product_id,delta_on_hand,delta_reserved,reason)
                      VALUES (%s,10,0,'demo')""", (product,))
        for key, value in (("Thiết bị", scope), ("Dòng máy", model), ("Tài liệu tham khảo", source)):
            if value:
                db.execute("INSERT INTO product_specifications(product_id,name,value) VALUES (%s,%s,%s)",
                           (product, key, value))
        if not model:
            continue
        device = db.execute("""SELECT m.id FROM device_models m JOIN brands b ON b.id=m.brand_id
            JOIN device_types t ON t.id=m.device_type_id WHERE m.model=%s AND b.name=%s AND t.code='laptop'""",
            (model, brand)).fetchone()
        if not device:
            raise ValueError("Unknown device model " + model)
        verified = sku in {"01AV452", "KB-T480-US"}
        db.execute("""INSERT INTO product_compatibility
            (product_id,device_model_id,status,requirements,source_ref,reviewed_by,reviewed_at)
            VALUES (%s,%s,%s,%s::jsonb,%s,%s,CASE WHEN %s THEN now() END)""",
            (product, device[0], "verified" if verified else "unknown",
             json.dumps(dict(note=note, physicalTest=False, evidence="parts_listing"), ensure_ascii=False),
             source, REVIEW_ACTOR if verified else None, verified))
    return added


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--repair-parts", action="store_true", help="Add demo repair parts and replace legacy demo photos")
    args = parser.parse_args()

    with project_connection() as db:
        if args.repair_parts:
            if not args.apply:
                for part in REPAIR_PARTS:
                    repair_photo(part[3])
            print({"repair_parts": len(REPAIR_PARTS), "added": publish_repair_parts(db) if args.apply else 0})
            return
        eligible = db.execute(
            """
            SELECT count(*)
            FROM products
            WHERE provider_id = %s
              AND image_url LIKE '/api/v1/images/products/%%.jpg'
              AND price IS NOT NULL
            """,
            (DEMO_PROVIDER,),
        ).fetchone()[0]

        if not args.apply:
            print({"eligible_local_jpg_products": eligible, "applied": False})
            return

        db.execute("SELECT set_config('app.actor_id', %s, true)", (REVIEW_ACTOR,))

        db.execute(
            """
            UPDATE providers
            SET status = 'verified',
                city = CASE WHEN city = 'Demo' THEN 'TP. Hồ Chí Minh' ELSE city END,
                verified_by = COALESCE(verified_by, %s::uuid),
                verified_at = COALESCE(verified_at, now())
            WHERE id = %s::uuid
            """,
            (REVIEW_ACTOR, DEMO_PROVIDER),
        )

        published = db.execute(
            """
            UPDATE products
            SET status = 'published',
                warranty_months = CASE WHEN warranty_months = 0 THEN 12 ELSE warranty_months END,
                reviewed_by = COALESCE(reviewed_by, %s::uuid),
                reviewed_at = COALESCE(reviewed_at, now())
            WHERE provider_id = %s::uuid
              AND image_url LIKE '/api/v1/images/products/%%.jpg'
              AND price IS NOT NULL
              AND status <> 'published'
            """,
            (REVIEW_ACTOR, DEMO_PROVIDER),
        ).rowcount

        stocked = db.execute(
            """
            UPDATE inventories i
            SET on_hand = 15
            FROM products p
            WHERE i.product_id = p.id
              AND p.provider_id = %s::uuid
              AND p.status = 'published'
              AND i.on_hand = 0
            """,
            (DEMO_PROVIDER,),
        ).rowcount

        catalog_total = db.execute("SELECT count(*) FROM public.catalog").fetchone()[0]
        by_cat = db.execute(
            "SELECT category_code, count(*)::int FROM public.catalog GROUP BY 1 ORDER BY 2 DESC"
        ).fetchall()

        print(
            {
                "applied": True,
                "newly_published": published,
                "newly_stocked": stocked,
                "catalog_visible_total": catalog_total,
                "by_category": dict(by_cat),
            }
        )


if __name__ == "__main__":
    main()
