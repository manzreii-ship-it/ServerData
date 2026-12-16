from contextlib import contextmanager
import threading
from typing import Iterator
from config.settings import get_database_url, DEFAULT_SETTINGS

try:
    import psycopg
    from psycopg.rows import dict_row
    HAS_PSYCOPG3 = True
except ImportError:
    HAS_PSYCOPG3 = False
    psycopg = None  # type: ignore[assignment]
    dict_row = None  # type: ignore[assignment]

try:
    from psycopg_pool import ConnectionPool
    HAS_PSYCOPG3_POOL = True
except ImportError:
    HAS_PSYCOPG3_POOL = False
    ConnectionPool = None  # type: ignore[assignment]

if not HAS_PSYCOPG3:
    try:
        import psycopg2
        import psycopg2.extras
        from psycopg2 import pool as psycopg2_pool
    except ImportError:
        psycopg2 = None  # type: ignore[assignment]
        psycopg2_pool = None  # type: ignore[assignment]
else:
    psycopg2 = None  # type: ignore[assignment]
    psycopg2_pool = None  # type: ignore[assignment]


class DatabaseConnectionError(RuntimeError):
    pass


_POOL_LOCK = threading.Lock()
_POOL_INSTANCE = None
_POOL_URL = ""


def _get_or_create_pool(db_url: str):
    global _POOL_INSTANCE, _POOL_URL
    max_size = max(2, min(int(DEFAULT_SETTINGS.get("db_pool_max", 5)), 5))

    with _POOL_LOCK:
        if _POOL_INSTANCE is not None and _POOL_URL == db_url:
            return _POOL_INSTANCE

        if _POOL_INSTANCE is not None:
            try:
                if hasattr(_POOL_INSTANCE, "closeall"):
                    _POOL_INSTANCE.closeall()
                elif hasattr(_POOL_INSTANCE, "close"):
                    _POOL_INSTANCE.close()
            except Exception:
                pass
            _POOL_INSTANCE = None

        if HAS_PSYCOPG3 and HAS_PSYCOPG3_POOL and ConnectionPool is not None:
            _POOL_INSTANCE = ConnectionPool(
                conninfo=db_url,
                min_size=1,
                max_size=max_size,
                timeout=10,
                kwargs={"row_factory": dict_row, "connect_timeout": 10},
            )
            _POOL_URL = db_url
            return _POOL_INSTANCE

        if not HAS_PSYCOPG3 and psycopg2_pool is not None:
            _POOL_INSTANCE = psycopg2_pool.ThreadedConnectionPool(
                minconn=1,
                maxconn=max_size,
                dsn=db_url,
                connect_timeout=10,
            )
            _POOL_URL = db_url
            return _POOL_INSTANCE

    return None


def get_connection():
    db_url = get_database_url()
    if not db_url:
        raise DatabaseConnectionError(
            "DATABASE_URL belum dikonfigurasi. Atur environment variable DATABASE_URL atau .streamlit/secrets.toml."
        )
    if HAS_PSYCOPG3 and psycopg is not None:
        return psycopg.connect(db_url, row_factory=dict_row, connect_timeout=10)
    if psycopg2 is not None:
        return psycopg2.connect(db_url, connect_timeout=10)
    raise DatabaseConnectionError("Driver PostgreSQL (psycopg / psycopg2) tidak terpasang.")


@contextmanager
def db_transaction() -> Iterator:
    db_url = get_database_url()
    if not db_url:
        raise DatabaseConnectionError(
            "DATABASE_URL belum dikonfigurasi. Atur environment variable DATABASE_URL atau .streamlit/secrets.toml."
        )

    pool_obj = _get_or_create_pool(db_url)
    if pool_obj is not None:
        if HAS_PSYCOPG3 and HAS_PSYCOPG3_POOL:
            with pool_obj.connection() as conn:
                try:
                    yield conn
                    conn.commit()
                except Exception:
                    conn.rollback()
                    raise
            return

        conn = pool_obj.getconn()
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            pool_obj.putconn(conn)
        return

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
        return True, "Terhubung ke Neon PostgreSQL (Connection Pool aktif)."
    except Exception as exc:
        return False, f"Gagal terhubung ke database: {exc}"
