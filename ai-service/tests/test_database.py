import os
import unittest
from unittest.mock import patch

from app.database import reader_url


class DatabaseIsolationTests(unittest.TestCase):
    def test_only_approved_database(self):
        for host in ("127.0.0.1:5432", "localhost", "db:5432", "127.0.0.1:5433"):
            url = f"postgresql://repairtech_ai_reader:test@{host}/repairtech_ai"
            with self.subTest(host=host), patch.dict(os.environ, {"AI_DATABASE_URL": url}, clear=True):
                if host == "127.0.0.1:5433":
                    self.assertEqual(reader_url(), url)
                else:
                    with self.assertRaises(ValueError):
                        reader_url()

    def test_container(self):
        url = "postgresql://repairtech_ai_reader:test@db:5432/repairtech_ai"
        with patch.dict(os.environ, {"REPAIRTECH_CONTAINER": "1", "AI_DATABASE_URL": url}):
            self.assertEqual(reader_url(), url)
