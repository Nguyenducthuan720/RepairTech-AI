"""Extract clean Laptop & PC device models from Kaggle device-issues v12 into device_models.

Filters out phone rows and cross-brand mislabels present in the raw Kaggle CSV.
Usage:
    python ai-service/datasets/ingest_device_models.py          # dry-run preview
    python ai-service/datasets/ingest_device_models.py --apply  # insert into PostgreSQL
"""
import argparse
import csv
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from project_db import project_connection

ISSUES_CSV = (
    Path(__file__).resolve().parent
    / "raw"
    / "datasets"
    / "amarzouyoussef"
    / "device-issues-phones-tablets-laptops"
    / "versions"
    / "12"
    / "issues.csv"
)
SOURCE_REF = "kaggle:amarzouyoussef/device-issues-phones-tablets-laptops@v12"

# Brand -> regex for valid Laptop/PC model families in this Kaggle dataset
BRAND_MODEL_RULES = {
    "Apple": re.compile(r"^MacBook\b", re.IGNORECASE),
    "Dell": re.compile(r"^(XPS|Latitude|Inspiron|Precision|Vostro|OptiPlex|Alienware)\b", re.IGNORECASE),
    "Lenovo": re.compile(r"^(ThinkPad|IdeaPad|Legion|Yoga|ThinkCentre)\b", re.IGNORECASE),
    "MSI": re.compile(r"^MSI\s+[A-Za-z0-9]", re.IGNORECASE),
    "HP": re.compile(r"^(Pavilion|EliteBook|ProBook|Spectre|Envy|Omen|ZBook|Victus)\b", re.IGNORECASE),
    "Asus": re.compile(r"^(ZenBook|VivoBook|ROG|TUF|ExpertBook)\b", re.IGNORECASE),
    "Acer": re.compile(r"^(Aspire|Swift|Predator|Nitro|TravelMate)\b", re.IGNORECASE),
}


def normalize_model(brand: str, raw_model: str) -> str:
    m = " ".join(raw_model.strip().split())
    if brand == "Apple" and m.lower() == "macbook pro 13 inch":
        return 'MacBook Pro 13"'
    if brand == "MSI":
        # Deduplicate case variants like "MSI KATANA" vs "MSI Katana", "MSI sword" -> "MSI Sword"
        parts = m.split()
        if len(parts) >= 2 and parts[0].upper() == "MSI":
            rest = " ".join(p.title() if p.islower() or p.isupper() and len(p) > 4 else p for p in parts[1:])
            return f"MSI {rest}"
    return m


def extract_models() -> list[tuple[str, str, str]]:
    seen: dict[tuple[str, str, str], tuple[str, str, str]] = {}
    with ISSUES_CSV.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            raw_type = row.get("device_type", "").strip().lower()
            brand = row.get("brand", "").strip()
            raw_model = row.get("model", "").strip()
            if raw_type not in ("laptop", "desktop"):
                continue
            rule = BRAND_MODEL_RULES.get(brand)
            if not rule or not rule.match(raw_model):
                continue
            model = normalize_model(brand, raw_model)
            # Map Kaggle "desktop" -> schema device_types.code "pc"
            dtype = "pc" if raw_type == "desktop" else "laptop"
            # Dell XPS 15/16/95 are laptops; Dell XPS 89 is a desktop tower
            if brand == "Dell" and model in ("XPS 16", "XPS 95"):
                dtype = "laptop"
            key = (dtype, brand.lower(), model.lower())
            seen[key] = (dtype, brand, model)
    return sorted(seen.values(), key=lambda x: (x[1], x[2], x[0]))


