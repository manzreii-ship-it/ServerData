import json
import os
import sys
import uuid
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from collectors.source_manager import SourceManager
from core.batch_manager import BatchManager
from core.checkpoint import CheckpointState
from core.keyword_engine import expand_keywords
from database.migrations import run_migrations
from database.repository import DataRepository


def main() -> int:
    db_url = os.environ.get("DATABASE_URL", "").strip()
    if not db_url:
        print("DATABASE_URL belum disetel. Set DATABASE_URL Neon PostgreSQL untuk menjalankan pengujian end-to-end Neon.")
        return 2

    print("1. Menjalankan migrasi skema & sumber NEWS terverifikasi ke Neon PostgreSQL...")
    run_migrations()

    repo = DataRepository()
    sm = SourceManager(rate_limit_seconds=0.4, respect_robots_txt=True)
    sources = [s for s in repo.list_sources(active_only=True) if s["category"] == "NEWS"]
    print(f"   Sumber NEWS aktif terdaftar di Neon: {len(sources)}")

    keywords = expand_keywords(["Berita", "Indonesia", "Ekonomi", "Politik", "Teknologi", "Konflik"])
    job_id = f"news_verify_{uuid.uuid4().hex[:10]}"
    target = 1000

    print(f"2. Memulai sesi NEWS-only manual (job_id={job_id}, target={target})...")
    repo.create_job(job_id, target, 250, keywords, ["NEWS"])
    cp = CheckpointState(job_id=job_id)

    # Wave 1: pause after 3 batches to verify cursor persistence across restart
    batch_counter = {"n": 0}

    def pause_after_3_batches():
        return "PAUSE" if batch_counter["n"] >= 3 else "RUN"

    def on_batch(_prog, _info):
        batch_counter["n"] += 1

    bm1 = BatchManager(repo=repo, source_manager=sm, max_workers=4)
    status1 = bm1.run_manual_loop(
        job_id=job_id,
        target_count=target,
        batch_size=250,
        keywords=keywords,
        categories=["NEWS"],
        checkpoint=cp,
        should_continue=pause_after_3_batches,
        on_batch_update=on_batch,
    )
    saved_job = repo.get_latest_resumable_job() or repo.get_job(job_id)
    print(f"   Status Wave 1 (simulasi jeda/restart): {status1}, saved_count={saved_job.get('saved_count', 0)}")

    # Wave 2: restore checkpoint & source cursors from Neon and resume to target 1000
    print("3. Melanjutkan sesi dari checkpoint & cursor tersimpan di Neon PostgreSQL...")
    restored_cp = CheckpointState(
        job_id=job_id,
        last_batch_number=int(saved_job.get("last_batch_number") or cp.last_batch_number),
        saved_total=int(saved_job.get("saved_count") or cp.saved_total),
        news_total=int(saved_job.get("news_count") or cp.news_total),
        duplicate_total=int(saved_job.get("duplicate_count") or cp.duplicate_total),
        last_source_index=int(saved_job.get("last_source_index") or 0),
        source_cursors=dict(saved_job.get("source_cursors") or {}),
        checked_keywords=list(saved_job.get("checked_keywords") or keywords),
    )
    bm2 = BatchManager(repo=repo, source_manager=sm, max_workers=4)
    status2 = bm2.run_manual_loop(
        job_id=job_id,
        target_count=target,
        batch_size=250,
        keywords=keywords,
        categories=["NEWS"],
        checkpoint=restored_cp,
        should_continue=lambda: "RUN",
    )
    final_job = repo.get_job(job_id) or {}
    metrics = repo.get_news_dashboard_metrics()
    print("4. Hasil akhir Neon NEWS Verification:")
    print(json.dumps({
        "status": status2,
        "job": {
            "found": final_job.get("found_count", 0),
            "saved": final_job.get("saved_count", 0),
            "news": final_job.get("news_count", 0),
            "duplicate": final_job.get("duplicate_count", 0),
            "invalid": final_job.get("invalid_count", 0),
            "error": final_job.get("error_count", 0),
            "last_message": final_job.get("last_message", ""),
        },
        "dashboard_news_metrics": {
            k: v for k, v in metrics.items() if k != "news_per_source"
        },
        "top_sources": metrics["news_per_source"][:12],
    }, indent=2, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
