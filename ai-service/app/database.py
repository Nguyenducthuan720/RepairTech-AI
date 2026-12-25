import os
from urllib.parse import urlsplit


def reader_url() -> str:
    container = os.getenv("REPAIRTECH_CONTAINER") == "1"
    target = ("db", 5432) if container else ("127.0.0.1", 5433)
    raw = os.getenv("AI_DATABASE_URL", "")
    url = urlsplit(raw)
    if (url.scheme != "postgresql" or (url.hostname, url.port) != target
            or url.username != "repairtech_ai_reader" or not url.password
            or url.path != "/repairtech_ai" or url.query or url.fragment):
        raise ValueError("Unexpected RepairTech AI database connection")
    return raw
