import os
from dataclasses import dataclass
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

TARGET_PRESETS = [
    1000,
    5000,
    10000,
    25000,
    50000,
    75000,
    100000,
    250000,
    500000,
    1000000,
]

VALID_CATEGORIES = ("ARTICLE", "JOURNAL", "NEWS")

DEFAULT_SETTINGS = {
    "default_target": 1000,
    "batch_size": 100,
    "rate_limit_seconds": 1.2,
    "request_timeout": 15,
    "similarity_threshold": 0.64,
    "respect_robots_txt": True,
    "max_execution_seconds": 480,
    "user_agent": "IndoDataCollector/1.0 (+https://github.com/indodata-collector; research-crawler)",
}


@dataclass(frozen=True)
class AppConfig:
    database_url: str
    user_agent: str
    request_timeout: int
    default_batch_size: int
    max_execution_seconds: int


def get_database_url() -> str:
    """Resolve DATABASE_URL strictly from environment or Streamlit secrets without modifying it."""
    env_url = os.environ.get("DATABASE_URL", "").strip()
    if env_url:
        return env_url
    try:
        import streamlit as st
        secret_url = st.secrets.get("DATABASE_URL", "")
        if isinstance(secret_url, str) and secret_url.strip():
            return secret_url.strip()
    except Exception:
        pass
    return ""


def load_config() -> AppConfig:
    return AppConfig(
        database_url=get_database_url(),
        user_agent=DEFAULT_SETTINGS["user_agent"],
        request_timeout=int(os.environ.get("SCRAPER_TIMEOUT", DEFAULT_SETTINGS["request_timeout"])),
        default_batch_size=int(os.environ.get("DEFAULT_BATCH_SIZE", DEFAULT_SETTINGS["batch_size"])),
        max_execution_seconds=int(os.environ.get("MAX_EXECUTION_SECONDS", DEFAULT_SETTINGS["max_execution_seconds"])),
    )
