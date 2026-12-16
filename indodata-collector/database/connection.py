from contextlib import contextmanager
from typing import Iterator
from config.settings import get_database_url

try:
    import psycopg
    from psycopg.rows import dict_row
    HAS_PSYCOPG3 = True
except ImportError:
    HAS_PSYCOPG3 = False
    import psycopg2
    import psycopg2.extras


class DatabaseConnectionError(RuntimeError):
    pass


def get_connection():
    db_url = get_database_url()
    if not db_url:
        raise DatabaseConnectionError(
            "DATABASE_URL belum dikonfigurasi. Atur environment variable DATABASE_URL atau .streamlit/secrets.toml."
        )
    if HAS_PSYCOPG3:
        return psycopg.connect(db_url, row_factory=dict_row, connect_timeout=10)
    return psycopg2.connect(db_url, connect_timeout=10)


@contextmanager
def db_transaction() -> Iterator:
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def check_connection() -> tuple[bool, str]:
    try:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1 AS ok;")
                cur.fetchone()
        return True, "Terhubung ke Neon PostgreSQL."
    except Exception as exc:
        return False, f"Gagal terhubung ke database: {exc}"