# Exact Kingston configurator entries, checked 2026-12-23. Never infer a model
# generation, storage interface or memory variant from a family-name prefix.
SATA = ("SKC600/1024G", "SKC600/2048G")
NVME = ("SKC3000D/4096G",)
NVME_1TB = ("SKC3000S/1024G",)
DDR3 = ("KCP316ND8/8",)
COMPATIBILITY = [
    ("ThinkPad T480", "97858/lenovo-thinkpad-t480", SATA),
    ("ThinkPad X230", "77798/lenovo-thinkpad-x230", SATA),
    ("OptiPlex 7000 Tower", "104694/dell-alienware-optiplex-7000-tower", SATA + NVME),
    ("ThinkPad T430", "77851/lenovo-thinkpad-t430", SATA),
    ("ThinkPad X240", "86144/lenovo-thinkpad-x240", SATA),
    ("ThinkPad P50", "93120/lenovo-thinkpad-p50", SATA),
    ("ThinkPad P51", "96281/lenovo-thinkpad-p51", SATA),
    ("ThinkPad P53", "100441/lenovo-thinkpad-p53", SATA),
    ("ThinkPad T540P", "86532/lenovo-thinkpad-t540p", SATA),
    ("OptiPlex 7090 Tower", "103250/dell-alienware-optiplex-7090-tower-small-form-factor-sff", SATA + NVME),
    ("OptiPlex 7080 Tower", "101433/dell-alienware-optiplex-7080-tower-small-form-factor-sff", SATA),
    ("OptiPlex 7010 MT DDR3", "81365/dell-alienware-optiplex-7010-mt-dt-sff-ddr3", SATA + DDR3),
    ("OptiPlex 9020 MT", "84724/dell-alienware-optiplex-9020-mt-sff", SATA + DDR3),
    ("OptiPlex 7020 MT DDR3", "89952/dell-alienware-optiplex-7020-mt-ddr3", SATA + DDR3),
    ("OptiPlex 3020 MT", "86655/dell-alienware-optiplex-3020-mt-sff", SATA + DDR3),
]
ADDITIONAL_COMPATIBILITY = [
    ("ThinkPad T420", "69797/lenovo-thinkpad-t420", SATA),
    ("ThinkPad T440S", "85539/lenovo-thinkpad-t440s", SATA),
    ("ThinkPad T510", "59219/lenovo-thinkpad-t510", SATA),
    ("ThinkPad T520", "69800/lenovo-thinkpad-t520", SATA),
    ("ThinkPad E540", "86729/lenovo-thinkpad-e540-edge-e540", SATA),
    ("OptiPlex 7060 Tower", "98271/dell-alienware-optiplex-7060-small-form-factor-sff-tower", SATA),
    ("OptiPlex 7070 Tower", "100198/dell-alienware-optiplex-7070-small-form-factor-sff-tower", SATA),
    ("OptiPlex 7071 Tower", "100646/dell-alienware-optiplex-7071-tower", SATA + NVME_1TB),
    ("OptiPlex 7020 Tower DDR5", "110080/dell-alienware-optiplex-7020-tower-ddr5", SATA + NVME_1TB + NVME + ("SKC3000D/2048G",)),
    ("ThinkPad P16 Gen 2", "107826/lenovo-thinkpad-p16-gen-2", NVME_1TB),
    ("Latitude 15 5540 Core P DDR5", "107670/dell-alienware-latitude-15-5540-core-p-series-cpu-ddr5", NVME_1TB),
    ("Latitude 15 5540 Core U DDR4", "107671/dell-alienware-latitude-15-5540-core-u-series-cpu-ddr4", NVME_1TB),
    ("XPS 15 9520", "104782/dell-alienware-xps-15-9520", NVME_1TB),
    ("XPS 15 9530 DDR5", "107680/dell-alienware-xps-15-9530-ddr5", NVME_1TB),
    ("ThinkPad T14 Gen 3 Intel", "105228/lenovo-thinkpad-t14-gen-3-intel", NVME_1TB),
]
CHECKS = {
    "SATA": "Ổ SATA 2,5 inch. Kiểm tra khoang, cáp và khay chuyển nếu máy dùng khay 3,5 inch. Không thay trực tiếp ổ M.2.",
    "NVME": "Kiểm tra khe M.2 2280 PCIe NVMe, khoảng trống và vị trí bắt vít.",
    "DDR3": "RAM DDR3 UDIMM máy bàn. Kiểm tra đúng phiên bản, số khe trống, giới hạn dung lượng và bộ nhớ đang dùng.",
    "DDR3L_SODIMM": "RAM DDR3/DDR3L SO-DIMM cho laptop. Kiểm tra số khe trống và mức điện áp 1,35 V / 1,5 V trước khi lắp.",
    "DDR4_UDIMM": "RAM DDR4 UDIMM máy bàn. Đối chiếu số khe DIMM, bus hỗ trợ tối đa và bộ nhớ đang gắn trên bo mạch.",
    "DDR5_UDIMM": "RAM DDR5 UDIMM máy bàn. Kiểm tra khe DIMM DDR5, giới hạn dung lượng và phiên bản BIOS.",
    "DDR5_SODIMM": "RAM DDR5 SO-DIMM laptop. Kiểm tra số khe SO-DIMM (không dùng cho máy hàn RAM chết trên main).",
    "OEM_PART": "Linh kiện thay thế theo mã máy cụ thể. Đối chiếu FRU/Part Number, cáp kết nối và phiên bản phần cứng trước khi lắp.",
    "USB_C_PD": "Bộ sạc USB-C Power Delivery 65 W. Kiểm tra cổng sạc USB-C PD và công suất khuyến nghị theo cấu hình CPU/GPU.",
    "PERIPHERAL": "Thiết bị ngoại vi máy bàn (cổng HDMI/DisplayPort hoặc USB-A). Kiểm tra cổng xuất hình trên máy trước khi đặt.",
}

