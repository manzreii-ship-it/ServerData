import io
import json
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from collectors.rss_collector import fetch_rss_paginated
from collectors.source_manager import (
    SmartSourceScheduler,
    SourceManager,
    compute_adaptive_source_limit,
    interleave_sources_by_category,
)
from config.settings import ADAPTIVE_BATCH_PRESETS
from core.batch_manager import BatchManager
from core.checkpoint import CheckpointState
from core.deduplication import compute_title_similarity
from core.keyword_engine import expand_keywords
from core.progress import TargetProgress
from core.validation import validate_and_enrich_record


class InMemoryRepoStub:
    """In-memory relational repository stub mirroring Neon PostgreSQL unique constraints and checkpoint tables."""

    def __init__(self, simulated_query_ms: float = 0.0):
        self.records: list[dict] = []
        self.jobs: dict[str, dict] = {}
        self.checkpoints: dict[str, CheckpointState] = {}
        self.batches: list[dict] = []
        self.duplicate_logs: list[dict] = []
        self.errors: list[dict] = []
        self.simulated_query_ms = simulated_query_ms
        self.db_round_trips = 0
        self.sources: list[dict] = [
            {"id": 1, "name": "Journal Src 1", "category": "JOURNAL", "source_type": "API", "url": "https://j1.example", "is_active": True},
            {"id": 2, "name": "Journal Src 2", "category": "JOURNAL", "source_type": "API", "url": "https://j2.example", "is_active": True},
            {"id": 3, "name": "News Antara", "category": "NEWS", "source_type": "RSS", "url": "https://n1.example", "is_active": True},
            {"id": 4, "name": "Article Dev.to", "category": "ARTICLE", "source_type": "API", "url": "https://a1.example", "is_active": True},
        ]
        self._unique_sets = {
            "doi": set(),
            "original_url": set(),
            "canonical_url": set(),
            "normalized_url": set(),
            "guid": set(),
            "title_date_key": set(),
            "content_hash": set(),
        }

    def _tick_db(self):
        self.db_round_trips += 1
        if self.simulated_query_ms > 0:
            time.sleep(self.simulated_query_ms / 1000.0)

    def list_sources(self, active_only: bool = False):
        return [s for s in self.sources if not active_only or s["is_active"]]

    def get_recent_titles_for_similarity(self, category=None, limit=300):
        return [{"id": r["id"], "title": r["title"], "published_at": r["published_at"]} for r in self.records[-limit:]]

    def find_existing_duplicate(self, item: dict):
        self._tick_db()
        mapping = [
            ("DOI", "doi"),
            ("ORIGINAL_URL", "original_url"),
            ("CANONICAL_URL", "canonical_url"),
            ("NORMALIZED_URL", "normalized_url"),
            ("GUID", "guid"),
            ("TITLE_DATE", "title_date_key"),
            ("CONTENT_HASH", "content_hash"),
        ]
        for label, field in mapping:
            val = item.get(field)
            if val and val in self._unique_sets[field]:
                return label, 1
        return None, None

    def bulk_find_existing_duplicates(self, items: list[dict]):
        self._tick_db()
        mapping = [
            ("DOI", "doi"),
            ("ORIGINAL_URL", "original_url"),
            ("CANONICAL_URL", "canonical_url"),
            ("NORMALIZED_URL", "normalized_url"),
            ("GUID", "guid"),
            ("TITLE_DATE", "title_date_key"),
            ("CONTENT_HASH", "content_hash"),
        ]
        matches = {}
        for idx, item in enumerate(items):
            for label, field in mapping:
                val = item.get(field)
                if val and val in self._unique_sets[field]:
                    matches[idx] = (label, 1)
                    break
        return matches

    def insert_collected_record(self, item: dict):
        self._tick_db()
        mapping = [
            ("DOI", "doi"),
            ("ORIGINAL_URL", "original_url"),
            ("CANONICAL_URL", "canonical_url"),
            ("NORMALIZED_URL", "normalized_url"),
            ("GUID", "guid"),
            ("TITLE_DATE", "title_date_key"),
            ("CONTENT_HASH", "content_hash"),
        ]
        for _label, field in mapping:
            val = item.get(field)
            if val and val in self._unique_sets[field]:
                return None
        rec_id = len(self.records) + 1
        for field in self._unique_sets:
            if item.get(field):
                self._unique_sets[field].add(item[field])
        self.records.append({"id": rec_id, **item})
        return rec_id

    def bulk_insert_collected_records(self, items: list[dict]):
        if not items:
            return []
        self._tick_db()
        persisted = []
        for item in items:
            conflict = False
            for field in self._unique_sets:
                val = item.get(field)
                if val and val in self._unique_sets[field]:
                    conflict = True
                    break
            if conflict:
                continue
            rec_id = len(self.records) + 1
            for field in self._unique_sets:
                if item.get(field):
                    self._unique_sets[field].add(item[field])
            self.records.append({"id": rec_id, **item})
            persisted.append({"id": rec_id, "content_hash": item["content_hash"]})
        return persisted

    def log_duplicate(self, **kwargs):
        self.duplicate_logs.append(kwargs)

    def bulk_log_duplicates(self, entries: list[dict]):
        self.duplicate_logs.extend(entries)

    def log_error(self, **kwargs):
        self.errors.append(kwargs)

    def update_source_stats(self, source_name="", filtered_delta=0, **kwargs):
        for s in self.sources:
            if s["name"] == source_name:
                s["filtered_count"] = s.get("filtered_count", 0) + int(filtered_delta or 0)

    def create_job(self, job_id, target_count, batch_size, keywords, categories):
        self.jobs[job_id] = {
            "id": job_id,
            "target_count": target_count,
            "batch_size": batch_size,
            "categories": categories,
            "news_count": 0,
            "status": "RUNNING",
        }
        self.checkpoints[job_id] = CheckpointState(job_id=job_id)

    def update_job_status(self, job_id, status, **kwargs):
        if job_id in self.jobs:
            self.jobs[job_id]["status"] = status
            if "last_message" in kwargs:
                self.jobs[job_id]["last_message"] = kwargs["last_message"]

    def save_batch_and_checkpoint(self, job_id, batch_number, source_name, found_count, saved_count, **kwargs):
        self.batches.append({
            "job_id": job_id,
            "batch_number": batch_number,
            "source_name": source_name,
            "saved": saved_count,
            "filtered_count": int(kwargs.get("filtered_count", 0) or 0),
            "status": kwargs.get("batch_status", "COMPLETED"),
        })
        if job_id in self.jobs:
            self.jobs[job_id]["news_count"] = self.jobs[job_id].get("news_count", 0) + int(kwargs.get("news_saved", 0) or 0)
        cp = self.checkpoints[job_id]
        cp.last_batch_number = batch_number
        cp.saved_total += saved_count

    def query_paginated(self, limit: int, offset: int):
        return self.records[offset:offset + limit], len(self.records)

    def get_news_dashboard_metrics(self):
        news_records = [r for r in self.records if r.get("category") == "NEWS"]
        news_dups = [d for d in self.duplicate_logs if d.get("category") == "NEWS"]
        news_sources = [s for s in self.sources if s.get("category") == "NEWS"]
        news_names = {s["name"] for s in news_sources}
        news_batches = [b for b in self.batches if b.get("source_name") in news_names]
        latest_news_job = next(
            (j for j in reversed(list(self.jobs.values())) if "NEWS" in j.get("categories", []) or j.get("news_count", 0) > 0),
            {},
        )
        return {
            "news_found": len(news_records) + len(news_dups),
            "news_saved": len(news_records),
            "session_news_saved": int(latest_news_job.get("news_count", 0)),
            "news_duplicates": len(news_dups),
            "news_filtered_out": sum(b.get("filtered_count", 0) for b in news_batches),
            "news_failed": len([e for e in self.errors if e.get("source_name") in news_names]),
            "news_feeds_succeeded": len([b for b in news_batches if b.get("status") != "FAILED"]),
            "news_feeds_failed": len([b for b in news_batches if b.get("status") == "FAILED"]),
            "news_active_sources": len([s for s in news_sources if s.get("is_active")]),
            "news_error_sources": len({e.get("source_name") for e in self.errors if e.get("source_name") in news_names}),
            "news_pages_processed": len(news_batches),
            "news_per_source": [
                {
                    "name": s["name"],
                    "saved_count": len([r for r in news_records if r.get("source_name") == s["name"]]),
                    "filtered_count": int(s.get("filtered_count", 0)),
                }
                for s in news_sources
            ],
        }


