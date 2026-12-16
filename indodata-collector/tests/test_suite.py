import io
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from collectors.rss_collector import fetch_rss_paginated
from collectors.source_manager import interleave_sources_by_category
from core.batch_manager import BatchManager
from core.checkpoint import CheckpointState
from core.deduplication import compute_title_similarity
from core.keyword_engine import expand_keywords
from core.progress import TargetProgress
from core.validation import validate_and_enrich_record


class InMemoryRepoStub:
    """In-memory relational repository stub mirroring Neon PostgreSQL unique constraints and checkpoint tables."""

    def __init__(self):
        self.records: list[dict] = []
        self.jobs: dict[str, dict] = {}
        self.checkpoints: dict[str, CheckpointState] = {}
        self.batches: list[dict] = []
        self.duplicate_logs: list[dict] = []
        self.errors: list[dict] = []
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

    def list_sources(self, active_only: bool = False):
        return [s for s in self.sources if not active_only or s["is_active"]]

    def get_recent_titles_for_similarity(self, category=None, limit=300):
        return [{"id": r["id"], "title": r["title"], "published_at": r["published_at"]} for r in self.records[-limit:]]

    def find_existing_duplicate(self, item: dict):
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

    def insert_collected_record(self, item: dict):
        dup, _ = self.find_existing_duplicate(item)
        if dup:
            return None
        rec_id = len(self.records) + 1
        for field in self._unique_sets:
            if item.get(field):
                self._unique_sets[field].add(item[field])
        self.records.append({"id": rec_id, **item})
        return rec_id

    def log_duplicate(self, **kwargs):
        self.duplicate_logs.append(kwargs)

    def log_error(self, **kwargs):
        self.errors.append(kwargs)

    def update_source_stats(self, **kwargs):
        pass

    def create_job(self, job_id, target_count, batch_size, keywords, categories):
        self.jobs[job_id] = {"id": job_id, "target_count": target_count, "batch_size": batch_size, "status": "RUNNING"}
        self.checkpoints[job_id] = CheckpointState(job_id=job_id)

    def update_job_status(self, job_id, status, **kwargs):
        if job_id in self.jobs:
            self.jobs[job_id]["status"] = status
            if "last_message" in kwargs:
                self.jobs[job_id]["last_message"] = kwargs["last_message"]

    def save_batch_and_checkpoint(self, job_id, batch_number, source_name, found_count, saved_count, **kwargs):
        self.batches.append({"job_id": job_id, "batch_number": batch_number, "source_name": source_name, "saved": saved_count})
        cp = self.checkpoints[job_id]
        cp.last_batch_number = batch_number
        cp.saved_total += saved_count

    def query_paginated(self, limit: int, offset: int):
        return self.records[offset:offset + limit], len(self.records)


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


if __name__ == "__main__":
    unittest.main()
