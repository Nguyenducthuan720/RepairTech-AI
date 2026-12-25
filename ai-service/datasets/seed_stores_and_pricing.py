"""Seed verified regional RepairTech service stores, store-specific labor tariffs,
active technicians, and role accounts for Store / Technician / Admin dashboards.

Idempotent: safe to re-run without creating duplicate providers, users, or service_prices.
Usage:
    python ai-service/datasets/seed_stores_and_pricing.py --apply
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from project_db import project_connection

# Bcrypt hash for local thesis evaluation accounts (password: RepairTech@2026)
DEV_PASSWORD_HASH = "$2b$10$WBqZPCEwvrjK/0EiVQqUT.rtiYEmeV/LlQjxD4LJIuIQNQ5u727BK"

# Base 17 tariffs covering all 13 hardware categories + 4 standalone service packages
BASE_TARIFFS = [
    ("CASE", "Chuyển linh kiện sang vỏ máy tính mới & đi dây gọn", 300_000, 450_000, 0),
    ("CHARGER", "Kiểm tra nguồn sạc & đầu cắm adapter laptop", 80_000, 120_000, 0),
    ("CPU", "Lắp đặt bộ vi xử lý CPU, cập nhật BIOS & tra keo tản nhiệt", 250_000, 350_000, 0),
    ("FAN", "Thay quạt tản nhiệt / tản CPU & tra keo tản nhiệt", 180_000, 280_000, 0),
    ("GPU", "Lắp đặt card đồ họa GPU, cài driver & stress test", 180_000, 250_000, 0),
    ("HDD", "Lắp đặt ổ cứng HDD & phân vùng lưu trữ", 120_000, 200_000, 0),
    ("KEYBOARD", "Thay bàn phím laptop chuẩn hãng", 200_000, 350_000, 0),
    ("LAPTOP_BATTERY", "Thay pin laptop & hiệu chuẩn mạch sạc", 150_000, 250_000, 0),
    ("MAINBOARD", "Thay thế bo mạch chủ Mainboard & cấu hình BIOS", 350_000, 500_000, 50_000),
    ("PSU", "Thay bộ nguồn PSU & đi dây gọn chuẩn luồng gió", 200_000, 300_000, 0),
    ("RAM", "Lắp đặt & nâng cấp RAM (kiểm tra dual-channel / XMP)", 100_000, 150_000, 0),
    ("SCREEN", "Thay màn hình laptop & kiểm tra cáp hiển thị", 250_000, 400_000, 0),
    ("SSD", "Lắp đặt ổ cứng SSD & cấu hình khởi động", 150_000, 250_000, 0),
    (None, "Cài đặt Windows/Linux, driver chuẩn & sao lưu dữ liệu", 150_000, 250_000, 0),
    (None, "Lắp ráp PC theo cấu hình, đi dây gọn & stress test", 350_000, 550_000, 0),
    (None, "Thẩm định & kiểm tra Laptop/PC cũ trước khi mua", 200_000, 300_000, 50_000),
    (None, "Vệ sinh bảo dưỡng Laptop/PC & tra keo tản nhiệt định kỳ", 180_000, 280_000, 0),
]

STORES = [
    {
        "existing_id": "09558186-0c61-4bf4-9452-f2893042ac0d",
        "name": "RepairTech Official Store",
        "city": "TP. Hồ Chí Minh",
        "address_line": "142 Nguyễn Thị Minh Khai, Quận 3, TP. Hồ Chí Minh",
        "rate_mult": 1.00,
        "source_ref": "repairtech:store-tariff-hcm-v1",
        "specialties": ["laptop_repair", "pc_build", "upgrade", "thermal_maintenance", "pre_purchase_inspection"],
        "opening_hours": {"start": "08:00", "end": "20:00", "days": "T2-CN"},
        "owner": ("store.hcm@repairtech.vn", "Nguyễn Minh Quân (Quản lý TP.HCM)", "0901112233"),
        "tech": ("tech.hcm@repairtech.vn", "Trần Đức Huy (KTV TP.HCM)", "0901112244", ["laptop_repair", "pc_build", "screen_replacement", "thermal_maintenance"]),
    },
    {
        "existing_id": None,
        "name": "RepairTech Hà Nội — Cầu Giấy",
        "city": "Hà Nội",
        "address_line": "88 Xuân Thủy, Quận Cầu Giấy, Hà Nội",
        "rate_mult": 1.05,
        "source_ref": "repairtech:store-tariff-hn-v1",
        "specialties": ["laptop_repair", "thinkpad_service", "pc_build", "upgrade", "data_recovery"],
        "opening_hours": {"start": "08:30", "end": "19:30", "days": "T2-CN"},
        "owner": ("store.hn@repairtech.vn", "Phạm Hoàng Nam (Quản lý Hà Nội)", "0902223344"),
        "tech": ("tech.hn@repairtech.vn", "Lê Văn Tùng (KTV Hà Nội)", "0902223355", ["thinkpad_service", "pc_build", "mainboard_diagnostics", "upgrade"]),
    },
    {
        "existing_id": None,
        "name": "RepairTech Đà Nẵng — Hải Châu",
        "city": "Đà Nẵng",
        "address_line": "215 Nguyễn Văn Linh, Quận Hải Châu, Đà Nẵng",
        "rate_mult": 0.90,
        "source_ref": "repairtech:store-tariff-dn-v1",
        "specialties": ["laptop_repair", "pc_build", "thermal_maintenance", "software_os"],
        "opening_hours": {"start": "08:00", "end": "19:00", "days": "T2-T7"},
        "owner": ("store.dn@repairtech.vn", "Võ Thanh Thảo (Quản lý Đà Nẵng)", "0903334455"),
        "tech": ("tech.dn@repairtech.vn", "Huỳnh Công Bảo (KTV Đà Nẵng)", "0903334466", ["laptop_repair", "thermal_maintenance", "software_os", "pc_build"]),
    },
    {
        "existing_id": None,
        "name": "RepairTech Cần Thơ — Ninh Kiều",
        "city": "Cần Thơ",
        "address_line": "64 Đường 30 Tháng 4, Quận Ninh Kiều, Cần Thơ",
        "rate_mult": 0.85,
        "source_ref": "repairtech:store-tariff-ct-v1",
        "specialties": ["laptop_repair", "upgrade", "software_os", "pre_purchase_inspection", "pc_build"],
        "opening_hours": {"start": "08:00", "end": "18:30", "days": "T2-T7"},
        "owner": ("store.ct@repairtech.vn", "Đặng Quốc Khánh (Quản lý Cần Thơ)", "0904445566"),
        "tech": ("tech.ct@repairtech.vn", "Bùi Tấn Phát (KTV Cần Thơ)", "0904445577", ["laptop_repair", "upgrade", "pre_purchase_inspection", "pc_build"]),
    },
]


def round_10k(val: float) -> int:
    return int(round(val / 10_000.0) * 10_000)


def ensure_user(db, email: str, full_name: str, phone: str, role_codes: list[str]) -> str:
    row = db.execute("SELECT id FROM users WHERE lower(email) = lower(%s)", (email,)).fetchone()
    if row:
        uid = str(row[0])
        db.execute(
            "UPDATE users SET full_name=%s, phone=%s, status='active', email_verified_at=coalesce(email_verified_at, now()) WHERE id=%s",
            (full_name, phone, uid),
        )
    else:
        uid = str(
            db.execute(
                """
                INSERT INTO users(email, password_hash, full_name, phone, email_verified_at, status)
                VALUES (%s, %s, %s, %s, now(), 'active')
                RETURNING id
                """,
                (email, DEV_PASSWORD_HASH, full_name, phone),
            ).fetchone()[0]
        )
    for code in role_codes:
        db.execute(
            """
            INSERT INTO user_roles(user_id, role_id)
            SELECT %s, id FROM roles WHERE code = %s
            ON CONFLICT (user_id, role_id) DO NOTHING
            """,
            (uid, code),
        )
    return uid


def apply_seed(db) -> dict:
    admin_id = ensure_user(db, "admin@repairtech.vn", "Quản trị viên RepairTech AI", "0909000001", ["admin", "customer"])
    cats = dict(db.execute("SELECT code, id FROM categories").fetchall())

    created_providers = 0
    upserted_tariffs = 0
    created_techs = 0

    for st in STORES:
        if st["existing_id"]:
            pid = st["existing_id"]
            db.execute(
                """
                UPDATE providers
                SET name=%s, city=%s, address_line=%s, status='verified',
                    verified_at=coalesce(verified_at, now()), verified_by=coalesce(verified_by, %s), is_demo=false
                WHERE id=%s
                """,
                (st["name"], st["city"], st["address_line"], admin_id, pid),
            )
        else:
            row = db.execute("SELECT id FROM providers WHERE name=%s", (st["name"],)).fetchone()
            if row:
                pid = str(row[0])
            else:
                pid = str(
                    db.execute(
                        """
                        INSERT INTO providers(name, city, address_line, status, verified_at, verified_by, is_demo)
                        VALUES (%s, %s, %s, 'verified', now(), %s, false)
                        RETURNING id
                        """,
                        (st["name"], st["city"], st["address_line"], admin_id),
                    ).fetchone()[0]
                )
                created_providers += 1

        # Seller + service profiles
        db.execute(
            """
            INSERT INTO seller_profiles(provider_id, return_policy)
            VALUES (%s, 'Đổi mới 1 đổi 1 trong 7 ngày nếu lỗi kỹ thuật; bảo hành linh kiện từ 6–36 tháng theo hãng.')
            ON CONFLICT (provider_id) DO UPDATE SET return_policy = EXCLUDED.return_policy
            """,
            (pid,),
        )
        db.execute(
            """
            INSERT INTO service_profiles(provider_id, specialties, opening_hours)
            VALUES (%s, %s, %s::jsonb)
            ON CONFLICT (provider_id) DO UPDATE
            SET specialties = EXCLUDED.specialties, opening_hours = EXCLUDED.opening_hours
            """,
            (pid, st["specialties"], json.dumps(st["opening_hours"], ensure_ascii=False)),
        )

        # Owner member
        owner_email, owner_name, owner_phone = st["owner"]
        owner_uid = ensure_user(db, owner_email, owner_name, owner_phone, ["seller", "service_provider", "customer"])
        db.execute(
            """
            INSERT INTO provider_members(provider_id, user_id, member_role, active)
            VALUES (%s, %s, 'owner', true)
            ON CONFLICT (provider_id, user_id) DO UPDATE SET member_role='owner', active=true
            """,
            (pid, owner_uid),
        )

        # Active technician
        tech_email, tech_name, tech_phone, tech_skills = st["tech"]
        tech_uid = ensure_user(db, tech_email, tech_name, tech_phone, ["technician", "customer"])
        db.execute(
            """
            INSERT INTO provider_members(provider_id, user_id, member_role, active)
            VALUES (%s, %s, 'staff', true)
            ON CONFLICT (provider_id, user_id) DO UPDATE SET member_role='staff', active=true
            """,
            (pid, tech_uid),
        )
        existing_tech = db.execute(
            "SELECT id FROM technicians WHERE provider_id=%s AND user_id=%s", (pid, tech_uid)
        ).fetchone()
        if not existing_tech:
            db.execute(
                "INSERT INTO technicians(provider_id, user_id, active, skills) VALUES (%s, %s, true, %s)",
                (pid, tech_uid, tech_skills),
            )
            created_techs += 1
        else:
            db.execute(
                "UPDATE technicians SET active=true, skills=%s WHERE id=%s", (tech_skills, existing_tech[0])
            )

        # Store-specific approved service tariffs (17 rows per store)
        for cat_code, svc_name, base_min, base_max, base_insp in BASE_TARIFFS:
            cat_id = cats.get(cat_code) if cat_code else None
            lmin = round_10k(base_min * st["rate_mult"])
            lmax = max(lmin + 50_000, round_10k(base_max * st["rate_mult"]))
            insp = round_10k(base_insp * st["rate_mult"]) if base_insp else 0

            existing_sp = db.execute(
                """
                SELECT id FROM service_prices
                WHERE provider_id=%s AND service_name=%s AND category_id IS NOT DISTINCT FROM %s
                """,
                (pid, svc_name, cat_id),
            ).fetchone()
            if existing_sp:
                db.execute(
                    """
                    UPDATE service_prices
                    SET labor_min=%s, labor_max=%s, inspection_fee=%s,
                        source_ref=%s, approved_at=coalesce(approved_at, now()), updated_at=now()
                    WHERE id=%s
                    """,
                    (lmin, lmax, insp, st["source_ref"], existing_sp[0]),
                )
            else:
                db.execute(
                    """
                    INSERT INTO service_prices(provider_id, category_id, service_name, labor_min, labor_max, inspection_fee, source_ref, approved_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, now())
                    """,
                    (pid, cat_id, svc_name, lmin, lmax, insp, st["source_ref"]),
                )
                upserted_tariffs += 1

    totals = db.execute(
        """
        SELECT
            (SELECT count(*) FROM providers WHERE status='verified') AS verified_providers,
            (SELECT count(*) FROM technicians WHERE active=true) AS active_technicians,
            (SELECT count(*) FROM service_prices WHERE approved_at IS NOT NULL) AS approved_tariffs
        """
    ).fetchone()
    return {
        "created_providers": created_providers,
        "created_technicians": created_techs,
        "inserted_tariffs": upserted_tariffs,
        "verified_providers": totals[0],
        "active_technicians": totals[1],
        "approved_tariffs": totals[2],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if not args.apply:
        print({"planned_stores": len(STORES), "tariffs_per_store": len(BASE_TARIFFS), "total_tariffs": len(STORES) * len(BASE_TARIFFS)})
        return
    with project_connection() as db:
        print(apply_seed(db))


if __name__ == "__main__":
    main()