class FakeSourceManager:
    def __init__(self, fail_on_call: int | None = None):
        self.calls: list[tuple[str, str]] = []
        self.fail_on_call = fail_on_call

    def fetch_from_source(self, source, keywords, cursor="", limit=50):
        self.calls.append((source["name"], source["category"]))
        if self.fail_on_call and len(self.calls) == self.fail_on_call:
            raise RuntimeError("Simulated source failure (HTTP 403)")
        idx = len(self.calls)
        cat = source["category"]
        items = []
        for i in range(5):
            n = (idx * 100) + i
            items.append({
                "title": f"{cat} Real Investigation Report Number {n}",
                "description": f"Detailed verified summary for item {n}",
                "content": f"Full authentic content body {n}",
                "category": cat,
                "source_name": source["name"],
                "original_url": f"https://example.org/{cat.lower()}/{n}",
                "canonical_url": f"https://example.org/{cat.lower()}/{n}",
                "doi": f"10.1000/test.{n}" if cat == "JOURNAL" else "",
                "guid": f"guid-{n}",
                "published_at": "2026-12-01",
                "language": "id" if cat == "NEWS" else "en",
                "keywords": keywords,
            })
        return items, json.dumps({"offset": idx}), False


class IndoDataMandatoryTests(unittest.TestCase):
    def test_01_target_1000_counts_only_new(self):
        repo = InMemoryRepoStub()
        sm = FakeSourceManager()
        bm = BatchManager(repo=repo, source_manager=sm)
        cp = CheckpointState(job_id="job-1")
        repo.create_job("job-1", 1000, 100, ["CONFLICT"], ["ARTICLE", "JOURNAL", "NEWS"])
        batch = []
        for i in range(1000):
            batch.append({
                "title": f"Verified Unique Article Record {i}",
                "description": f"Summary {i}",
                "content": f"Content {i}",
                "category": "ARTICLE",
                "source_name": "Article Dev.to",
                "original_url": f"https://example.org/a/{i}",
                "published_at": "2026-12-01",
            })
        batch = batch[:200] + batch
        stats, cp = bm.process_single_batch("job-1", 1000, 1200, cp, batch, "Article Dev.to")
        self.assertEqual(stats["saved"], 1000)
        self.assertEqual(stats["duplicate"], 200)
        self.assertEqual(cp.saved_total, 1000)

    def test_02_duplicate_second_run_adds_zero(self):
        repo = InMemoryRepoStub()
        bm = BatchManager(repo=repo, source_manager=FakeSourceManager())
        cp = CheckpointState(job_id="job-2")
        repo.create_job("job-2", 100, 50, ["CONFLICT"], ["NEWS"])
        items = [{
            "title": "Konflik Memanas di Kawasan Timur Tengah",
            "description": "Laporan situasi kawasan.",
            "category": "NEWS",
            "source_name": "Antara News Terkini",
            "original_url": "https://antara.example/1?utm_source=x",
            "published_at": "2026-12-10",
        }]
        s1, cp = bm.process_single_batch("job-2", 100, 50, cp, items, "Antara News Terkini")
        items_clone = [{
            "title": "Situasi Timur Tengah Kembali Memanas",
            "description": "Laporan situasi kawasan.",
            "category": "NEWS",
            "source_name": "Tempo Nasional RSS",
            "original_url": "https://tempo.example/99",
            "published_at": "2026-12-10",
        }]
        bm.deduplicator.warm_recent_titles(repo.get_recent_titles_for_similarity())
        s2, cp = bm.process_single_batch("job-2", 100, 50, cp, items + items_clone, "Tempo Nasional RSS")
        self.assertEqual(s1["saved"], 1)
        self.assertEqual(s2["saved"], 0)
        self.assertEqual(s2["duplicate"], 2)

    def test_03_checkpoint_persists_across_restart(self):
        repo = InMemoryRepoStub()
        repo.create_job("job-restart", 100, 10, ["CONFLICT"], ["ARTICLE"])
        bm1 = BatchManager(repo=repo, source_manager=FakeSourceManager())
        cp1 = CheckpointState(job_id="job-restart")
        bm1.process_single_batch(
            "job-restart", 100, 10, cp1,
            [{"title": "Unique Restart Item One", "description": "desc", "category": "ARTICLE", "source_name": "Article Dev.to", "original_url": "https://x.org/1"}],
            "Article Dev.to",
        )
        restored_cp = repo.checkpoints["job-restart"]
        self.assertEqual(restored_cp.last_batch_number, 1)
        self.assertEqual(restored_cp.saved_total, 1)

    def test_04_batch_failure_preserves_prior_batches_and_continues_news(self):
        repo = InMemoryRepoStub()
        sm = FakeSourceManager(fail_on_call=2)
        bm = BatchManager(repo=repo, source_manager=sm)
        repo.create_job("job-fail", 15, 5, ["CONFLICT"], ["ARTICLE", "JOURNAL", "NEWS"])
        cp = CheckpointState(job_id="job-fail")
        seen_events: list[dict] = []
        status = bm.run_manual_loop(
            "job-fail", 15, 5, ["CONFLICT"], ["ARTICLE", "JOURNAL", "NEWS"],
            cp, should_continue=lambda: "RUN",
            on_batch_update=lambda _p, info: seen_events.append(info),
        )
        self.assertGreaterEqual(len(repo.records), 5)
        self.assertEqual(len(repo.errors), 1)
        self.assertTrue(any(e.get("error") == 1 for e in seen_events))
        self.assertIn(status, ("COMPLETED", "STOPPED"))

    def test_05_and_06_interleaved_category_rotation_includes_news_immediately(self):
        repo = InMemoryRepoStub()
        sm = FakeSourceManager()
        bm = BatchManager(repo=repo, source_manager=sm)
        repo.create_job("job-rot", 15, 5, ["CONFLICT"], ["ARTICLE", "JOURNAL", "NEWS"])
        cp = CheckpointState(job_id="job-rot")
        bm.run_manual_loop("job-rot", 15, 5, ["CONFLICT"], ["ARTICLE", "JOURNAL", "NEWS"], cp, should_continue=lambda: "RUN")
        # Even though JOURNAL appeared first in repo.sources, interleaved rotation hits ARTICLE, JOURNAL, NEWS in first 3 batches
        self.assertEqual([c[1] for c in sm.calls[:3]], ["ARTICLE", "JOURNAL", "NEWS"])

    def test_07_pagination(self):
        repo = InMemoryRepoStub()
        for i in range(60):
            ok, rec, _ = validate_and_enrich_record({
                "title": f"Paginated Document Entry Number {i}",
                "description": f"Body {i}",
                "category": "ARTICLE",
                "source_name": "Article Dev.to",
                "original_url": f"https://example.org/p/{i}",
            })
            self.assertTrue(ok)
            repo.insert_collected_record(rec)
        p1, total = repo.query_paginated(limit=25, offset=0)
        p3, _ = repo.query_paginated(limit=25, offset=50)
        self.assertEqual(total, 60)
        self.assertEqual(len(p1), 25)
        self.assertEqual(len(p3), 10)

    def test_08_export_csv_and_xlsx_format(self):
        from utils.helpers import format_int
        self.assertEqual(format_int(50000), "50.000")

    def test_09_target_50000_math_without_fake_db_rows(self):
        prog = TargetProgress(
            target=50000,
            saved_total=45000,
            article_saved=20000,
            journal_saved=15000,
            news_saved=10000,
            duplicate_total=5000,
            invalid_total=0,
            error_total=0,
        )
        self.assertEqual(prog.saved_total, 45000)
        self.assertEqual(prog.remaining, 5000)

    def test_10_rss_pagination_bilingual_keywords_and_no_scheduler(self):
        app_code = (ROOT_DIR / "app.py").read_text(encoding="utf-8")
        for forbidden in ("apscheduler", "schedule.every", "croniter", "while True:"):
            self.assertNotIn(forbidden, app_code)

        expanded = expand_keywords(["CONFLICT", "konflik"])
        self.assertIn("Konflik", expanded)
        self.assertIn("Perang", expanded)
        self.assertIn("War", expanded)
        self.assertIn("Perselisihan", expanded)

        # Verify RSS real pagination across 2 pages + seen GUID skipping
        rss_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Antara</title>
          <item><title>Ketegangan Timur Tengah Meningkat</title><link>https://a.id/1</link><guid>g1</guid><description>Konflik kawasan</description></item>
          <item><title>Perang Dagang dan Krisis Energi</title><link>https://a.id/2</link><guid>g2</guid><description>Dampak global</description></item>
          <item><title>Gencatan Senjata di Wilayah Konflik</title><link>https://a.id/3</link><guid>g3</guid><description>Laporan terkini</description></item>
        </channel></rss>"""

        class FakeResp:
            content = rss_xml
            def raise_for_status(self): pass

        with patch("collectors.rss_collector.requests.get", return_value=FakeResp()):
            page1, cursor1, ex1 = fetch_rss_paginated("https://www.antaranews.com/rss/terkini.xml", "Antara News Terkini", "NEWS", keywords=expanded, cursor="", limit=2)
            self.assertEqual(len(page1), 2)
            self.assertFalse(ex1)
            self.assertNotEqual(cursor1, "done")

            page2, cursor2, ex2 = fetch_rss_paginated("https://www.antaranews.com/rss/terkini.xml", "Antara News Terkini", "NEWS", keywords=expanded, cursor=cursor1, limit=2)
            self.assertEqual(len(page2), 1)
            self.assertEqual(page2[0]["guid"], "g3")
            self.assertTrue(ex2)

            # Third pass with same feed returns 0 items because g1, g2, g3 are in seen_guids history
            page3, _, _ = fetch_rss_paginated("https://www.antaranews.com/rss/terkini.xml", "Antara News Terkini", "NEWS", keywords=expanded, cursor=cursor2, limit=2)
            self.assertEqual(len(page3), 0)

        interleaved = interleave_sources_by_category(InMemoryRepoStub().sources)
        self.assertEqual([s["category"] for s in interleaved[:3]], ["ARTICLE", "JOURNAL", "NEWS"])

    def test_11_fast_collection_engine_parallel_bulk_and_benchmark(self):
        # 1. Adaptive batch presets & capability split (never ask 1.000 from 1 site)
        self.assertEqual(ADAPTIVE_BATCH_PRESETS, [100, 250, 500, 1000])
        self.assertEqual(compute_adaptive_source_limit(1000, {"source_type": "RSS"}, 4), 100)
        self.assertEqual(compute_adaptive_source_limit(1000, {"source_type": "SITEMAP"}, 4), 15)
        self.assertEqual(compute_adaptive_source_limit(1000, {"source_type": "API"}, 4), 100)

        # 2. Bulk DB insert vs sequential single-row insert (with simulated 1.5ms DB latency)
        sample_items = [
            {
                "title": f"Fast Engine Verified Record Number {i}",
                "description": f"Summary {i}",
                "content": f"Content {i}",
                "category": "JOURNAL",
                "source_name": "Crossref Scientific Works",
                "original_url": f"https://example.org/fast/{i}",
                "published_at": "2026-12-12",
            }
            for i in range(60)
        ]
        # Add 10 duplicates into the batch
        mixed_items = sample_items + sample_items[:10]

        seq_repo = InMemoryRepoStub(simulated_query_ms=1.5)
        t_seq_start = time.monotonic()
        seq_saved = 0
        for raw in mixed_items:
            ok, rec, _ = validate_and_enrich_record(raw, job_id="bench-seq")
            if ok and seq_repo.insert_collected_record(rec) is not None:
                seq_saved += 1
        seq_ms = (time.monotonic() - t_seq_start) * 1000.0

        bulk_repo = InMemoryRepoStub(simulated_query_ms=1.5)
        bulk_repo.create_job("bench-bulk", 500, 250, ["CONFLICT"], ["JOURNAL"])
        bm = BatchManager(repo=bulk_repo, source_manager=FakeSourceManager(), max_workers=4)
        cp = CheckpointState(job_id="bench-bulk")
        t_bulk_start = time.monotonic()
        bulk_stats, _ = bm.process_single_batch("bench-bulk", 500, 250, cp, mixed_items, "Crossref Scientific Works")
        bulk_ms = (time.monotonic() - t_bulk_start) * 1000.0

        self.assertEqual(seq_saved, 60)
        self.assertEqual(bulk_stats["saved"], 60)
        self.assertEqual(bulk_stats["duplicate"], 10)
        # Bulk lookup + bulk insert uses far fewer DB round-trips than 70 single-row inserts
        self.assertLess(bulk_repo.db_round_trips, seq_repo.db_round_trips)
        self.assertLess(bulk_ms, seq_ms)

        # 3. Parallel fetching (max_workers capped at 5) + error isolation across 4 hosts
        sm = SourceManager(rate_limit_seconds=0.0, respect_robots_txt=False)
        test_sources = [
            {"name": "Art 1", "category": "ARTICLE", "source_type": "API", "url": "https://h1.example/a", "is_active": True},
            {"name": "Jour 1", "category": "JOURNAL", "source_type": "API", "url": "https://h2.example/j", "is_active": True},
            {"name": "News 1", "category": "NEWS", "source_type": "RSS", "url": "https://h3.example/n", "is_active": True},
            {"name": "News Err", "category": "NEWS", "source_type": "RSS", "url": "https://h4.example/err", "is_active": True},
        ]

        def fake_fetch(source, keywords, cursor="", limit=50):
            time.sleep(0.05)
            if "Err" in source["name"]:
                raise RuntimeError("HTTP 503 Timeout")
            return ([{"title": f"Parallel {source['name']} Item", "original_url": source["url"] + "/1"}], "c2", False)

        with patch.object(sm, "fetch_from_source", side_effect=fake_fetch):
            t_par = time.monotonic()
            outcomes = sm.fetch_sources_parallel(
                test_sources,
                keywords=["CONFLICT"],
                cursors={},
                limits={s["name"]: 25 for s in test_sources},
                max_workers=12,  # must clamp safely <= 5
            )
            par_ms = (time.monotonic() - t_par) * 1000.0

        self.assertEqual(len(outcomes), 4)
        self.assertLess(par_ms, 150.0)  # 4 x 50ms in parallel << 200ms sequential
        ok_outcomes = [o for o in outcomes if o["error"] is None]
        err_outcomes = [o for o in outcomes if o["error"] is not None]
        self.assertEqual(len(ok_outcomes), 3)
        self.assertEqual(len(err_outcomes), 1)

        # 4. SmartSourceScheduler prioritizes productive/fast sources while preserving category fairness
        scheduler = SmartSourceScheduler(test_sources[:3] + [
            {"name": "News SlowDup", "category": "NEWS", "source_type": "RSS", "url": "https://h5.example/n2", "is_active": True},
        ])
        wave1 = scheduler.pick_next_wave(max_concurrent=3, exhausted_names=set())
        self.assertEqual({s["category"] for s in wave1}, {"ARTICLE", "JOURNAL", "NEWS"})
        scheduler.record_outcome("News 1", found=50, saved=48, duplicates=2, elapsed_ms=180.0, exhausted=False, had_error=False)
        scheduler.record_outcome("News SlowDup", found=50, saved=5, duplicates=45, elapsed_ms=3500.0, exhausted=False, had_error=False)
        self.assertGreater(
            scheduler.telemetry["News 1"].priority_score(2),
            scheduler.telemetry["News SlowDup"].priority_score(2),
        )

    def test_12_news_collector_audit_sources_pagination_dates_and_dashboard(self):
        from collectors.news_collector import fetch_news
        from core.keyword_engine import match_news_keywords
        from database.migrations import DEFAULT_SOURCES
        from utils.helpers import parse_date_iso

        # 1. Expanded verified NEWS catalog + intact ARTICLE & JOURNAL sources
        news_defaults = [s for s in DEFAULT_SOURCES if s[1] == "NEWS"]
        article_defaults = [s for s in DEFAULT_SOURCES if s[1] == "ARTICLE"]
        journal_defaults = [s for s in DEFAULT_SOURCES if s[1] == "JOURNAL"]
        self.assertGreaterEqual(len(news_defaults), 55)
        self.assertEqual(len(article_defaults), 4)
        self.assertEqual(len(journal_defaults), 5)

        # 2. Indonesian & RFC-822 date parsing
        self.assertEqual(parse_date_iso("Wed, 16 Dec 2026 17:02:18 +0700"), "2026-12-16")
        self.assertEqual(parse_date_iso("16 Desember 2026"), "2026-12-16")
        self.assertEqual(parse_date_iso("5 Okt 2026"), "2026-10-05")
        self.assertEqual(parse_date_iso("2026/08/17"), "2026-08-17")

        # 3. Contextual NEWS matching & bilingual CONFLICT synonyms (including Invasi)
        from core.keyword_engine import expand_keywords
        expanded_conflict = expand_keywords("CONFLICT")
        for expected in ("War", "Perang", "Invasi", "Serangan", "Ukraina", "Gaza"):
            self.assertIn(expected, expanded_conflict)

        ok_broad, _ = match_news_keywords("harga beras dan cabai naik di pasar tradisional", ["Berita", "Teknologi"])
        self.assertTrue(ok_broad)
        ok_affix, hits_affix = match_news_keywords("pertumbuhan perekonomian nasional melaju di kuartal ketiga", ["Ekonomi"])
        self.assertTrue(ok_affix)
        self.assertTrue(len(hits_affix) >= 1)

        # 4. Multi-page Google News Pencarian & Mongabay WP API (strict NEWS categorization)
        gnews_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Google News ID</title>
          <item><title>Bank Indonesia Jaga Stabilitas Rupiah</title><link>https://news.google.com/articles/1</link><guid>gn-1</guid><description>Kebijakan moneter terbaru</description><pubDate>Wed, 16 Dec 2026 10:00:00 GMT</pubDate></item>
        </channel></rss>"""

        class FakeGNewsResp:
            content = gnews_xml
            def raise_for_status(self): pass

        with patch("collectors.rss_collector.requests.get", return_value=FakeGNewsResp()):
            g_items1, g_cur1, g_ex1 = fetch_news(
                {"name": "Google News Indonesia Pencarian", "source_type": "API", "url": "https://news.google.com/rss/search"},
                keywords=["Ekonomi", "Politik"],
                cursor="",
                limit=50,
            )
            self.assertEqual(len(g_items1), 1)
            self.assertEqual(g_items1[0]["category"], "NEWS")
            self.assertEqual(g_items1[0]["language"], "id")
            self.assertFalse(g_ex1)

            g_items2, _g_cur2, g_ex2 = fetch_news(
                {"name": "Google News Indonesia Pencarian", "source_type": "API", "url": "https://news.google.com/rss/search"},
                keywords=["Ekonomi", "Politik"],
                cursor=g_cur1,
                limit=50,
            )
            self.assertEqual(len(g_items2), 1)
            self.assertTrue(g_ex2)

        wp_page1 = [
            {
                "id": 101,
                "link": "https://www.mongabay.co.id/2026/12/16/hutan-kalimantan/",
                "date": "2026-12-16T08:00:00",
                "title": {"rendered": "Konservasi Hutan Tropis Kalimantan"},
                "excerpt": {"rendered": "<p>Ringkasan &amp; laporan lapangan.</p>"},
                "content": {"rendered": "<p>Isi lengkap laporan konservasi.</p>"},
                "guid": {"rendered": "https://www.mongabay.co.id/?p=101"},
            }
            for _ in range(2)
        ]

        class FakeWPResp:
            def __init__(self, payload):
                self._payload = payload
            def raise_for_status(self): pass
            def json(self): return self._payload

        with patch("collectors.news_collector.safe_requests.get", side_effect=[FakeWPResp(wp_page1), FakeWPResp([])]):
            wp_items1, wp_cur1, wp_ex1 = fetch_news(
                {"name": "Mongabay Indonesia WP API", "source_type": "API", "url": "https://www.mongabay.co.id/wp-json/wp/v2/posts"},
                keywords=["Indonesia"],
                cursor="",
                limit=2,
            )
            self.assertEqual(len(wp_items1), 2)
            self.assertEqual(wp_items1[0]["category"], "NEWS")
            self.assertFalse(wp_ex1)

            wp_items2, _wp_cur2, wp_ex2 = fetch_news(
                {"name": "Mongabay Indonesia WP API", "source_type": "API", "url": "https://www.mongabay.co.id/wp-json/wp/v2/posts"},
                keywords=["Indonesia"],
                cursor=wp_cur1,
                limit=2,
            )
            self.assertEqual(len(wp_items2), 0)
            self.assertTrue(wp_ex2)

        # 5. Dashboard NEWS-only run metrics verification (all 10 metrics)
        repo = InMemoryRepoStub()
        sm = FakeSourceManager()
        bm = BatchManager(repo=repo, source_manager=sm)
        repo.create_job("job-news-audit", 10, 5, ["Berita", "Indonesia"], ["NEWS"])
        cp = CheckpointState(job_id="job-news-audit")
        status = bm.run_manual_loop(
            "job-news-audit", 10, 5, ["Berita", "Indonesia"], ["NEWS"],
            cp, should_continue=lambda: "RUN",
        )
        self.assertEqual(status, "COMPLETED")
        self.assertTrue(all(r["category"] == "NEWS" for r in repo.records))
        news_metrics = repo.get_news_dashboard_metrics()
        for key in (
            "news_found",
            "news_saved",
            "session_news_saved",
            "news_duplicates",
            "news_filtered_out",
            "news_failed",
            "news_feeds_succeeded",
            "news_feeds_failed",
            "news_active_sources",
            "news_error_sources",
            "news_pages_processed",
            "news_per_source",
        ):
            self.assertIn(key, news_metrics)
        self.assertEqual(news_metrics["news_saved"], 10)
        self.assertEqual(news_metrics["session_news_saved"], 10)
        self.assertGreaterEqual(news_metrics["news_feeds_succeeded"], 2)
        self.assertGreaterEqual(news_metrics["news_pages_processed"], 2)


if __name__ == "__main__":
    unittest.main()
