"""Privileged local dataset jobs are confined to the thesis cluster."""
import os
from pathlib import Path

from dotenv import load_dotenv
import psycopg
from psycopg.conninfo import make_conninfo

ROOT = Path(__file__).resolve().parents[2]


def owner_dsn() -> str:
    target = {"POSTGRES_USER": "repairtech_owner", "POSTGRES_PORT": "5433",
              "POSTGRES_DB": "repairtech_ai", "POSTGRES_HOST": "127.0.0.1"}
    if any(os.getenv(k, v) != v for k, v in target.items()):
        raise ValueError("Expected RepairTech owner at 127.0.0.1:5433/repairtech_ai")
    if any(os.getenv(k) for k in ("PGSERVICE", "PGHOSTADDR", "PGOPTIONS", "PGSERVICEFILE")):
        raise ValueError("Unset libpq connection overrides for dataset jobs")
    password = os.getenv("POSTGRES_PASSWORD")
    if not password:
        raise ValueError("Missing RepairTech POSTGRES_PASSWORD")
    return make_conninfo(host="127.0.0.1", hostaddr="127.0.0.1", port=5433, user="repairtech_owner",
                         password=password, dbname="repairtech_ai", connect_timeout=4,
                         options="-c search_path=public,pg_catalog -c lock_timeout=5000")


def project_connection():
    load_dotenv(ROOT / ".env", interpolate=False)
    conn = psycopg.connect(owner_dsn())
    try:
        identity = conn.execute("""SELECT current_setting('cluster_name'), current_database(),
            current_user, inet_server_port(), host(inet_server_addr()), current_setting('data_directory')""").fetchone()
        if (identity[:5] != ("repairtech_thesis", "repairtech_ai", "repairtech_owner", 5433, "127.0.0.1")
                or Path(identity[5]).resolve() != (ROOT / ".repairtech" / "pgdata").resolve()):
            raise ValueError("Unexpected cluster or data directory. No import performed.")
        return conn
    except Exception:
        conn.close()
        raise
