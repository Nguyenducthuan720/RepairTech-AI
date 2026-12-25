"""How customers actually type. Accents matter: cháy/chạy, phồng/phòng and nổ/nó differ only by them."""
import os
import unittest
from unittest.mock import patch

from app.rag import DiagnoseRequest, detect_hazard, diagnose, local_lookup, out_of_scope, topic_for


class RealPhrases(unittest.TestCase):
    def test_dangerous_reports_always_warn(self):
        for text in (
            "pin phình to", "pin sưng", "pin của em nó bị phù", "cháy nguồn", "máy bị cháy", "mùi cháy", "dây sạc cháy xém",
            "nguồn bị nổ", "nghe tiếng nổ lớn rồi máy tắt", "xẹt lửa", "ổ điện xẹt ra lửa", "chập điện", "bị chập main",
            "chạm vào vỏ thấy giật nhẹ", "cầm máy tê tê tay", "đổ nước vào laptop", "làm đổ cà phê lên bàn phím",
            "máy bị vào nước", "máy ướt sũng", "laptop rớt xuống hồ bơi", "sạc chảy nhựa", "pin rò rỉ dung dịch",
            "do nuoc vao may", "chap dien", "pin phinh", "battery swelling", "I spilled water on my laptop",
            "không những bốc khói mà còn nổ", "Máy KHÔNG lên nguồn và có mùi khét", "tản nhiệt nước bị rò rỉ",
        ):
            with self.subTest(text):
                self.assertIsNotNone(detect_hazard(text))

    def test_harmless_words_do_not_warn(self):
        for text in (
            "máy chạy nóng", "chạy hết pin trong 2 tiếng", "mua ở nước ngoài", "đổi màn hình", "pin phù hợp với máy",
            "máy văn phòng", "sạc dự phòng", "khởi động lâu", "wifi chập chờn", "giật lag khi chơi game", "nó không lên hình",
            "lắp tản nhiệt nước vào case", "chưa từng bị đổ nước", "máy chưa hề có khói hay mùi khét", "pin vẫn tốt, không phồng",
            "phần mềm chống cháy nổ", "ứng dụng treo do nước đi sai", "apache spark bị lỗi", "tường lửa chặn mạng",
        ):
            with self.subTest(text):
                self.assertIsNone(detect_hazard(text))

    def test_everyday_descriptions_reach_the_right_card(self):
        for text, code in {
            "máy không khởi động được": "VI-SUPPORT-POWER-LAPTOP", "laptop bật không lên": "VI-SUPPORT-POWER-LAPTOP",
            "nhiệt độ cpu 95 độ": "VI-KAGGLE-ISS-000022", "máy lag quá": "VI-SUPPORT-SLOW",
            "mấy phím bấm không ăn": "VI-SUPPORT-KEYBOARD", "không vào được win": "VI-SUPPORT-BOOT",
            "webcam không lên": "VI-SUPPORT-CAMERA", "pin dùng được 30 phút là hết": "VI-SUPPORT-BATTERY",
            "bật máy không lên hình": "VI-SUPPORT-DISPLAY-LAPTOP",
        }.items():
            with self.subTest(text):
                self.assertEqual((topic_for([{"sender": "user", "content": text}], "laptop") or [None])[0], code)

    def test_mentioning_or_having_fixed_wifi_is_not_a_fault(self):
        for text in ("quán nào ngon có wifi", "trước đây mất wifi, đã sửa xong", "máy có bluetooth 5.0"):
            with self.subTest(text):
                self.assertIsNone(topic_for([{"sender": "user", "content": text}], "laptop"))

    @patch.dict(os.environ, {"GEMINI_API_KEY": "t", "GEMINI_MODEL": "t", "GEMINI_EMBEDDING_MODEL": "t", "AI_DATABASE_URL": ""})
    @patch("app.rag.genai.Client")
    def test_other_devices_are_declined_without_calling_gemini(self, sdk):
        for text in ("điện thoại iphone của tôi hỏng màn hình", "máy in không in được"):
            answer = diagnose(DiagnoseRequest(device_kind="laptop", device_description="Laptop", messages=[{"sender": "user", "content": text}]))
            self.assertIn("chỉ tư vấn laptop và PC", answer["summary"])
            self.assertEqual((answer["possibleFaults"], answer["sources"]), ([], []))
        sdk.assert_not_called()
        for text in ("laptop không nhận iphone qua cổng usb", "không kết nối được máy in"):
            self.assertFalse(out_of_scope(text))

    def test_an_earlier_hazard_explains_itself(self):
        def ask(*texts):
            return diagnose(DiagnoseRequest(messages=[{"sender": "user", "content": t} for t in texts]))
        self.assertNotIn("trước đó", ask("pin phồng")["summary"])
        later = ask("pin phồng", "mua ram ddr4")
        self.assertTrue(later["safetyWarning"])
        self.assertIn("mở hội thoại mới", later["summary"])

    @patch("app.rag.retrieve_lexical")
    def test_common_words_do_not_attach_an_unrelated_document(self, lexical):
        lexical.return_value = [{"id": "1", "text": "Bàn phím ngoài bị liệt\nthay dây, bao gồm pin", "url": "u"}]
        self.assertEqual(local_lookup("thay pin bao nhiêu tiền")["sources"], [])


if __name__ == "__main__":
    unittest.main()