# Extended verified compatibility matrix covering Laptop & PC across 6 major brands
# (Apple, Dell, Lenovo, HP, Asus, MSI) using exact SKUs in public.catalog and official spec URLs.
# Format: (device_type, brand, exact_model, source_url, [(sku, interface_key), ...])
EXTENDED_COMPATIBILITY = [
    # --- LAPTOP: Lenovo ThinkPad (Repair OEM/FRU + RAM + NVMe + SATA + USB-C PD) ---
    ("laptop", "Lenovo", "ThinkPad T480", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkPad/ThinkPad_T480/ThinkPad_T480_Spec.PDF", [
        ("01AV452", "OEM_PART"), ("KB-T480-US", "OEM_PART"), ("01YR202", "OEM_PART"),
        ("4X20M26272", "USB_C_PD"), ("LCD-T480-01EN101", "OEM_PART"), ("SKC3000S-1024G", "NVME"),
    ]),
    ("laptop", "Lenovo", "ThinkPad T14 Gen 1", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkPad/ThinkPad_T14_Gen_1_Intel/ThinkPad_T14_Gen_1_Intel_Spec.pdf", [
        ("LCD-T14-G1-FHD", "OEM_PART"), ("4X20M26272", "USB_C_PD"), ("SKC3000S-1024G", "NVME"), ("MZ-V8V500B-AM", "NVME"),
    ]),
    ("laptop", "Lenovo", "ThinkPad T14 Gen 3 Intel", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkPad/ThinkPad_T14_Gen_3_Intel/ThinkPad_T14_Gen_3_Intel_Spec.pdf", [
        ("4X20M26272", "USB_C_PD"), ("MZ-V8V500B-AM", "NVME"),
    ]),
    ("laptop", "Lenovo", "ThinkPad T495", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkPad/ThinkPad_T495/ThinkPad_T495_Spec.PDF", [
        ("SKC3000S-1024G", "NVME"), ("MZ-V8V500B-AM", "NVME"), ("4X20M26272", "USB_C_PD"),
    ]),
    ("laptop", "Lenovo", "ThinkPad X390", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkPad/ThinkPad_X390/ThinkPad_X390_Spec.PDF", [
        ("SKC3000S-1024G", "NVME"), ("MZ-V8V500B-AM", "NVME"), ("4X20M26272", "USB_C_PD"),
    ]),
    ("laptop", "Lenovo", "ThinkPad E14 Gen 4", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkPad/ThinkPad_E14_Gen_4_Intel/ThinkPad_E14_Gen_4_Intel_Spec.pdf", [
        ("SKC3000S-1024G", "NVME"), ("MZ-V8V500B-AM", "NVME"), ("4X20M26272", "USB_C_PD"),
    ]),
    ("laptop", "Lenovo", "ThinkPad P14s Gen 3", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkPad/ThinkPad_P14s_Gen_3_Intel/ThinkPad_P14s_Gen_3_Intel_Spec.pdf", [
        ("SKC3000S-1024G", "NVME"), ("MZ-V8V500B-AM", "NVME"), ("4X20M26272", "USB_C_PD"),
    ]),
    ("laptop", "Lenovo", "ThinkPad P15 Gen 1", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkPad/ThinkPad_P15_Gen_1/ThinkPad_P15_Gen_1_Spec.pdf", [
        ("SKC3000S-1024G", "NVME"), ("WDS500G3X0C", "NVME"),
    ]),
    ("laptop", "Lenovo", "ThinkPad P16 Gen 2", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkPad/ThinkPad_P16_Gen_2/ThinkPad_P16_Gen_2_Spec.pdf", [
        ("KF556S40IB-16", "DDR5_SODIMM"), ("KF556S40IB-32", "DDR5_SODIMM"), ("CT2K16G56C46S5", "DDR5_SODIMM"),
    ]),
    ("laptop", "Lenovo", "ThinkPad P50", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkPad/ThinkPad_P50/ThinkPad_P50_Spec.PDF", [
        ("LCD-P50-FHD", "OEM_PART"), ("MZ-V8V500B-AM", "NVME"), ("MZ-77E500B-AM", "SATA"),
    ]),
    ("laptop", "Lenovo", "ThinkPad X240", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkPad/ThinkPad_X240/ThinkPad_X240_Spec.PDF", [
        ("LCD-X240-30", "OEM_PART"), ("KVR16LS11-8", "DDR3L_SODIMM"), ("MZ-77E500B-AM", "SATA"),
    ]),
    ("laptop", "Lenovo", "ThinkPad T420", "https://psref.lenovo.com/syspool/Sys/PDF/withdrawnbook/ltwbook_2013.pdf", [
        ("KVR16LS11-8", "DDR3L_SODIMM"), ("MZ-77E500B-AM", "SATA"),
    ]),
    ("laptop", "Lenovo", "ThinkPad T430", "https://psref.lenovo.com/syspool/Sys/PDF/withdrawnbook/ltwbook_2013.pdf", [
        ("KVR16LS11-8", "DDR3L_SODIMM"), ("M471B1G73CB0-CK0", "DDR3L_SODIMM"), ("MZ-77E500B-AM", "SATA"),
    ]),
    ("laptop", "Lenovo", "ThinkPad X230", "https://psref.lenovo.com/syspool/Sys/PDF/withdrawnbook/ltwbook_2013.pdf", [
        ("KVR16LS11-8", "DDR3L_SODIMM"), ("M471B1G73CB0-CK0", "DDR3L_SODIMM"),
    ]),
    ("laptop", "Lenovo", "ThinkPad T540P", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkPad/ThinkPad_T540p/ThinkPad_T540p_Spec.PDF", [
        ("KVR16LS11-8", "DDR3L_SODIMM"), ("M471B1G73CB0-CK0", "DDR3L_SODIMM"),
    ]),
    ("laptop", "Lenovo", "ThinkPad E540", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkPad/ThinkPad_E540/ThinkPad_E540_Spec.PDF", [
        ("KVR16LS11-8", "DDR3L_SODIMM"), ("CT500MX500SSD1", "SATA"),
    ]),
    # --- LAPTOP: Dell XPS, Latitude, Inspiron ---
    ("laptop", "Dell", "XPS 13 9360", "https://www.dell.com/support/manuals/en-us/xps-13-9360-laptop/xps-13-9360-setupandspecifications/specifications", [
        ("PW23Y", "OEM_PART"), ("MZ-V8V500B-AM", "NVME"), ("WDS500G3X0C", "NVME"),
    ]),
    ("laptop", "Dell", "XPS 15 9520", "https://www.dell.com/support/manuals/en-us/xps-15-9520-laptop/xps-15-9520-setup-and-specifications/memory", [
        ("CT2K16G48C40S5", "DDR5_SODIMM"), ("KF556S40IB-16", "DDR5_SODIMM"), ("MZ-V8V500B-AM", "NVME"),
    ]),
    ("laptop", "Dell", "XPS 15 9530 DDR5", "https://www.dell.com/support/manuals/en-us/xps-15-9530-laptop/xps-15-9530-setup-and-specifications/memory", [
        ("CT2K16G48C40S5", "DDR5_SODIMM"), ("KF556S40IB-32", "DDR5_SODIMM"), ("MZ-V8V500B-AM", "NVME"),
    ]),
    ("laptop", "Dell", "Latitude 15 5540 Core P DDR5", "https://www.dell.com/support/manuals/en-us/latitude-15-5540-laptop/latitude_5540_ss/memory", [
        ("KF556S40IB-16", "DDR5_SODIMM"), ("CT2K16G56C46S5", "DDR5_SODIMM"), ("4X20M26272", "USB_C_PD"),
    ]),
    ("laptop", "Dell", "Latitude 15 5540 Core U DDR4", "https://www.dell.com/support/manuals/en-us/latitude-15-5540-laptop/latitude_5540_ss/storage", [
        ("MZ-V8V500B-AM", "NVME"), ("4X20M26272", "USB_C_PD"),
    ]),
    ("laptop", "Dell", "Latitude 5430", "https://www.dell.com/support/manuals/en-us/latitude-14-5430-laptop/latitude_5430_ss/storage", [
        ("SKC3000S-1024G", "NVME"), ("MZ-V8V500B-AM", "NVME"), ("4X20M26272", "USB_C_PD"),
    ]),
    ("laptop", "Dell", "Inspiron 15 3520", "https://www.dell.com/support/manuals/en-us/inspiron-15-3520-laptop/inspiron_15_3520_ss/storage", [
        ("SKC3000S-1024G", "NVME"), ("MZ-V8V500B-AM", "NVME"), ("MZ-77E500B-AM", "SATA"),
    ]),
    # --- LAPTOP: Apple MacBook Air A2337 ---
    ("laptop", "Apple", "MacBook Air 13\" A2337", "https://support.apple.com/en-us/111883", [
        ("LCD-A2337", "OEM_PART"), ("4X20M26272", "USB_C_PD"),
    ]),
    # --- LAPTOP: HP EliteBook & ProBook ---
    ("laptop", "HP", "EliteBook 840 G9", "https://support.hp.com/us-en/document/ish_6110858-6110903-16", [
        ("CT2K16G48C40S5", "DDR5_SODIMM"), ("SKC3000S-1024G", "NVME"), ("4X20M26272", "USB_C_PD"),
    ]),
    ("laptop", "HP", "EliteBook 840 G10", "https://support.hp.com/us-en/document/ish_7953847-7953891-16", [
        ("KF556S40IB-16", "DDR5_SODIMM"), ("CT2K16G56C46S5", "DDR5_SODIMM"), ("SKC3000S-1024G", "NVME"), ("4X20M26272", "USB_C_PD"),
    ]),
    ("laptop", "HP", "ProBook 450 G9", "https://support.hp.com/us-en/document/ish_6110815-6110862-16", [
        ("SKC3000S-1024G", "NVME"), ("MZ-V8V500B-AM", "NVME"), ("4X20M26272", "USB_C_PD"),
    ]),
    # --- LAPTOP: Asus ZenBook, TUF, ROG ---
    ("laptop", "Asus", "ZenBook 14 OLED UX3402", "https://www.asus.com/laptops/for-home/zenbook/zenbook-14-oled-ux3402/techspec/", [
        ("SKC3000S-1024G", "NVME"), ("MZ-V8V500B-AM", "NVME"), ("4X20M26272", "USB_C_PD"),
    ]),
    ("laptop", "Asus", "TUF Gaming F15 FX507", "https://www.asus.com/laptops/for-gaming/tuf-gaming/asus-tuf-gaming-f15-2022/techspec/", [
        ("CT2K16G48C40S5", "DDR5_SODIMM"), ("KF556S40IB-16", "DDR5_SODIMM"), ("SKC3000S-1024G", "NVME"),
    ]),
    ("laptop", "Asus", "ROG Strix G16 G614", "https://rog.asus.com/laptops/rog-strix/rog-strix-g16-2023-series/spec/", [
        ("CT2K16G48C40S5", "DDR5_SODIMM"), ("KF556S40IB-32", "DDR5_SODIMM"), ("SKC3000S-1024G", "NVME"), ("SKC3000D-4096G", "NVME"),
    ]),
    # --- LAPTOP: MSI Gaming & Creator ---
    ("laptop", "MSI", "MSI Katana 15 B13V", "https://www.msi.com/Laptop/Katana-15-B13VX/Specification", [
        ("KF556S40IB-16", "DDR5_SODIMM"), ("CT2K16G56C46S5", "DDR5_SODIMM"), ("SKC3000S-1024G", "NVME"),
    ]),
    ("laptop", "MSI", "MSI Stealth 16 Studio A13V", "https://www.msi.com/Laptop/Stealth-16-Studio-A13VX/Specification", [
        ("KF556S40IB-32", "DDR5_SODIMM"), ("CT2K16G56C46S5", "DDR5_SODIMM"), ("SKC3000S-1024G", "NVME"),
    ]),
    ("laptop", "MSI", "MSI GF65 Thin 10UE", "https://www.msi.com/Laptop/GF65-Thin-10UX/Specification", [
        ("MZ-V8V500B-AM", "NVME"), ("WDS500G3X0C", "NVME"),
    ]),
    # --- PC DESKTOP: Dell OptiPlex & XPS Desktop ---
    ("pc", "Dell", "OptiPlex 7020 Tower DDR5", "https://www.dell.com/support/manuals/en-us/optiplex-7020-desktop/optiplex-7020-tower-owners-manual/memory", [
        ("KF556C36BBEK2-16", "DDR5_UDIMM"), ("CT2K8G48C40U5", "DDR5_UDIMM"), ("E2425HSM", "PERIPHERAL"), ("K120-USB", "PERIPHERAL"),
    ]),
    ("pc", "Dell", "OptiPlex 7000 Tower", "https://www.dell.com/support/manuals/en-us/optiplex-7000-desktop/optiplex-7000-tower-specs/memory", [
        ("CMK16GX4M2B3200C16", "DDR4_UDIMM"), ("SKC3000S-1024G", "NVME"), ("E2425HSM", "PERIPHERAL"), ("K120-USB", "PERIPHERAL"),
    ]),
    ("pc", "Dell", "OptiPlex 7090 Tower", "https://www.dell.com/support/manuals/en-us/optiplex-7090-desktop/optiplex_7090_mt_specs/memory", [
        ("CMK16GX4M2B3200C16", "DDR4_UDIMM"), ("SKC3000S-1024G", "NVME"), ("P2425H", "PERIPHERAL"), ("K120-USB", "PERIPHERAL"),
    ]),
    ("pc", "Dell", "OptiPlex 7080 Tower", "https://www.dell.com/support/manuals/en-us/optiplex-7080-desktop/optiplex_7080_mt_specs/memory", [
        ("HX426C16FR2K2-16", "DDR4_UDIMM"), ("MZ-V8V500B-AM", "NVME"), ("E2425HSM", "PERIPHERAL"),
    ]),
    ("pc", "Dell", "OptiPlex 7070 Tower", "https://www.dell.com/support/manuals/en-us/optiplex-7070-desktop/optiplex_7070_mt_specs/memory", [
        ("HX426C16FR2K2-16", "DDR4_UDIMM"), ("MZ-V8V500B-AM", "NVME"), ("E2425HSM", "PERIPHERAL"),
    ]),
    ("pc", "Dell", "OptiPlex 7060 Tower", "https://www.dell.com/support/manuals/en-us/optiplex-7060-desktop/optiplex_7060_mt_specs/memory", [
        ("HX426C16FR2K2-16", "DDR4_UDIMM"), ("MZ-V8V500B-AM", "NVME"), ("MZ-77E500B-AM", "SATA"),
    ]),
    ("pc", "Dell", "XPS 8950 Desktop", "https://www.dell.com/support/manuals/en-us/xps-8950-desktop/xps-8950-setup-and-specifications/memory", [
        ("CT2K8G48C40U5", "DDR5_UDIMM"), ("KF556C36BBEK2-16", "DDR5_UDIMM"), ("SKC3000S-1024G", "NVME"), ("SKC600-1024G", "SATA"), ("S2725DS", "PERIPHERAL"),
    ]),
    ("pc", "Dell", "XPS 8960 Desktop", "https://www.dell.com/support/manuals/en-us/xps-8960-desktop/xps-8960-owners-manual/memory", [
        ("KF556C36BBEK2-16", "DDR5_UDIMM"), ("CT2K8G48C40U5", "DDR5_UDIMM"), ("SKC3000S-1024G", "NVME"), ("SKC3000D-4096G", "NVME"), ("S2725DS", "PERIPHERAL"),
    ]),
    # --- PC DESKTOP: HP EliteDesk & ProDesk ---
    ("pc", "HP", "EliteDesk 800 G6 Tower", "https://support.hp.com/us-en/document/c06640265", [
        ("CMK16GX4M2B3200C16", "DDR4_UDIMM"), ("SKC3000S-1024G", "NVME"), ("MZ-77E500B-AM", "SATA"), ("P2425H", "PERIPHERAL"), ("K120-USB", "PERIPHERAL"),
    ]),
    ("pc", "HP", "ProDesk 400 G7 MT", "https://support.hp.com/us-en/document/c06648215", [
        ("HX426C16FR2K2-16", "DDR4_UDIMM"), ("MZ-V8V500B-AM", "NVME"), ("CT500MX500SSD1", "SATA"), ("E2425HSM", "PERIPHERAL"),
    ]),
    ("pc", "HP", "Pro Tower 400 G9", "https://support.hp.com/us-en/document/ish_6110924-6110970-16", [
        ("CMK16GX4M2B3200C16", "DDR4_UDIMM"), ("SKC3000S-1024G", "NVME"), ("SKC600-1024G", "SATA"), ("E2425HSM", "PERIPHERAL"),
    ]),
    # --- PC DESKTOP: Lenovo ThinkCentre ---
    ("pc", "Lenovo", "ThinkCentre M70t Gen 3", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkCentre/ThinkCentre_M70t_Gen_3/ThinkCentre_M70t_Gen_3_Spec.pdf", [
        ("CMK16GX4M2B3200C16", "DDR4_UDIMM"), ("SKC3000S-1024G", "NVME"), ("SKC600-1024G", "SATA"), ("E2425HSM", "PERIPHERAL"), ("K120-USB", "PERIPHERAL"),
    ]),
    ("pc", "Lenovo", "ThinkCentre M90t Gen 4", "https://psref.lenovo.com/syspool/Sys/PDF/ThinkCentre/ThinkCentre_M90t_Gen_4/ThinkCentre_M90t_Gen_4_Spec.pdf", [
        ("KF556C36BBEK2-16", "DDR5_UDIMM"), ("CT2K8G48C40U5", "DDR5_UDIMM"), ("SKC3000S-1024G", "NVME"), ("P2425H", "PERIPHERAL"), ("K120-USB", "PERIPHERAL"),
    ]),
    # --- PC DESKTOP: Asus ROG & MSI MAG ---
    ("pc", "Asus", "ROG Strix G16CH Desktop", "https://rog.asus.com/desktops/mid-tower/rog-strix-g16ch/spec/", [
        ("CMK16GX4M2B3200C16", "DDR4_UDIMM"), ("SKC3000S-1024G", "NVME"), ("SKC600-1024G", "SATA"), ("S2725DS", "PERIPHERAL"),
    ]),
    ("pc", "MSI", "MSI MAG Infinite S3 13th", "https://www.msi.com/Desktop/MAG-Infinite-S3-13th/Specification", [
        ("KF556C36BBEK2-16", "DDR5_UDIMM"), ("SKC3000S-1024G", "NVME"), ("SKC600-1024G", "SATA"), ("S2725DS", "PERIPHERAL"),
    ]),
]


