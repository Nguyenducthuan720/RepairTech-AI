"""A customer who tried the suggestions must be offered a next step, not the same checks again."""
import unittest
from unittest.mock import patch

from app.followup import ruled_out, still_broken
from app.rag import DiagnoseRequest, diagnose


class FollowUp(unittest.TestCase):
    def ask(self, first, then, faults=("CHARGING_ISSUE",), kind="laptop"):
        messages = [{"sender": "user", "content": first}, {"sender": "assistant", "content": "Kiểm tra."},
                    {"sender": "user", "content": then}]
        with patch.dict("os.environ", {"GEMINI_API_KEY": "", "AI_DATABASE_URL": ""}):
            return diagnose(DiagnoseRequest(messages=messages, device_kind=kind,
                                            suggested_faults=None if faults is None else list(faults)))

    def test_failed_attempts_are_recognised(self):
        for text in (
            "Tôi đã thử hết các cách bạn đề xuất mà vẫn không được", "vẫn ko đc", "van khong duoc", "đã thử rồi vẫn thế",
            "làm theo rồi mà không được", "đã làm đủ các bước, máy vẫn không nhận sạc", "vẫn chưa hết lỗi", "vẫn như cũ",
            "thử rồi, không ăn thua", "không hiệu quả bạn ơi", "vẫn bị", "vẫn còn tụt pin", "chưa khắc phục được",
            "đã đổi sạc khác vẫn vậy", "bó tay rồi", "đã thử nhưng chưa được", "nếu vẫn không được thì làm sao", "vẫn hỏng",
            "mình thử cả rồi cũng không được", "Đã cài lại driver, vẫn không thấy wifi",
        ):
            with self.subTest(text):
                self.assertIsNotNone(still_broken(text))

    def test_other_replies_are_not_failures(self):
        for text in (
            "đã thử và được rồi, cảm ơn", "vẫn chạy bình thường", "máy vẫn còn bảo hành", "tôi vẫn chưa thử",
            "chưa thử cách nào, máy vẫn không sạc", "vẫn không hiểu bước 2", "vẫn chưa biết kiểm tra thế nào",
            "tư vấn không rõ lắm", "vấn đề còn lại là gì", "cảm biến vân tay bị lỗi", "vẫn chưa mua sạc",
            "lúc đầu vẫn không được nhưng giờ hết lỗi rồi", "laptop không sạc", "máy văn phòng bị chậm",
        ):
            with self.subTest(text):
                self.assertIsNone(still_broken(text))

    def test_success_is_not_answered_with_more_checks(self):
        for text in ("đã thử, sạc được rồi cảm ơn", "được rồi bạn ơi", "máy hết lỗi rồi", "máy hoạt động bình thường rồi", "ok đã ổn"):
            with self.subTest(text):
                answer = self.ask("Laptop không nhận sạc", text)
                self.assertTrue(answer.get("resolved"))
                self.assertEqual(answer["possibleFaults"], [])
        for text in ("vẫn không được rồi", "không được rồi", "chưa được rồi", "sạc được rồi nhưng loa mất tiếng", "vậy là được rồi à?"):
            with self.subTest(text):
                self.assertNotIn("resolved", self.ask("Laptop không nhận sạc", text))

    def test_an_answer_to_a_question_is_not_a_failed_attempt(self):
        self.assertNotIn("unresolved", self.ask("PC bị màn hình xanh", "vẫn bị màn hình xanh", faults=(), kind="pc"))
        self.assertIn("unresolved", self.ask("PC bị màn hình xanh", "đã thử hết mà vẫn bị", faults=(), kind="pc"))

    def test_parts_already_swapped_are_ruled_out(self):
        for text, codes in {
            "đã thử sạc khác vẫn không được": ["CHARGER"], "đã thay pin mới mà vẫn tụt": ["LAPTOP_BATTERY"],
            "đã mua sạc mới và thay pin mới": ["CHARGER", "LAPTOP_BATTERY"], "đã thay ram rồi vẫn xanh": ["RAM"],
            "cắm màn hình khác vẫn đen": ["SCREEN"], "thử bộ nguồn khác vẫn im": ["PSU"],
            "đã đổi cáp sạc khác": [], "đã thử ổ điện khác": [], "có nên thay pin mới không": [], "chưa thay pin mới": [],
            "đã đổi ram sang khe khác": [], "cắm sạc không vào pin": [], "đã thử sạc cổng khác": [],
        }.items():
            with self.subTest(text):
                self.assertEqual(ruled_out([text]), codes)

    def test_follow_up_replaces_the_repeated_card(self):
        answer = self.ask("Laptop không nhận sạc", "Đã thử sạc khác mà vẫn không sạc")
        self.assertTrue(answer["unresolved"])
        self.assertEqual((answer["topicFault"], answer["ruledOut"]), ("CHARGING_ISSUE", ["CHARGER"]))

    def test_new_symptom_hazard_or_first_message_keep_the_normal_flow(self):
        self.assertNotIn("unresolved", self.ask("Laptop không nhận sạc", "Đã thử, vẫn không vào wifi"))
        self.assertNotIn("unresolved", self.ask("Laptop không nhận sạc", "Vẫn không được", faults=None))
        danger = self.ask("Laptop không nhận sạc", "Đã thử vẫn không được, giờ pin phồng lên")
        self.assertNotIn("unresolved", danger)
        self.assertIsNotNone(danger["safetyWarning"])
        self.assertIsNotNone(self.ask("Pin bị phồng", "Vẫn không được")["safetyWarning"])


if __name__ == "__main__":
    unittest.main()
