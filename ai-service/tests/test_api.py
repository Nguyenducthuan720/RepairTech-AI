import json
import os
import threading
import time
import unicodedata
import unittest
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.main import app
from app.rag import (
    BACKUP_MODEL,
    BuildRequest,
    detect_user_intent,
    rank_builds,
    topic_for,
    DiagnoseRequest,
    HistoryTurn,
    Question,
    analyze,
    detect_hazard,
    diagnose,
    first_answer,
    gemini_client,
    grounded,
    redact_pii,
)


class ApiTests(unittest.TestCase):
    def setUp(self):
        gemini_client.cache_clear()
        self.addCleanup(gemini_client.cache_clear)
        self.client = TestClient(app)
        self.payload = {"device_model": "Test", "symptoms": "Không nhận pin"}

    @patch.dict(os.environ, {}, clear=True)
    def test_disabled_by_default(self):
        self.assertFalse(self.client.get("/health").json()["ragConfigured"])
        self.assertEqual(self.client.post("/internal/analyze", json=self.payload).status_code, 503)

    @patch.dict(os.environ, {"AI_INTERNAL_TOKEN": "test"}, clear=True)
    @patch("app.rag.retrieve_lexical")
    @patch("app.rag.genai.Client")
    def test_no_key_uses_only_approved_excerpts(self, gemini, lookup):
        lookup.return_value = [{"id": "doc", "text": "Thiếu RAM", "url": "https://example.org"}]
        def ask(text):
            return self.client.post("/internal/diagnose", headers={"X-Service-Token": "test"},
                                    json={"messages": [{"sender": "user", "content": text}]}).json()
        result = ask("Máy thiếu RAM")
        self.assertEqual(result["sources"][0]["id"], "doc")
        self.assertTrue(result["needMoreInformation"])
        self.assertEqual(ask("Wifi chập chờn")["sources"], [])
        self.assertTrue(ask("Pin phồng và bốc khói")["safetyWarning"])
        self.assertEqual(lookup.call_count, 2)
        gemini.assert_not_called()

    @patch.dict(os.environ, {"AI_INTERNAL_TOKEN": "test"})
    def test_requires_service_token(self):
        self.assertEqual(self.client.post("/internal/analyze", json=self.payload).status_code, 401)
        self.assertEqual(
            self.client.post(
                "/internal/diagnose",
                json={"messages": [{"sender": "user", "content": "Máy không lên nguồn"}]},
            ).status_code,
            401,
        )

    @patch.dict(os.environ, {"GEMINI_API_KEY": "test", "GEMINI_MODEL": "test", "GEMINI_EMBEDDING_MODEL": "test"})
    @patch("app.rag.genai.Client")
    @patch("app.rag.retrieve")
    def test_requires_verified_sources(self, retrieve, client):
        models = client.return_value.__enter__.return_value.models
        models.embed_content.return_value.embeddings = [MagicMock(values=[0.0, 1.0])]
        retrieve.return_value = []
        self.assertEqual(analyze(Question(**self.payload))["sources"], [])
        models.generate_content.assert_not_called()
        retrieve.return_value = [{"id": "real", "text": "sample", "url": "demo.invalid"}]
        models.generate_content.return_value.text = '{"summary":"test","source_ids":["fake"]}'
        with self.assertRaises(ValueError):
            analyze(Question(**self.payload))

    @patch.dict(os.environ, {"GEMINI_API_KEY": "test", "GEMINI_MODEL": "test", "GEMINI_EMBEDDING_MODEL": "test"})
    @patch("app.rag.genai.Client")
    def test_hazard_skips_parts_and_remote_calls(self, client):
        res = diagnose(DiagnoseRequest(messages=[HistoryTurn(sender="user", content="Pin phồng và có mùi khét")]))
        self.assertIn("CẢNH BÁO AN TOÀN", res["summary"])
        self.assertTrue(res["safetyWarning"])
        self.assertEqual(res["possibleFaults"], [])
        client.assert_not_called()

    @patch.dict(os.environ, {"AI_DATABASE_URL": "test", "GEMINI_API_KEY": "test", "GEMINI_MODEL": "test",
                             "GEMINI_EMBEDDING_MODEL": "test"})
    @patch("app.rag.approved_card", return_value={"id": "doc", "text": "Wi-Fi\\nKiểm tra WLAN", "url": "https://example.org"})
    @patch("app.rag._diagnose_remote")
    def test_wifi_context_survives_empty_quote_clarification_and_outage(self, remote, card):
        history = [HistoryTurn(sender="user", content="Laptop mất Wi-Fi"),
                   HistoryTurn(sender="assistant", content="Có thấy thiết bị không?"),
                   HistoryTurn(sender="user", content='Trả lời "Lỗi RAM?": '),
                   HistoryTurn(sender="user", content="Không thấy trong Device Manager")]
        remote.side_effect = [{"needMoreInformation": True}, TimeoutError()]
        for _ in range(2):
            result = diagnose(DiagnoseRequest(messages=history, device_model="ASUS TUF F15"))
            self.assertFalse(result["needMoreInformation"])
            self.assertEqual(result["possibleFaults"][0]["faultCode"], "WIFI_CONNECTIVITY")
            self.assertEqual(result["sources"][0]["id"], "doc")
            self.assertEqual(len(remote.call_args.args[1]), 3)
            self.assertEqual(card.call_args.args[0][0], "VI-SUPPORT-WIFI")

    @patch.dict(os.environ, {"AI_DATABASE_URL": "mock"}, clear=True)
    @patch("app.rag.approved_card", return_value={"id":"1","text":"Nguồn","url":"https://example.org"})
    def test_device_specific_triage(self, card):
        for kind, expected in [("pc", "PSU_POWER_FAILURE"), ("laptop", "CHARGING_ISSUE")]:
            res = diagnose(DiagnoseRequest(device_kind=kind, messages=[HistoryTurn(
                sender="user", content="Máy không lên nguồn")]))
            self.assertEqual(res["possibleFaults"][0]["faultCode"], expected)

    @patch.dict(os.environ, {"AI_INTERNAL_TOKEN":"test", "GEMINI_API_KEY":"test", "GEMINI_MODEL":"test"})
    @patch("app.rag.genai.Client")
    def test_pc_selection_rejects_unavailable_option(self, client):
        body = {"purpose":"gaming", "task":"4K", "budget":30000000, "options":["A","B"]}
        path = "/internal/pc-build"
        self.assertEqual(self.client.post(path, json=body).status_code, 401)
        for index, expected in [(1, "gemini"), (2, "catalog")]:
            client.return_value.models.generate_content.return_value.text = (
                '{"index":%d,"priorities":["gpu"]}' % index)
            response = self.client.post(path, json=body, headers={"X-Service-Token":"test"})
            self.assertEqual(response.json()["mode"], expected)

    def test_pii_redaction_and_hazard_detection(self):
        cleaned = redact_pii("Liên hệ test@example.com hoặc 0912345678 với mã eyJhbGciOiJIUzI1NiJ9.payload12345.sig1234567890")
        self.assertNotIn("test@example.com", cleaned)
        self.assertNotIn("0912345678", cleaned)
        self.assertNotIn("eyJhbGci", cleaned)
        self.assertIsNotNone(detect_hazard("Laptop bốc khói và pin phồng to"))
        self.assertIsNone(detect_hazard("Quạt kêu hơi to khi chơi game"))

    @patch.dict(os.environ, {"GEMINI_API_KEY": "test", "GEMINI_MODEL": "gemini-test", "GEMINI_EMBEDDING_MODEL": "emb-test"})
    @patch("app.rag.genai.Client")
    @patch("app.rag.retrieve")
    @patch("app.rag.retrieve_lexical")
    def test_diagnose_filters_hallucinated_sources(self, lex, retrieve, client):
        models = client.return_value.models
        models.embed_content.return_value.embeddings = [MagicMock(values=[0.1, 0.2])]
        retrieve.return_value = [{"id": "chunk-1", "text": "Battery failure guidance", "url": "https://superuser.com/q/1"}]
        lex.return_value = []
        models.generate_content.return_value.text = (
            '{"need_more_information":false,"questions":[],"device_model":"Dell XPS 13",'
            '"symptoms":["Pin phồng"],"possible_faults":['
            '{"fault_code":"BATTERY_FAILURE","priority":"HIGH","description":"Kiểm tra pin",'
            '"part_category_code":"LAPTOP_BATTERY","source_ids":["chunk-1"]},'
            '{"fault_code":"FAKE_FAULT","priority":"LOW","description":"Bịa đặt",'
            '"part_category_code":"INVALID_CAT","source_ids":["fake-chunk"]}'
            '],"summary":"Cần kiểm tra pin.","requires_physical_inspection":true}'
        )
        res = diagnose(DiagnoseRequest(
            messages=[HistoryTurn(sender="user", content="Dell XPS 13 bị chai pin")],
            device_model="Dell XPS 13",
        ))
        self.assertFalse(res["needMoreInformation"])
        self.assertIsNone(res["safetyWarning"])
        self.assertEqual(len(res["possibleFaults"]), 1)
        self.assertEqual(res["possibleFaults"][0]["faultCode"], "BATTERY_FAILURE")
        self.assertEqual(res["sources"], [{"id": "chunk-1", "url": "https://superuser.com/q/1"}])

    def test_model_text_loses_invented_prices_links_and_codes(self):
        evidence = "Máy dùng RAM HMA81GS6CJR8N, báo lỗi 0x0000007B. Tệp nguồn dung lượng 512GB."
        for bad in ("Thay pin hết 500.000 đ.", "Giá khoảng 1,2 triệu.", "Chi phí 300 - 500 nghìn.", "Chỉ $20 thôi.",
                    "Tốn 850000VND.", "Mua tại http://shop-la.com nhé.", "Xem sua-may.vn để biết.", "Chọn mã ABC-12345-XYZ."):
            with self.subTest(bad):
                self.assertEqual(grounded("Hãy kiểm tra pin. " + bad, evidence), "Hãy kiểm tra pin.")
        for good in ("RAM HMA81GS6CJR8N có thể lỗi.", "Mã 0x0000007B liên quan ổ đĩa.", "Dùng DDR5-4800 hoặc PCIe4.0x16.",
                     "Pin còn 100%, máy nóng 90 độ.", "Màn 1920x1080 hiển thị 16 triệu màu.", "Nhấn F2 trong 5 giây, chọn chế độ 4K.",
                     "Chạy lệnh powercfg /batteryreport.", "Thử 2 đến 3 lần rồi đo điện áp 12V."):
            with self.subTest(good):
                self.assertEqual(grounded(good, evidence), good)

    @patch.dict(os.environ, {"GEMINI_API_KEY": "test", "GEMINI_MODEL": "gemini-test", "GEMINI_EMBEDDING_MODEL": "emb-test"})
    @patch("app.rag.genai.Client")
    @patch("app.rag.retrieve", return_value=[])
    @patch("app.rag.retrieve_lexical")
    def test_unrelated_question_never_reaches_the_model(self, lexical, _ret, client):
        models = client.return_value.models
        models.embed_content.return_value.embeddings = [MagicMock(values=[0.1, 0.2])]
        res = diagnose(DiagnoseRequest(device_kind="laptop", messages=[HistoryTurn(sender="user", content="Viết bài thơ về máy tính")]))
        models.generate_content.assert_not_called()
        lexical.assert_not_called()
        self.assertEqual((res["sources"], res["possibleFaults"]), ([], []))
        self.assertIn("Chưa có tài liệu đã duyệt", res["summary"])

    @patch.dict(os.environ, {"GEMINI_API_KEY": "test", "GEMINI_MODEL": "gemini-test", "GEMINI_EMBEDDING_MODEL": "emb-test"})
    @patch("app.rag.genai.Client")
    @patch("app.rag.retrieve", return_value=[])
    @patch("app.rag.retrieve_lexical", return_value=[])
    def test_diagnose_asks_followup_when_no_evidence(self, _lex, _ret, client):
        models = client.return_value.models
        models.embed_content.return_value.embeddings = [MagicMock(values=[0.1, 0.2])]
        res = diagnose(DiagnoseRequest(messages=[HistoryTurn(sender="user", content="Máy bị chậm")]))
        self.assertTrue(res["needMoreInformation"])
        self.assertTrue(len(res["questions"]) >= 1)
        self.assertEqual(res["sources"], [])

    @patch.dict(os.environ, {"AI_INTERNAL_TOKEN": "test"})
    def test_compare_quotations_and_intent(self):
        res = self.client.post(
            "/internal/compare-quotations",
            headers={"X-Service-Token": "test"},
            json={
                "device_description": "Dell Inspiron 15",
                "symptoms": "Pin không sạc",
                "quotations": [
                    {
                        "quotation_id": "q1",
                        "provider_name": "Shop A",
                        "total_vnd": 800000,
                        "duration_minutes": 60,
                        "warranty_terms": "6 tháng",
                        "items": [{"kind": "labor", "unitPrice": 150000, "quantity": 1}],
                    },
                    {
                        "quotation_id": "q2",
                        "provider_name": "Shop B",
                        "total_vnd": 1200000,
                        "duration_minutes": 45,
                        "warranty_terms": "3 tháng",
                        "items": [{"kind": "labor", "unitPrice": 500000, "quantity": 1}],
                    },
                ],
                "reference_prices": [{"laborMin": 120000, "laborMax": 200000}],
            },
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["bestValueQuotationId"], "q1")
        self.assertEqual(body["fastestQuotationId"], "q2")
        self.assertTrue(any("cao hơn khung tham chiếu" in h for h in body["evaluations"][1]["highlights"]))

        intent_res = self.client.post(
            "/internal/intent",
            headers={"X-Service-Token": "test"},
            json={"text": "Đặt hàng và thanh toán VNPay luôn giúp tôi"},
        )
        self.assertEqual(intent_res.status_code, 200)
        self.assertEqual(intent_res.json()["intent"], "order_or_payment")

        build_intent = self.client.post(
            "/internal/intent",
            headers={"X-Service-Token": "test"},
            json={"text": "Gợi ý build PC gaming tầm 6 triệu"},
        )
        self.assertEqual(build_intent.status_code, 200)
        self.assertEqual(build_intent.json()["intent"], "pc_build_suggest")

    @patch.dict(os.environ, {"AI_DATABASE_URL": "mock"}, clear=True)
    @patch("app.rag.approved_card", side_effect=lambda t: {
        "id": t[0], "text": t[1] + "\nKiểm tra", "url": "https://example.org"})
    def test_distinct_symptoms_keep_independent_evidence(self, card):
        def ask(text):
            return diagnose(DiagnoseRequest(device_kind="laptop", messages=[HistoryTurn(sender="user", content=text)]))

        answer = ask("Có 2 sự cố, bàn phím bị liệt và loa tích hợp bị rè.")
        self.assertEqual([f["faultCode"] for f in answer["possibleFaults"]], ["KEYBOARD_FAILURE", "AUDIO_ISSUE"])
        self.assertEqual([f["sourceIds"][0] for f in answer["possibleFaults"]], [s["id"] for s in answer["sources"]])
        self.assertEqual(len(ask("Hai vấn đề, wifi đã ổn và loa trong bị rè.")["possibleFaults"]), 1)
        card.reset_mock()
        self.assertTrue(ask("Máy có hai lỗi, pin phồng và mất Wi-Fi")["safetyWarning"])
        card.assert_not_called()

    def test_different_ways_to_describe_the_same_problem(self):
        variants = {
            "VI-SUPPORT-POWER": ["k lên nguồn", "ko len nguon", "nhấn nút nguồn không phản ứng", "no power"],
            "VI-SUPPORT-BSOD": ["màn hình xanh", "STOP CODE WHEA_UNCORRECTABLE_ERROR", "blue screen", "bsod"],
            "VI-SUPPORT-WIFI": ["mất wi-fi", "ko thay WI‑FI", "wifi chập chờn", "mất mạng không dây",
                                "không hiện danh sách mạng", "không quét được mạng khả dụng"],
            "VI-SUPPORT-AUDIO": ["loa tích hợp bị rè", "loa trong không phát tiếng", "loa ngoài im lặng"],
            "VI-KAGGLE-ISS-000022": ["Máy 16GB RAM và SSD 1TB, quạt kêu to", "CPU rat nong", "overheating"],
            "VI-KAGGLE-ISS-000070": ["thiếu bộ nhớ", "hết RAM", "ram bi day", "out of memory"],
            "VI-SUPPORT-STORAGE": ["SMART cảnh báo", "không nhận SSD", "HDD bad sector", "NVMe bị lỗi"],
            "VI-SUPPORT-SLOW": ["máy bị chậm", "đầy ổ C", "slow computer"],
        }
        for device in ("laptop", "pc"):
            for code, phrases in variants.items():
                expected = code
                if device == "laptop" and code.endswith("POWER"):
                    expected += "-LAPTOP"
                if device == "pc" and code.endswith("WIFI"):
                    expected += "-PC"
                for phrase in phrases:
                    for form in (phrase, unicodedata.normalize("NFD", "  " + phrase.upper() + "  ")):
                        with self.subTest(device=device, phrase=form):
                            actual = topic_for([dict(sender="user", content=form)], device)
                            self.assertEqual(actual and actual[0], expected)

    def test_change_of_topic_and_incidental_specs(self):
        def route(*messages, kind="pc"):
            return topic_for([dict(sender="user", content=t) for t in messages], kind)
        for text in ("mua RAM bao nhiêu", "máy 16GB RAM, SSD 512GB", "quạt vẫn tốt", "sạc không vào pin"):
            self.assertIsNone(route(text))
        self.assertEqual(route("Wi-Fi đã ổn, giờ màn hình đen")[1], "DISPLAY_FAILURE")
        self.assertEqual(route('Trả lời "Màn hình xanh?": Không, máy rất nóng')[1], "THERMAL_OVERHEATING")
        self.assertEqual(route("Mã lỗi phần cứng/BSOD: 0x123\nmất wifi")[1], "WIFI_CONNECTIVITY")
        self.assertIsNone(route("SSD không có lỗi"))
        self.assertIsNone(route("Laptop ko len nguon", kind="laptop")[2])
        self.assertEqual(route("Mất wifi", "Giờ máy k lên hình")[1], "DISPLAY_FAILURE")
        self.assertIsNone(route("Mất wifi", "đã ổn"))
        self.assertEqual(route("Máy sạc chậm", kind="laptop")[2], "CHARGER")
        self.assertEqual(route("cảnh báo ổ cứng")[2], None)
        self.assertEqual(route("HDD bị lỗi")[2], "HDD")
        self.assertEqual(route("không nhận SSD")[2], "SSD")

    @patch.dict(os.environ, {"GEMINI_API_KEY": "test", "GEMINI_MODEL": "test", "GEMINI_EMBEDDING_MODEL": "test"}, clear=True)
    @patch("app.rag.genai.Client")
    @patch("app.rag.retrieve_lexical")
    def test_safety_before_lookup_and_generation(self, lookup, sdk):
        hazards = ["pin bi phong", "PIN PHỒNG", "pin phù", "pin có dấu hiệu phồng", "điện giật", "máy toé lửa", "rò điện", "khói bốc",
                   "không có khói nhưng có mùi khét", "battery is swollen", "sparks", "máy bốc khói"]
        for phrase in hazards:
            for field in ("content", "device_description", "device_model"):
                with self.subTest(phrase=phrase, field=field):
                    req = {"messages": [{"sender": "user", "content": phrase if field == "content" else "máy nóng"}]}
                    if field != "content":
                        req[field] = phrase
                    result = diagnose(DiagnoseRequest(**req))
                    self.assertTrue(result["safetyWarning"])
                    self.assertEqual(result["possibleFaults"], [])
                    self.assertEqual(result["sources"], [])
        for phrase in ("không có khói", "chưa thấy mùi khét", "no smoke", "máy nóng", "pin dùng văn phòng", "pin phụ", "pin không bị phồng", "battery is not swollen"):
            self.assertIsNone(detect_hazard(phrase), phrase)
        sdk.assert_not_called()
        lookup.assert_not_called()

    def test_intent_word_boundaries_and_phone_formats(self):
        for text, expected in [
            ("STOP CODE 0x123", "diagnose"), ("coding bị giật", "diagnose"), ("COD", "order_or_payment"),
            ("dat lich sua laptop", "repair_or_booking"), ("cấu hình PC", "pc_build_suggest"),
            ("so sanh SSD", "compare_or_suggest"), ("thanh toan vnpay", "order_or_payment"),
        ]:
            self.assertEqual(detect_user_intent(text), expected)
        for text in ("+84 901-234-567", "0901 234 567", "0901.234.567", "(0901) 234 567"):
            self.assertNotIn("234", redact_pii(text))
        for text in ("RTX 5090 32 GB", "1.000.000 đ", "SSD 500GB", "RAM 16GB DDR5-6000"):
            self.assertEqual(redact_pii(text), text)

    @patch.dict(os.environ, {"AI_INTERNAL_TOKEN": "test"}, clear=True)
    def test_internal_routes_and_input_limits(self):
        quote = dict(quotation_id="q", provider_name="A", total_vnd=1000, duration_minutes=5,
                     warranty_terms="6 tháng", items=[dict(kind="labor", unitPrice=1000)])
        compare = dict(device_description="PC", symptoms="nóng", quotations=[quote], reference_prices=[{"laborMax": 200}])
        valid = {
            "intent": dict(text="máy nóng"), "diagnose": dict(messages=[dict(sender="user", content="x")]),
            "analyze": self.payload, "embed": dict(texts=["abc"]), "compare-quotations": compare,
            "pc-build": dict(purpose="coding", budget=500000, options=["A"]),
        }
        def post(path, data, token="test"):
            return self.client.post("/internal/" + path, headers={"X-Service-Token": token}, json=data)
        for path, data in valid.items():
            for token in ("", "invalid"):
                self.assertEqual(post(path, data, token).status_code, 401)
        self.assertEqual(post("embed", valid["embed"]).status_code, 503)
        result = post("compare-quotations", compare)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["referenceLaborRange"], {"min": None, "max": 200})
        for change in (dict(total_vnd=-1), dict(duration_minutes=-1), dict(items=[dict(kind="labor", unitPrice="x")]),
                       dict(items=[dict(kind="labor", unitPrice=1, quantity=0)])):
            self.assertEqual(post("compare-quotations", dict(compare, quotations=[dict(quote, **change)])).status_code, 422)
        for path, change in (
            ("intent", {"text": " "}), ("intent", {"text": 123}), ("embed", {"texts": [" "]}),
            ("embed", {"texts": ["x"] * 33}), ("pc-build", {"budget": 499999}), ("pc-build", {"options": [" "]}),
            ("pc-build", {"options": ["x"] * 4}), ("diagnose", {"messages": []}), ("diagnose", {"top_k": 11}),
            ("diagnose", {"messages": [dict(sender="assistant", content="test")]}),
            ("diagnose", {"messages": [dict(sender="user", content=" ")]}),
            ("diagnose", {"messages": [dict(sender="user", content="x" * 4001)]}),
            ("diagnose", {"messages": [dict(sender="user", content="x")] * 31}),
        ):
            with self.subTest(path=path, key=list(change)):
                self.assertEqual(post(path, dict(valid[path], **change)).status_code, 422)

    @patch.dict(os.environ, {"AI_DATABASE_URL": "mock"}, clear=True)
    @patch("app.rag.approved_card", side_effect=ValueError("invalid database"))
    def test_no_database_never_invents_evidence(self, _card):
        result = diagnose(DiagnoseRequest(device_kind="pc", messages=[dict(sender="user", content="mất wifi")]))
        self.assertTrue(result["needMoreInformation"])
        self.assertFalse(result["sources"] or result["possibleFaults"])
        self.assertIn("truy cập", result["summary"])

    @patch.dict(os.environ, {"GEMINI_API_KEY": "test", "GEMINI_MODEL": "main", "GEMINI_EMBEDDING_MODEL": "emb"}, clear=True)
    @patch("app.rag.retrieve", return_value=[dict(id="real", text="doc", url="https://example.invalid")])
    @patch("app.rag.genai.Client")
    def test_uncertain_output_wrong_device_and_fabricated_faults(self, sdk, _retrieve):
        models = sdk.return_value.models
        fault = dict(fault_code="MEMORY_FAILURE", part_category_code="RAM", description="Kiểm tra", source_ids=["real"])
        def ask(kind="pc", more=False, **changes):
            models.generate_content.return_value.text = json.dumps(dict(
                possible_faults=[dict(fault, **changes)], summary="Kết luận không được tin cậy",
                need_more_information=more, questions=["Khi nào?"]))
            return diagnose(DiagnoseRequest(device_kind=kind, messages=[dict(sender="user", content="máy treo")],
                known_faults=[dict(code="MEMORY_FAILURE", name="Bộ nhớ", part_categories=["RAM"])]))
        for changes in (dict(source_ids=["fake"]), dict(source_ids=[]), dict(fault_code="FAKE"), dict(more=True),
                        dict(part_category_code="CHARGER"), dict(kind="laptop", part_category_code="PSU")):
            result = ask(**changes)
            self.assertTrue(result["needMoreInformation"], changes)
            self.assertNotIn("Kết luận", result["summary"])
            self.assertFalse(result["possibleFaults"] or result["sources"])
        for cat in ("HDD", "INVENTED"):
            self.assertIsNone(ask(part_category_code=cat)["possibleFaults"][0]["partCategoryCode"])

    @patch.dict(os.environ, {"GEMINI_API_KEY": "test", "GEMINI_MODEL": "main", "GEMINI_EMBEDDING_MODEL": "emb"}, clear=True)
    @patch("app.rag.retrieve_lexical", return_value=[dict(id="real", text="Kiểm tra", url="https://example.invalid")])
    @patch("app.rag.genai.Client")
    def test_provider_errors_recover_without_sending_phone_or_email(self, sdk, _lex):
        models = sdk.return_value.models
        models.embed_content.side_effect = TimeoutError()
        req = DiagnoseRequest(device_model="test@example.invalid", messages=[dict(sender="user", content="Máy treo 0901 234 567")])
        for code in (404, 429, 503):
            error = RuntimeError("unavailable")
            error.code = code
            models.generate_content.side_effect = [error, MagicMock(text=json.dumps(dict(summary="Kiểm tra",
                possible_faults=[dict(description="Kiểm tra", source_ids=["real"])])))]
            result = diagnose(req)
            self.assertEqual(result["modelVersion"], BACKUP_MODEL)
            self.assertFalse(result["needMoreInformation"])
            for args in (models.embed_content.call_args, models.generate_content.call_args):
                self.assertNotIn("0901", args.kwargs["contents"])
                self.assertNotIn("@example", args.kwargs["contents"])
        models.generate_content.side_effect = [RuntimeError("429")] * 3
        self.assertTrue(diagnose(req)["needMoreInformation"])
        models.generate_content.side_effect = [MagicMock(text="not json")]
        self.assertFalse(diagnose(req)["possibleFaults"])

    @patch("app.rag.BACKUP_AFTER", 0.05)
    def test_a_slow_model_is_raced_by_the_backup(self):
        release, called = threading.Event(), []
        self.addCleanup(release.set)

        def reply(main, backup, limit=5):
            def generate(model, **_):
                called.append(model)
                action = main if model == "main" else backup
                return action() if callable(action) else action
            called.clear()
            client = MagicMock()
            client.models.generate_content.side_effect = generate
            return first_answer(client, "main", time.perf_counter() + limit)

        def fail(error):
            def run():
                raise error
            return run

        self.assertEqual(reply("fast", "unused"), ("fast", "main"))
        self.assertEqual(called, ["main"])
        self.assertEqual(reply(release.wait, "backup"), ("backup", BACKUP_MODEL))
        # The backup failing must not discard the main answer that is still on its way.
        self.assertEqual(reply(lambda: time.sleep(0.2) or "late", fail(TimeoutError())), ("late", "main"))
        # A rejected request is not repeated on another model.
        with self.assertRaises(ValueError):
            reply(fail(ValueError("bad request")), "backup")
        self.assertEqual(called, ["main"])
        # Neither answers: stop at the limit.
        begin = time.perf_counter()
        with self.assertRaises(TimeoutError):
            reply(release.wait, release.wait, limit=0.2)
        self.assertLess(time.perf_counter() - begin, 1)

    @patch.dict(os.environ, {"AI_DATABASE_URL": "mock", "GEMINI_API_KEY": "test", "GEMINI_MODEL": "main",
                             "GEMINI_EMBEDDING_MODEL": "emb"}, clear=True)
    @patch("app.rag.approved_card", return_value=dict(id="doc", text="Quá nhiệt\nVệ sinh khe gió", url="https://example.invalid"))
    @patch("app.rag.retrieve_lexical", return_value=[])
    @patch.multiple("app.rag", EMBED_LIMIT=0.1, LIMIT_WITH_CARD=0.3, BACKUP_AFTER=0.05)
    @patch("app.rag.genai.Client")
    def test_a_dead_connection_soon_gives_the_reviewed_document(self, sdk, _lexical, _card):
        release = threading.Event()
        self.addCleanup(release.set)
        for call in (sdk.return_value.models.embed_content, sdk.return_value.models.generate_content):
            call.side_effect = lambda **_: release.wait()
        begin = time.perf_counter()
        answer = diagnose(DiagnoseRequest(device_kind="laptop", messages=[dict(sender="user", content="Máy rất nóng, quạt kêu to")]))
        self.assertLess(time.perf_counter() - begin, 1)
        self.assertEqual((answer["modelVersion"], answer["sources"][0]["id"]), ("local-reviewed", "doc"))

    @patch("app.rag.genai.Client")
    def test_questions_share_one_client(self, sdk):
        self.assertIs(gemini_client("key", 1), gemini_client("key", 1))
        sdk.assert_called_once()

    @patch.dict(os.environ, {"GEMINI_API_KEY": "test", "GEMINI_MODEL": "main"}, clear=True)
    @patch("app.rag.genai.Client")
    def test_ranker_invalid_outputs_use_catalog(self, sdk):
        model = sdk.return_value.models
        req = BuildRequest(purpose="office", budget=5000000, options=["PC A"], task="Gọi 0901 234 567")
        for raw in ("", "{}", "null", '{"index":false,"priorities":["gpu"]}',
                    '{"index":0,"priorities":[]}', '{"index":0,"priorities":["fake"]}'):
            model.generate_content.return_value.text = raw
            self.assertEqual(rank_builds(req), {"mode": "catalog"})
            self.assertNotIn("0901", model.generate_content.call_args.kwargs["contents"])
        model.generate_content.side_effect = TimeoutError()
        self.assertEqual(rank_builds(req), {"mode": "catalog"})

    @patch.dict(os.environ, {"AI_DATABASE_URL": "mock", "GEMINI_API_KEY": "test", "GEMINI_MODEL": "main",
                             "GEMINI_EMBEDDING_MODEL": "emb"}, clear=True)
    @patch("app.rag.approved_card", return_value=dict(id="doc", text="Nguồn", url="https://example.invalid"))
    @patch("app.rag._diagnose_remote")
    def test_power_loss_alone_is_not_a_reason_to_buy_parts(self, remote, _card):
        for kind, code, category in (("pc", "PSU_POWER_FAILURE", "PSU"), ("laptop", "BATTERY_FAILURE", "LAPTOP_BATTERY"),
                                     ("laptop", "CHARGING_ISSUE", "CHARGER")):
            remote.return_value = {"needMoreInformation": False, "possibleFaults": [
                {"faultCode": code, "partCategoryCode": category}]}
            answer = diagnose(DiagnoseRequest(device_kind=kind, messages=[dict(sender="user", content="ko len nguon")]))
            self.assertEqual(answer["possibleFaults"][0]["faultCode"], "CHARGING_ISSUE" if kind == "laptop" else "PSU_POWER_FAILURE")
            self.assertIsNone(answer["possibleFaults"][0]["partCategoryCode"])

    @patch.dict(os.environ, {"AI_INTERNAL_TOKEN": "test", "GEMINI_API_KEY": "test", "GEMINI_EMBEDDING_MODEL": "emb"}, clear=True)
    @patch("app.rag.genai.Client")
    def test_embedding_batch_cardinality_dimensions_and_finiteness(self, sdk):
        models = sdk.return_value.__enter__.return_value.models
        for vectors, expected in (([], 503), ([[1.0]], 503), ([[1.0], []], 503),
                                  ([[1.0], [1.0, 2.0]], 503), ([[1.0], [float("nan")]], 503),
                                  ([[0.2, 0.1], [0.5, 0.6]], 200)):
            models.embed_content.return_value.embeddings = [MagicMock(values=v) for v in vectors]
            result = self.client.post("/internal/embed", headers={"X-Service-Token": "test"}, json={"texts": ["A", "B"]})
            self.assertEqual(result.status_code, expected)
            if expected == 200:
                self.assertEqual(result.json()["dimensions"], 2)
                self.assertEqual(result.json()["embeddings"], vectors)


