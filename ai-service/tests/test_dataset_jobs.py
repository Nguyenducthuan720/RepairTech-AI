import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

from psycopg.conninfo import conninfo_to_dict

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "datasets"))
from project_db import owner_dsn, project_connection
from ingest_parts import preview_url, sample_price
from prepare_pc_parts import process_storage


class DatasetJobTests(unittest.TestCase):
    def test_drive_capacity_comes_from_the_name(self):
        for name, space, expected in [
            ("Inland 1TB TD510 NVME 1 TB M.2-2280 Solid State Drive (1TB TD510 NVME)", "2000", "1000 GB"),
            ("Acer SA100 1.92 TB 2.5\" Solid State Drive (BL.9BWWA.105)", "1000", "1920 GB"),
            ("Seagate Exos X16 12 TB 3.5\" 7200 RPM Internal Hard Drive (ST12000NM001G)", "1000", "12000 GB"),
            ("Unnamed Solid State Drive", "500", "500 GB")]:
            with self.subTest(name=name):
                part = process_storage({"name": name, "space": space, "type": "NVME"})
                self.assertIn({"name": "Capacity", "value": expected}, part["specifications"])
                self.assertIn(expected, part["description"])

    def test_refuses_foreign_cluster_settings_before_connecting(self):
        for key, value in [("POSTGRES_PORT", "5432"), ("POSTGRES_DB", "postgres"),
                           ("POSTGRES_HOST", "localhost"), ("POSTGRES_USER", "postgres"),
                           ("PGHOSTADDR", "127.0.0.2"), ("PGSERVICE", "other"), ("PGOPTIONS", "-c port=5432")]:
            with self.subTest(key=key), patch.dict(os.environ, {key: value, "POSTGRES_PASSWORD": "example"}, clear=True):
                with self.assertRaises(ValueError):
                    owner_dsn()

    def test_password_with_uri_symbols(self):
        secret = "a@b#c/'d ?port=5432"
        with patch.dict(os.environ, {"POSTGRES_PASSWORD": secret}, clear=True):
            params = conninfo_to_dict(owner_dsn())
            self.assertEqual((params["password"], params["port"]), (secret, "5433"))

    @patch("project_db.load_dotenv")
    @patch("project_db.psycopg.connect")
    def test_checks_cluster_and_data_directory(self, connect, _):
        with patch.dict(os.environ, {"POSTGRES_PASSWORD": "test"}, clear=True):
            connect.return_value.execute.return_value.fetchone.return_value = (
                "repairtech_thesis", "repairtech_ai", "repairtech_owner", 5433, "127.0.0.1", "/other/pgdata")
            with self.assertRaises(ValueError):
                project_connection()
            connect.return_value.close.assert_called_once()

    def test_holdout_is_complete_and_reviews_require_all_fields(self):
        from evaluation.evaluate_rag import cases, read_reviews
        prompts = list(cases())
        self.assertEqual(len({q for _, _, q, _ in prompts}), 48)
        self.assertEqual(len({k for k, _, _, _ in prompts}), 48)
        self.assertEqual(sum(kind == "laptop" for _, kind, _, _ in prompts), 24)
        sheet = "<!-- diagnosis-review:start -->\n" + "\n".join(
            f"| {key} | {kind} | {question} |  |  |  |  |" for key, kind, question, _ in prompts
        ) + "\n<!-- diagnosis-review:end -->"
        allowed = {"DISPLAY_FAILURE"}
        self.assertFalse(read_reviews(sheet, allowed))
        valid = sheet.replace("|  |  |  |  |", "| DISPLAY_FAILURE | TEST | 2025-04-11 | test |", 1)
        self.assertEqual(read_reviews(valid, allowed), {"L01": {"DISPLAY_FAILURE"}})
        for change in (valid.replace("TEST", ""), valid.replace("DISPLAY_FAILURE", "FAKE"),
                       valid.replace("DISPLAY_FAILURE", "CLARIFY,DISPLAY_FAILURE"),
                       valid.replace("L01", "L02"), valid.replace("L01 | laptop", "L01 | pc")):
            with self.assertRaises(ValueError):
                read_reviews(change, allowed)

    def test_micro_metrics_penalize_extra_and_missing_labels(self):
        from evaluation.evaluate_rag import metrics
        def record(expected, predicted, ms):
            return dict(expected=expected, predicted=predicted, latencyMs=ms, model="test")
        rows = [record(["A", "B"], ["A"], 20), record(["C"], ["C", "D"], 10),
                record(["CLARIFY"], ["CLARIFY"], 70), record(["SAFETY"], ["SAFETY"], 30)]
        self.assertIsNone(metrics([]))
        result = metrics(rows)
        self.assertEqual(result["exactAccuracy"], .5)
        self.assertEqual(result["micro"], dict(tp=2, fn=1, fp=1, precision=.6667, recall=.6667, f1=.6667))
        self.assertEqual(result["latencyMs"], {"p50": 25, "p95": 70})

    def test_new_knowledge_routes_have_real_cards(self):
        from app.rag import topic_for
        from draft_vi import MAKERS
        from reviewed_vi import SUPPORT
        from ingest_device_models import COMPATIBILITY
        keys = {"VI-SUPPORT-" + key for key, *_ in SUPPORT}
        self.assertEqual(len(keys), len(SUPPORT))
        self.assertEqual(len({(model, sku) for model, _, codes in COMPATIBILITY for sku in codes}), 36)
        for kind, content, expected in (
            ("laptop", "man den", "DISPLAY-LAPTOP"), ("pc", "mất âm thanh", "AUDIO"),
            ("laptop", "pin chai", "BATTERY"), ("pc", "mất mạng LAN", "ETHERNET"),
            ("laptop", "trackpad bị đơ", "TOUCHPAD"), ("pc", "lỗi RAM", "MEMORY"),
            ("pc", "Windows update thất bại", "UPDATE"), ("pc", "boot loop", "BOOT"),
            ("pc", "micro không ghi được", "MIC"), ("pc", "Bluetooth ngắt", "BLUETOOTH"),
            ("laptop", "liệt phím", "KEYBOARD-LAPTOP"), ("pc", "màn nhấp nháy", "FLICKER"),
            ("pc", "không nhận dock", "USB"),
        ):
            topic = topic_for([dict(sender="user", content=content)], kind)
            self.assertEqual(topic[0], "VI-SUPPORT-" + expected)
            self.assertIn(topic[0], keys | {"VI-SUPPORT-" + key for key, *_ in MAKERS})

    def test_only_expected_image_hosts(self):
        for url in ("", "https://static/no-image.png", "https://cdna.pcpartpicker.com.evil.invalid/p.jpg"):
            self.assertEqual(preview_url(url, "SSD"), "/api/v1/part-illustrations/SSD")
        photo = "https://cdna.pcpartpicker.com/p.jpg"
        self.assertEqual(preview_url(photo, "RAM"), photo)
        self.assertGreater(sample_price("RAM", {"Capacity": "32 GB"}), sample_price("RAM", {"Capacity": "8 GB"}))

    def test_extended_compatibility_and_store_tariffs_integrity(self):
        from ingest_device_models import CHECKS, EXTENDED_COMPATIBILITY
        from seed_stores_and_pricing import BASE_TARIFFS, STORES

        seen_pairs = set()
        kinds = set()
        brands = set()
        for kind, brand, model, url, part_specs in EXTENDED_COMPATIBILITY:
            self.assertIn(kind, {"laptop", "pc"})
            self.assertTrue(url.startswith("https://"))
            kinds.add(kind)
            brands.add(brand)
            for sku, iface in part_specs:
                self.assertIn(iface, CHECKS)
                pair = (kind, brand, model, sku)
                self.assertNotIn(pair, seen_pairs)
                seen_pairs.add(pair)
        self.assertEqual(kinds, {"laptop", "pc"})
        self.assertGreaterEqual(len(brands), 6)
        self.assertGreaterEqual(len(seen_pairs), 150)

        self.assertEqual(len(STORES), 4)
        self.assertEqual(len({s["city"] for s in STORES}), 4)
        self.assertEqual(len(BASE_TARIFFS), 17)
        for cat, svc_name, lmin, lmax, insp in BASE_TARIFFS:
            self.assertTrue(svc_name.strip())
            self.assertGreater(lmin, 0)
            self.assertGreater(lmax, lmin)
            self.assertGreaterEqual(insp, 0)
