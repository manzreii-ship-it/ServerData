from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
import threading
import time
from typing import Any
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser
from collectors.article_collector import fetch_articles
from collectors.journal_collector import fetch_journals
from collectors.news_collector import fetch_news
from collectors.rss_collector import consume_last_filtered_count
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


def compute_adaptive_source_limit(batch_budget: int, source: dict[str, Any], active_wave_size: int) -> int:
    """
    Adapts per-source request count based on source capability without hammering
    a single website for a 1.000-record batch.
    """
    src_type = str(source.get("source_type", "RSS")).upper()
    per_share = max(20, batch_budget // max(1, active_wave_size))
    if src_type == "SITEMAP":
        return min(per_share, 15)
    return min(per_share, 100)


@dataclass
class SourceTelemetry:
    name: str
    category: str
    source_type: str
    total_found: int = 0
    total_saved: int = 0
    total_duplicates: int = 0
    total_errors: int = 0
    total_elapsed_ms: float = 0.0
    calls: int = 0
    last_wave_picked: int = -1
    has_next_page: bool = True

    @property
    def avg_response_ms(self) -> float:
        return self.total_elapsed_ms / self.calls if self.calls > 0 else 500.0

    def priority_score(self, current_wave: int) -> float:
        if not self.has_next_page:
            return -1e9
        if self.calls == 0:
            # Cold-start exploration bonus so every active source across categories is probed early
            return 120.0
        new_yield = (self.total_saved + 1.0) / (self.total_found + 2.0)
        dup_penalty = (self.total_duplicates / (self.total_found + 1.0)) * 20.0
        speed_bonus = max(0.0, 25.0 - (self.avg_response_ms / 400.0))
        error_penalty = self.total_errors * 35.0
        starvation_bonus = max(0, current_wave - self.last_wave_picked) * 18.0
        return (new_yield * 55.0) + speed_bonus + starvation_bonus - dup_penalty - error_penalty


class SmartSourceScheduler:
    """
    Ranks sources dynamically by productivity (new saved items), response speed,
    duplicate rate, connection health, and next-page availability while guaranteeing
    category rotation across ARTICLE, JOURNAL, and NEWS.
    """

    def __init__(self, sources: list[dict[str, Any]]):
        ordered = interleave_sources_by_category(sources)
        self._sources_by_name: dict[str, dict[str, Any]] = {s["name"]: s for s in ordered}
        self.telemetry: dict[str, SourceTelemetry] = {
            s["name"]: SourceTelemetry(
                name=s["name"],
                category=s["category"],
                source_type=s.get("source_type", "RSS"),
            )
            for s in ordered
        }
        self._wave = 0

    def pick_next_wave(self, max_concurrent: int, exhausted_names: set[str]) -> list[dict[str, Any]]:
        candidates = [
            s for name, s in self._sources_by_name.items()
            if name not in exhausted_names and self.telemetry[name].has_next_page
        ]
        if not candidates:
            return []

        wave_idx = self._wave
        self._wave += 1

        ranked = sorted(
            candidates,
            key=lambda s: self.telemetry[s["name"]].priority_score(self._wave),
            reverse=True,
        )

        selected: list[dict[str, Any]] = []
        used_names: set[str] = set()
        cats = ("ARTICLE", "JOURNAL", "NEWS")
        rotated_cats = cats[wave_idx % 3:] + cats[:wave_idx % 3]

        # First pass: ensure up to 1 top source per active category (rotated across waves)
        for cat in rotated_cats:
            if len(selected) >= max_concurrent:
                break
            match = next((s for s in ranked if s["category"] == cat and s["name"] not in used_names), None)
            if match is not None:
                selected.append(match)
                used_names.add(match["name"])

        # Fill remaining parallel slots with highest-ranked sources across any category
        for s in ranked:
            if len(selected) >= max_concurrent:
                break
            if s["name"] not in used_names:
                selected.append(s)
                used_names.add(s["name"])

        for s in selected:
            self.telemetry[s["name"]].last_wave_picked = self._wave
        return selected

    def record_outcome(
        self,
        source_name: str,
        found: int,
        saved: int,
        duplicates: int,
        elapsed_ms: float,
        exhausted: bool,
        had_error: bool,
    ) -> None:
        t = self.telemetry.get(source_name)
        if not t:
            return
        t.calls += 1
        t.total_found += found
        t.total_saved += saved
        t.total_duplicates += duplicates
        t.total_elapsed_ms += elapsed_ms
        if had_error:
            t.total_errors += 1
        if exhausted:
            t.has_next_page = False


class SourceManager:
    """Thread-safe source manager supporting bounded parallel fetching, robots.txt, and per-host rate limits."""

    def __init__(self, rate_limit_seconds: float = 0.8, respect_robots_txt: bool = True, timeout: int = 15):
        self.rate_limit_seconds = rate_limit_seconds
        self.respect_robots_txt = respect_robots_txt
        self.timeout = timeout
        self._robots_cache: dict[str, RobotFileParser | None] = {}
        self._last_hit_by_host: dict[str, float] = {}
        self._robots_lock = threading.Lock()
        self._rate_lock = threading.Lock()

    def is_allowed_by_robots(self, url: str) -> bool:
        if not self.respect_robots_txt:
            return True
        parsed = urlparse(url)
        host = f"{parsed.scheme}://{parsed.netloc}"
        with self._robots_lock:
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
        wait_needed = 0.0
        with self._rate_lock:
            now = time.monotonic()
            last = self._last_hit_by_host.get(host, 0.0)
            delta = now - last
            if delta < self.rate_limit_seconds:
                wait_needed = self.rate_limit_seconds - delta
                self._last_hit_by_host[host] = now + wait_needed
            else:
                self._last_hit_by_host[host] = now
        if wait_needed > 0:
            time.sleep(wait_needed)

    def fetch_from_source(
        self,
        source: dict[str, Any],
        keywords: list[str],
        cursor: str = "",
        limit: int = 50,
    ) -> tuple[list[dict[str, Any]], str, bool]:
        if not source.get("is_active", True):
            raise PermissionError(f"Sumber {source.get('name')} dinonaktifkan / diblokir.")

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

    def fetch_sources_parallel(
        self,
        sources: list[dict[str, Any]],
        keywords: list[str],
        cursors: dict[str, str],
        limits: dict[str, int],
        max_workers: int = 4,
    ) -> list[dict[str, Any]]:
        """
        Fetch 1..5 sources concurrently using ThreadPoolExecutor while respecting
        per-host rate limits and robots.txt, isolating individual source errors.
        """
        bounded_workers = max(1, min(int(max_workers or 4), 5, len(sources)))
        results: list[dict[str, Any]] = []

        def _worker(src: dict[str, Any]) -> dict[str, Any]:
            t0 = time.monotonic()
            name = src["name"]
            try:
                consume_last_filtered_count()
                items, next_cursor, exhausted = self.fetch_from_source(
                    source=src,
                    keywords=keywords,
                    cursor=cursors.get(name, src.get("last_cursor") or ""),
                    limit=limits.get(name, 25),
                )
                filtered_count = consume_last_filtered_count()
                return {
                    "source": src,
                    "items": items,
                    "filtered_count": filtered_count,
                    "next_cursor": next_cursor,
                    "exhausted": exhausted,
                    "elapsed_ms": round((time.monotonic() - t0) * 1000.0, 2),
                    "error": None,
                }
            except Exception as exc:
                consume_last_filtered_count()
                return {
                    "source": src,
                    "items": [],
                    "filtered_count": 0,
                    "next_cursor": cursors.get(name, ""),
                    "exhausted": True,
                    "elapsed_ms": round((time.monotonic() - t0) * 1000.0, 2),
                    "error": str(exc)[:500],
                }

        with ThreadPoolExecutor(max_workers=bounded_workers) as pool:
            future_map = {pool.submit(_worker, s): s for s in sources}
            for fut in as_completed(future_map):
                results.append(fut.result())

        # Preserve deterministic ordering matching input source slice
        order_idx = {s["name"]: idx for idx, s in enumerate(sources)}
        results.sort(key=lambda r: order_idx.get(r["source"]["name"], 999))
        return results
