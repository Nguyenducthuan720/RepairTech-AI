from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "datasets"))
from ingest_kaggle_2026 import MODERN_CPU, clean_model, identity, name_tokens, observed, part_specs


class LaptopNames(unittest.TestCase):
    def test_drops_retail_codes_and_keeps_the_printed_model(self):
        for brand, name, size, expected in [
            ("Asus", "Asus TUF Gaming F15 FX566HM-HNO97TS Laptop (11th Gen Core i9/ 16GB)", 15.6, "TUF Gaming F15 FX566HM"),
            ("HP", "HP \u200e15-fd0467TU Laptop (13th Gen Core i5/ 16GB)", 15.6, "15-fd0xxx"),
            ("HP", "HP Victus 16-d0333TX Gaming Laptop (12th Gen)", 16.1, "Victus 16-d0xxx"),
            ("HP", "HP Victus 15-fa2554TXGaming Laptop (13th Gen)", 15.6, "Victus 15-fa2xxx"),
            ("HP", "HP 250 G8 5T9P8PA Laptop (11th Gen Core i3)", 15.6, "250 G8"),
            ("Lenovo", "Lenovo IdeaPad Gaming 3 15IHU6 82K101M5IN Laptop (11th Gen)", 15.6, "IdeaPad Gaming 3 15IHU6"),
            ("Lenovo", "Lenovo Thinkpad E14 G5 21ML008NUS Laptop (Ultra 7)", 14, "ThinkPad E14 Gen 5"),
            ("Acer", "Acer Aspire 7 A715-42G NH.QAYSI.001 Gaming Laptop (Ryzen 5)", 15.6, "Aspire 7 A715-42G"),
            ("MSI", "MSI Modern 14 D13MG-073IN Laptop (13th Gen)", 14, "Modern 14 D13MG"),
            ("Dell", "Dell 15 Inspiron 3530 IN3530XXXX001 Laptop (13th Gen)", 15.6, "Inspiron 3530"),
            ("Dell", "Dell G15-5511 Gaming Laptop (11th Gen)", 15.6, "G15 5511"),
        ]:
            with self.subTest(name=name):
                self.assertEqual(clean_model(brand, name, "", size), expected)
        self.assertEqual(clean_model("Apple", "Apple MacBook Pro 2022 MNEH3HN/A Laptop", "Apple M2", 13.3), "MacBook Pro 13 M2")

    def test_refuses_names_that_do_not_identify_a_machine(self):
        self.assertIsNone(clean_model("Apple", "Apple MacBook Air 2020 Laptop", "10th Gen Intel Core i3", 13.3))
        self.assertIsNone(clean_model("Dell", "Dell Inspiron Laptop (11th Gen)", "", 15.6))
        self.assertIsNone(clean_model("HP", "HP 15s Laptop (12th Gen)", "", 15.6))
        self.assertIsNone(clean_model("Asus", "Asus VivoBook 15 Laptop (11th Gen)", "", 15.6))

    def test_same_chassis_is_one_model(self):
        self.assertEqual(identity("Asus", "VivoBook X1504VAP"), identity("Asus", "VivoBook 15 X1504VAP"))

    def test_cpu_filter_keeps_recent_machines(self):
        for cpu in ("10th Gen Intel Core i3 1005G1", "Intel Core Ultra 5 Processor 225U", "Intel Core 5 210H",
                    "5th Gen AMD Ryzen 5  5500U", "Apple M4 Pro", "AMD Ryzen AI 9 HX 370"):
            self.assertRegex(cpu, MODERN_CPU)
        for cpu in ("8th Gen Intel Core i5 8250U", "3rd Gen Intel Core i5 3337U", "AMD APU A6 A6-9225",
                    "AMD Ryzen 5 3500U", ""):
            self.assertNotRegex(cpu, MODERN_CPU)

    def test_blank_cells_are_not_filled_in(self):
        self.assertEqual(observed({"Processor": "Apple M4", "RAM": "", "Size": "0 inches"}), {"cpu": "Apple M4"})


class Parts(unittest.TestCase):
    def test_unknown_values_are_left_out(self):
        specs = part_specs("gpu", {"vram_gb": 10, "tgp_w": 150, "psu_min_w": None, "length_mm": None, "pcie": "Gen4 x8"})
        self.assertNotIn("Minimum PSU", specs)
        self.assertNotIn("Length", specs)
        self.assertIn("CC BY 4.0", specs["Dữ liệu"])

    def test_recognises_a_part_the_store_already_sells(self):
        self.assertEqual(name_tokens("NVIDIA RTX 5080 Founders Edition"),
                         name_tokens("NVIDIA GeForce RTX 5080 Founders Edition 16GB GDDR7"))
        self.assertNotEqual(name_tokens("AMD Ryzen 9 9950X3D"), name_tokens("AMD Ryzen 9 9950X3D2 Dual Edition"))