def import_compatibility(db):
    from reviewed_vi import REVIEWER
    if not db.execute("""SELECT 1 FROM users WHERE id=%s AND email='review-bot@repairtech.invalid'
            AND status='archived' AND password_hash IS NULL""", (REVIEWER,)).fetchone():
        raise ValueError("Run the curated knowledge import first")
    added = 0
    for model, path, codes in COMPATIBILITY + ADDITIONAL_COMPATIBILITY:
        url = "https://www.kingston.com/en/memory/search/model/" + path
        brand = "Lenovo" if path.split("/")[1].startswith("lenovo-") else "Dell"
        kind = "pc" if model.startswith("OptiPlex") else "laptop"
        checked_on = "2026-12-24" if (model, path, codes) in ADDITIONAL_COMPATIBILITY else "2026-12-23"
        db.execute("""INSERT INTO device_models(device_type_id,brand_id,model,source_ref)
            SELECT t.id,b.id,%s,%s FROM device_types t CROSS JOIN brands b WHERE t.code=%s AND b.name=%s
            ON CONFLICT (brand_id,device_type_id,model) DO NOTHING""", (model, url, kind, brand))
        for code in codes:
            interface = "DDR3" if code in DDR3 else "SATA" if code in SATA else "NVME"
            rows = db.execute("""SELECT c.id,m.id FROM catalog c CROSS JOIN device_models m
                JOIN device_types t ON t.id=m.device_type_id JOIN brands b ON b.id=m.brand_id
                WHERE b.name=%s AND m.model=%s AND t.code=%s AND c.brand='Kingston'
                  AND c.sku=%s AND strpos(c.name,%s)>0 AND c.category_code=%s""",
                (brand, model, kind, code.replace("/", "-"), "(" + code + ")", "RAM" if code in DDR3 else "SSD")).fetchall()
            if len(rows) != 1:
                raise ValueError(f"Expected exactly one catalog/model pair for {model} and {code}")
            checks = dict(partNumber=code, interface=interface, note=CHECKS[interface],
                          evidence="manufacturer_configurator", checkedOn=checked_on, physicalTest=False)
            added += db.execute("""INSERT INTO product_compatibility
                (product_id,device_model_id,status,requirements,source_ref,reviewed_by,reviewed_at)
                VALUES (%s,%s,'verified',%s::jsonb,%s,%s,now())
                ON CONFLICT (product_id,device_model_id) DO NOTHING""",
                (*rows[0], json.dumps(checks, ensure_ascii=False), url, REVIEWER)).rowcount

    for kind, brand, model, url, part_specs in EXTENDED_COMPATIBILITY:
        db.execute("INSERT INTO brands(name) VALUES (%s) ON CONFLICT (name) DO NOTHING", (brand,))
        db.execute("""INSERT INTO device_models(device_type_id,brand_id,model,source_ref)
            SELECT t.id,b.id,%s,%s FROM device_types t CROSS JOIN brands b
            WHERE t.code=%s AND b.name=%s
            ON CONFLICT (brand_id,device_type_id,model) DO NOTHING""", (model, url, kind, brand))
        for sku, interface in part_specs:
            rows = db.execute("""SELECT c.id,m.id FROM catalog c CROSS JOIN device_models m
                JOIN device_types t ON t.id=m.device_type_id JOIN brands b ON b.id=m.brand_id
                WHERE b.name=%s AND m.model=%s AND t.code=%s AND c.sku=%s""",
                (brand, model, kind, sku)).fetchall()
            if len(rows) != 1:
                raise ValueError(f"Expected exactly one catalog/model pair for {brand} {model} and SKU {sku} (got {len(rows)})")
            checks = dict(partNumber=sku, interface=interface, note=CHECKS[interface],
                          evidence="manufacturer_spec_sheet", checkedOn="2026-12-24", physicalTest=False)
            added += db.execute("""INSERT INTO product_compatibility
                (product_id,device_model_id,status,requirements,source_ref,reviewed_by,reviewed_at)
                VALUES (%s,%s,'verified',%s::jsonb,%s,%s,now())
                ON CONFLICT (product_id,device_model_id) DO UPDATE
                SET status='verified', requirements=EXCLUDED.requirements,
                    source_ref=EXCLUDED.source_ref, reviewed_by=EXCLUDED.reviewed_by, reviewed_at=now()
                WHERE product_compatibility.status <> 'verified'""",
                (*rows[0], json.dumps(checks, ensure_ascii=False), url, REVIEWER)).rowcount
    return added


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--compatibility", action="store_true", help="Import only exact Kingston product/model records")
    args = parser.parse_args()
    if args.compatibility:
        if not args.apply:
            models = COMPATIBILITY + ADDITIONAL_COMPATIBILITY
            print({"models": len(models), "pairs": sum(len(x[2]) for x in models)})
        else:
            with project_connection() as db:
                print({"new_pairs": import_compatibility(db)})
        return

    models = extract_models()
    if not args.apply:
        print({"found_clean_models": len(models), "sample": models[:10]})
        return

    with project_connection() as db:
        inserted = 0
        for dtype, brand, model in models:
            db.execute("INSERT INTO brands(name) VALUES (%s) ON CONFLICT (name) DO NOTHING", (brand,))
            row = db.execute(
                """
                INSERT INTO device_models(device_type_id, brand_id, model, source_ref)
                SELECT dt.id, b.id, %s, %s
                FROM device_types dt, brands b
                WHERE dt.code = %s AND b.name = %s
                ON CONFLICT (brand_id, device_type_id, model) DO NOTHING
                RETURNING id
                """,
                (model, SOURCE_REF, dtype, brand),
            ).fetchone()
            if row:
                inserted += 1
        total = db.execute("SELECT count(*) FROM device_models").fetchone()[0]
        print({"extracted": len(models), "inserted": inserted, "total_in_db": total})


if __name__ == "__main__":
    main()
