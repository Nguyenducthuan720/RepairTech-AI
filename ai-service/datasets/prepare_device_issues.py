"""Clean and prepare the Kaggle device-issues dataset for RepairTech AI.

Follows docs/datasets.md:
- Filters strictly to laptop and desktop records.
- Keeps issues.csv, fixes.csv, components.csv and attribution.csv (CC BY-SA 4.0).
- Ignores Moroccan Dirham (MAD) price tables; never invents VND prices or SKUs.
- Filters out non-diagnostic shopping/general questions.
- Outputs git-ignored draft artifacts under ai-service/datasets/raw/prepared/.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
from collections import Counter
from pathlib import Path

RAW_BASE = (
    Path(__file__).resolve().parent
    / "raw"
    / "datasets"
    / "amarzouyoussef"
    / "device-issues-phones-tablets-laptops"
    / "versions"
)
OUT_DIR = Path(__file__).resolve().parent / "raw" / "prepared"

ALLOWED_DEVICES = {"laptop", "desktop"}

# Filter out non-repair shopping / recommendation / meta questions.
NOISE_RE = re.compile(
    r"^(?:what(?:'s| is) a good|which .* should i buy|what(?:'s| is) the point of|"
    r"recommend(?:ations?)? for|best .* for |can anyone recommend|looking to buy)",
    re.IGNORECASE,
)

# Map Kaggle component codes -> RepairTech fault taxonomy & valid DB part categories.
COMPONENT_TO_FAULT: dict[str, tuple[str, str, str, list[str]]] = {
    "battery": ("Nguồn & Pin", "BATTERY_FAILURE", "Lỗi pin hoặc chai pin laptop", ["LAPTOP_BATTERY"]),
    "charging": ("Nguồn & Pin", "CHARGING_ISSUE", "Lỗi sạc hoặc mạch nạp nguồn", ["CHARGER", "LAPTOP_BATTERY"]),
    "power_supply": ("Nguồn & Pin", "PSU_POWER_FAILURE", "Lỗi bộ nguồn hoặc không lên nguồn", ["PSU", "CHARGER"]),
    "display": ("Hiển thị", "DISPLAY_FAILURE", "Lỗi màn hình hoặc tín hiệu hiển thị", ["SCREEN"]),
    "storage": ("Lưu trữ", "STORAGE_FAILURE", "Lỗi ổ cứng SSD/HDD hoặc không nhận ổ", ["SSD", "HDD"]),
    "memory": ("Bộ nhớ", "MEMORY_FAILURE", "Lỗi RAM hoặc không nhận bộ nhớ", ["RAM"]),
    "thermal": ("Tản nhiệt", "THERMAL_OVERHEATING", "Lỗi quá nhiệt hoặc hệ thống tản nhiệt", ["FAN"]),
    "keyboard": ("Thiết bị nhập", "KEYBOARD_FAILURE", "Lỗi bàn phím", ["KEYBOARD"]),
    "touchpad": ("Thiết bị nhập", "TOUCHPAD_FAILURE", "Lỗi bàn di chuột touchpad", []),
    "cpu": ("Bo mạch & Xử lý", "CPU_ISSUE", "Sự cố bộ vi xử lý CPU", ["FAN"]),
    "gpu": ("Hiển thị", "GPU_ISSUE", "Sự cố card đồ họa GPU", ["SCREEN", "FAN"]),
    "motherboard": ("Bo mạch & Xử lý", "MOTHERBOARD_ISSUE", "Sự cố bo mạch chủ", []),
    "usb_ports": ("Cổng kết nối", "USB_PORT_ISSUE", "Sự cố cổng USB / kết nối ngoại vi", []),
    "audio": ("Âm thanh", "AUDIO_ISSUE", "Sự cố loa hoặc micro", []),
    "wifi": ("Mạng & Kết nối", "WIFI_CONNECTIVITY", "Sự cố kết nối Wi-Fi", []),
    "bluetooth": ("Mạng & Kết nối", "BLUETOOTH_CONNECTIVITY", "Sự cố kết nối Bluetooth", []),
    "ethernet": ("Mạng & Kết nối", "ETHERNET_CONNECTIVITY", "Sự cố cổng mạng LAN", []),
    "boot": ("Hệ điều hành & Khởi động", "BOOT_FAILURE", "Lỗi khởi động hệ điều hành / BIOS", ["SSD", "HDD", "RAM"]),
    "drivers": ("Hệ điều hành & Khởi động", "DRIVER_ISSUE", "Lỗi trình điều khiển thiết bị (driver)", []),
    "os_update": ("Hệ điều hành & Khởi động", "OS_UPDATE_ISSUE", "Lỗi cập nhật hệ điều hành", []),
    "system_stability": ("Hệ điều hành & Khởi động", "SYSTEM_STABILITY", "Lỗi treo máy, màn hình xanh hoặc tự khởi động lại", ["RAM", "SSD", "FAN"]),
    "performance": ("Hệ điều hành & Khởi động", "PERFORMANCE_DEGRADATION", "Máy chạy chậm hoặc quá tải tài nguyên", ["RAM", "SSD", "FAN"]),
}


def latest_version_dir() -> Path:
    versions = [p for p in RAW_BASE.iterdir() if p.is_dir() and p.name.isdigit()]
    if not versions:
        raise FileNotFoundError(f"No downloaded dataset version found under {RAW_BASE}")
    return max(versions, key=lambda p: int(p.name))


def clean_text(text: str | None) -> str:
    if not text:
        return ""
    text = re.sub(r"\s+", " ", text).strip()
    return "" if text.lower() in {"not specified", "none detected", "nan", "null"} else text


def build_chunk_content(issue: dict, best_fix: dict | None, attr: dict) -> str:
    parts = [
        f"Thiết bị: {issue['device_type']} | Hãng: {issue['brand']} | Model: {issue['model']}",
        f"Nhóm linh kiện/lỗi: {issue['component']} ({issue['issue_category']})",
        f"Vấn đề: {clean_text(issue['problem'])}",
    ]
    symptoms = clean_text(issue.get("symptoms"))
    if symptoms:
        parts.append(f"Triệu chứng ghi nhận: {symptoms}")
    err = clean_text(issue.get("error_codes"))
    if err:
        parts.append(f"Mã lỗi: {err}")
    desc = clean_text(issue.get("description"))
    if desc:
        parts.append(f"Mô tả chi tiết: {desc[:900]}")
    if best_fix:
        parts.append(f"Hướng xử lý tham khảo (votes={best_fix.get('fix_votes', '0')}): {clean_text(best_fix['fix_text'])[:1100]}")
    license_name = attr.get("license") or "CC BY-SA 4.0"
    author = attr.get("author") or "Unknown"
    parts.append(f"Nguồn: {issue['source']} | Tác giả: {author} | Giấy phép: {license_name}")
    return "\n".join(parts)


def run(version_dir: Path, out_dir: Path, max_draft_docs: int | None = None) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)

    with open(version_dir / "fixes.csv", encoding="utf-8", errors="replace") as f:
        fixes_by_ref: dict[str, list[dict]] = {}
        for row in csv.DictReader(f):
            fixes_by_ref.setdefault(row["issue_ref"], []).append(row)

    for ref, items in fixes_by_ref.items():
        items.sort(key=lambda r: float(r.get("fix_votes") or 0), reverse=True)

    with open(version_dir / "attribution.csv", encoding="utf-8", errors="replace") as f:
        attr_by_ref = {row["issue_ref"]: row for row in csv.DictReader(f)}

    draft_docs: list[dict] = []
    clarification_cases: list[dict] = []
    stats = Counter()

    with open(version_dir / "issues.csv", encoding="utf-8", errors="replace") as f:
        for row in csv.DictReader(f):
            stats["total_rows"] += 1
            device_type = (row.get("device_type") or "").strip().lower()
            if device_type not in ALLOWED_DEVICES:
                stats["skipped_non_pc_laptop"] += 1
                continue

            problem = clean_text(row.get("problem"))
            if len(problem) < 12 or NOISE_RE.search(problem):
                stats["skipped_noise"] += 1
                continue

            ref = row["issue_ref"]
            attr = attr_by_ref.get(ref, {})
            source_url = clean_text(attr.get("question_url"))
            if not source_url:
                stats["skipped_missing_url"] += 1
                continue

            comp = (row.get("component") or "").strip().lower()
            fault_meta = COMPONENT_TO_FAULT.get(comp)
            fixes = fixes_by_ref.get(ref, [])

            if fixes:
                best_fix = fixes[0]
                if len(clean_text(best_fix.get("fix_text"))) < 30:
                    stats["skipped_short_fix"] += 1
                    continue
                content = build_chunk_content(row, best_fix, attr)
                draft_docs.append({
                    "code": f"KAGGLE-{ref}",
                    "version": version_dir.name,
                    "title": problem[:240],
                    "source_url": source_url,
                    "status": "draft",
                    "is_demo": False,
                    "metadata": {
                        "dataset": "amarzouyoussef/device-issues-phones-tablets-laptops",
                        "dataset_version": version_dir.name,
                        "issue_ref": ref,
                        "fix_ref": best_fix["fix_ref"],
                        "device_type": device_type,
                        "brand": clean_text(row.get("brand")) or None,
                        "model": clean_text(row.get("model")) or None,
                        "component": comp,
                        "fault_code": fault_meta[1] if fault_meta else None,
                        "part_categories": fault_meta[3] if fault_meta else [],
                        "author": attr.get("author"),
                        "author_url": attr.get("author_url"),
                        "license": attr.get("license") or "CC BY-SA 4.0",
                    },
                    "chunks": [content],
                })
                stats["kept_knowledge_draft"] += 1
            else:
                clarification_cases.append({
                    "issue_ref": ref,
                    "device_type": device_type,
                    "brand": clean_text(row.get("brand")) or None,
                    "model": clean_text(row.get("model")) or None,
                    "component": comp,
                    "problem": problem,
                    "symptoms": clean_text(row.get("symptoms")) or None,
                    "source_url": source_url,
                })
                stats["kept_clarification_eval"] += 1

    if max_draft_docs is not None:
        draft_docs = draft_docs[:max_draft_docs]

    taxonomy = {
        "source_ref": f"kaggle:amarzouyoussef/device-issues-phones-tablets-laptops:v{version_dir.name}",
        "fault_categories": sorted({v[0] for v in COMPONENT_TO_FAULT.values()}),
        "faults": [
            {
                "category": v[0],
                "code": v[1],
                "name": v[2],
                "part_categories": v[3],
                "source_component": k,
            }
            for k, v in COMPONENT_TO_FAULT.items()
        ],
    }

    with open(out_dir / "knowledge_draft.jsonl", "w", encoding="utf-8") as f:
        for doc in draft_docs:
            f.write(json.dumps(doc, ensure_ascii=False) + "\n")

    with open(out_dir / "clarification_eval.jsonl", "w", encoding="utf-8") as f:
        for case in clarification_cases:
            f.write(json.dumps(case, ensure_ascii=False) + "\n")

    with open(out_dir / "fault_taxonomy.json", "w", encoding="utf-8") as f:
        json.dump(taxonomy, f, ensure_ascii=False, indent=2)

    summary = {
        "dataset_version": version_dir.name,
        "output_dir": str(out_dir),
        "stats": dict(stats),
        "exported_draft_docs": len(draft_docs),
        "exported_clarification_cases": len(clarification_cases),
        "fault_taxonomy_count": len(taxonomy["faults"]),
    }
    with open(out_dir / "summary.json", "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Prepare Kaggle device-issues dataset for RepairTech AI.")
    parser.add_argument("--version-dir", type=Path, default=None)
    parser.add_argument("--out-dir", type=Path, default=OUT_DIR)
    parser.add_argument("--limit", type=int, default=None, help="Optional max draft documents to export")
    args = parser.parse_args()
    version_dir = args.version_dir or latest_version_dir()
    summary = run(version_dir, args.out_dir, args.limit)
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
