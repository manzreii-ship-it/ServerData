import time
from typing import Any
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser
from collectors.article_collector import fetch_articles
from collectors.journal_collector import fetch_journals
from collectors.news_collector import fetch_news
from config.settings import DEFAULT_SETTINGS


def interleave_sources_by_category(sources: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    Round-robin interleave sources across ARTICLE, JOURNAL, and NEWS
    so no category is starved behind another.
    """
    buckets: dict[str, list[dict[str, Any]]] = {"ARTICLE": [], "JOURNAL": [], "NEWS": []}
    for s in sources:
        cat = str(s.get("category", "")).upper()
        if cat in buckets:
            buckets[cat].append(s)

    ordered: list[dict[str, Any]] = []
    max_len = max((len(b) for b in buckets.values()), default=0)
    for i in range(max_len):
        for cat in ("ARTICLE", "JOURNAL", "NEWS"):
            if i < len(buckets[cat]):
                ordered.append(buckets[cat][i])
    return ordered


class SourceManager:
    """Handles source rotation, robots.txt compliance, and rate limiting."""

    def __init__(self, rate_limit_seconds: float = 1.0, respect_robots_txt: bool = True, timeout: int = 15):
        self.rate_limit_seconds = rate_limit_seconds
        self.respect_robots_txt = respect_robots_txt
        self.timeout = timeout
        self._robots_cache: dict[str, RobotFileParser | None] = {}
        self._last_hit_by_host: dict[str, float] = {}

    def is_allowed_by_robots(self, url: str) -> bool:
        if not self.respect_robots_txt:
            return True
        parsed = urlparse(url)
        host = f"{parsed.scheme}://{parsed.netloc}"
        if host not in self._robots_cache:
            rp = RobotFileParser()
            rp.set_url(f"{host}/robots.txt")
            try:
                rp.read()
                self._robots_cache[host] = rp
            except Exception:
                self._robots_cache[host] = None
        cached = self._robots_cache[host]
        if cached is None:
            return True
        return cached.can_fetch(DEFAULT_SETTINGS["user_agent"], url)

    def _respect_rate_limit(self, url: str) -> None:
        host = urlparse(url).netloc
        now = time.monotonic()
        last = self._last_hit_by_host.get(host, 0.0)
        delta = now - last
        if delta < self.rate_limit_seconds:
            time.sleep(self.rate_limit_seconds - delta)
        self._last_hit_by_host[host] = time.monotonic()

    def fetch_from_source(
        self,
        source: dict[str, Any],
        keywords: list[str],
        cursor: str = "",
        limit: int = 50,
    ) -> tuple[list[dict[str, Any]], str, bool]:
        url = source["url"]
        if not self.is_allowed_by_robots(url):
            raise PermissionError(f"Dibatasi oleh robots.txt pada {url}")

        self._respect_rate_limit(url)
        cat = source["category"]
        if cat == "ARTICLE":
            return fetch_articles(source, keywords, cursor=cursor, limit=limit, timeout=self.timeout)
        if cat == "JOURNAL":
            return fetch_journals(source, keywords, cursor=cursor, limit=limit, timeout=self.timeout)
        if cat == "NEWS":
            return fetch_news(source, keywords, cursor=cursor, limit=limit, timeout=self.timeout)
        return [], "done", True
