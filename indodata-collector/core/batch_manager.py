import time
from typing import Any, Callable
from collectors.source_manager import (
    SmartSourceScheduler,
    compute_adaptive_source_limit,
    interleave_sources_by_category,
)
from core.checkpoint import CheckpointState
from core.deduplication import MultiLayerDeduplicator
from core.progress import TargetProgress
from core.validation import validate_and_enrich_record


class BatchManager:
    """
    Fast Collection Engine BatchManager:
    - Parallel bounded fetching (3-5 concurrent sources)
    - Bulk 8-layer deduplication lookup + inverted-index title similarity
    - Single-transaction bulk PostgreSQL insert (ON CONFLICT DO NOTHING RETURNING)
    - Smart source rotation & permanent checkpoint persistence
    """

    def __init__(
        self,
        repo,
        source_manager,
        similarity_threshold: float = 0.64,
        max_execution_seconds: int = 480,
        max_workers: int = 4,
    ):
        self.repo = repo
        self.source_manager = source_manager
        self.deduplicator = MultiLayerDeduplicator(similarity_threshold=similarity_threshold)
        self.max_execution_seconds = max_execution_seconds
        self.max_workers = max(1, min(int(max_workers or 4), 5))

    def process_single_batch(
        self,
        job_id: str,
        target_count: int,
        batch_size: int,
        checkpoint: CheckpointState,
        raw_items: list[dict[str, Any]],
        source_name: str,
        filtered_count: int = 0,
    ) -> tuple[dict[str, int], CheckpointState]:
        t_db_start = time.monotonic()
        remaining_needed = max(0, target_count - checkpoint.saved_total)
        batch_number = checkpoint.last_batch_number + 1

        found_count = len(raw_items)
        invalid_count = 0
        validated_items: list[dict[str, Any]] = []

        for raw in raw_items:
            is_valid, enriched, _reason = validate_and_enrich_record(raw, job_id=job_id)
            if not is_valid:
                invalid_count += 1
                continue
            validated_items.append(enriched)

        unique_items, dup_tuples = self.deduplicator.check_batch_duplicates(validated_items, repo=self.repo)
        duplicate_count = len(dup_tuples)

        if len(unique_items) > remaining_needed:
            unique_items = unique_items[:remaining_needed]

        # Log batch duplicates in bulk when supported
        dup_log_entries = [
            {
                "job_id": job_id,
                "title": d_item["title"],
                "source_name": d_item["source_name"],
                "category": d_item["category"],
                "match_type": m_type,
                "matched_record_id": m_id,
                "similarity_score": sim_score,
                "original_url": d_item["original_url"],
            }
            for d_item, m_type, m_id, sim_score in dup_tuples
        ]
        if dup_log_entries:
            if hasattr(self.repo, "bulk_log_duplicates"):
                self.repo.bulk_log_duplicates(dup_log_entries)
            else:
                for entry in dup_log_entries:
                    self.repo.log_duplicate(**entry)

        # Bulk insert unique items in one transaction using ON CONFLICT DO NOTHING RETURNING
        saved_count = 0
        article_saved = 0
        journal_saved = 0
        news_saved = 0

        if unique_items:
            if hasattr(self.repo, "bulk_insert_collected_records"):
                persisted_rows = self.repo.bulk_insert_collected_records(unique_items)
                persisted_by_hash = {str(r["content_hash"]): int(r["id"]) for r in persisted_rows}
                conflict_logs: list[dict[str, Any]] = []
                for item in unique_items:
                    rec_id = persisted_by_hash.get(item["content_hash"])
                    if rec_id is None:
                        duplicate_count += 1
                        conflict_logs.append({
                            "job_id": job_id,
                            "title": item["title"],
                            "source_name": item["source_name"],
                            "category": item["category"],
                            "match_type": "DB_UNIQUE_CONSTRAINT",
                            "matched_record_id": None,
                            "similarity_score": 1.0,
                            "original_url": item["original_url"],
                        })
                    else:
                        self.deduplicator.register_saved(item, record_id=rec_id)
                        saved_count += 1
                        if item["category"] == "ARTICLE":
                            article_saved += 1
                        elif item["category"] == "JOURNAL":
                            journal_saved += 1
                        elif item["category"] == "NEWS":
                            news_saved += 1
                if conflict_logs:
                    if hasattr(self.repo, "bulk_log_duplicates"):
                        self.repo.bulk_log_duplicates(conflict_logs)
                    else:
                        for entry in conflict_logs:
                            self.repo.log_duplicate(**entry)
            else:
                for item in unique_items:
                    inserted_id = self.repo.insert_collected_record(item)
                    if inserted_id is None:
                        duplicate_count += 1
                        self.repo.log_duplicate(
                            job_id=job_id,
                            title=item["title"],
                            source_name=item["source_name"],
                            category=item["category"],
                            match_type="DB_UNIQUE_CONSTRAINT",
                            matched_record_id=None,
                            similarity_score=1.0,
                            original_url=item["original_url"],
                        )
                        continue
                    self.deduplicator.register_saved(item, record_id=inserted_id)
                    saved_count += 1
                    if item["category"] == "ARTICLE":
                        article_saved += 1
                    elif item["category"] == "JOURNAL":
                        journal_saved += 1
                    elif item["category"] == "NEWS":
                        news_saved += 1

        checkpoint.last_batch_number = batch_number
        checkpoint.saved_total += saved_count
        checkpoint.article_total += article_saved
        checkpoint.journal_total += journal_saved
        checkpoint.news_total += news_saved
        checkpoint.duplicate_total += duplicate_count
        checkpoint.invalid_total += invalid_count

        self.repo.save_batch_and_checkpoint(
            job_id=job_id,
            batch_number=batch_number,
            source_name=source_name,
            found_count=found_count,
            saved_count=saved_count,
            article_saved=article_saved,
            journal_saved=journal_saved,
            news_saved=news_saved,
            duplicate_count=duplicate_count,
            filtered_count=filtered_count,
            invalid_count=invalid_count,
            error_count=0,
            batch_status="COMPLETED",
            last_source_index=checkpoint.last_source_index,
            source_cursors=checkpoint.source_cursors,
            checked_keywords=checkpoint.checked_keywords,
        )
        self.repo.update_source_stats(
            source_name=source_name,
            found_delta=found_count,
            saved_delta=saved_count,
            dup_delta=duplicate_count,
            filtered_delta=filtered_count,
            last_cursor=checkpoint.source_cursors.get(source_name),
        )

        db_ms = round((time.monotonic() - t_db_start) * 1000.0, 2)
        stats = {
            "batch_number": batch_number,
            "found": found_count,
            "saved": saved_count,
            "duplicate": duplicate_count,
            "filtered": filtered_count,
            "invalid": invalid_count,
            "db_save_ms": db_ms,
        }
        return stats, checkpoint

    def run_manual_loop(
        self,
        job_id: str,
        target_count: int,
        batch_size: int,
        keywords: list[str],
        categories: list[str],
        checkpoint: CheckpointState,
        should_continue: Callable[[], str],
        on_batch_update: Callable[[TargetProgress, dict[str, Any]], None] | None = None,
        on_before_source: Callable[[dict[str, Any], int], None] | None = None,
    ) -> str:
        """
        Executes manual collection using bounded parallel fetching (3-5 sources),
        smart source rotation, bulk deduplication, bulk PostgreSQL inserts,
        and real-time performance monitor telemetry.
        """
        start_ts = time.monotonic()
        recent_rows = self.repo.get_recent_titles_for_similarity(limit=300)
        self.deduplicator.warm_recent_titles(recent_rows)

        raw_sources = [
            s for s in self.repo.list_sources(active_only=True)
            if s["category"] in categories
        ]
        sources = interleave_sources_by_category(raw_sources)
        if not sources:
            self.repo.update_job_status(job_id, "STOPPED", last_message="Tidak ada sumber aktif untuk kategori yang dipilih.")
            return "STOPPED"

        scheduler = SmartSourceScheduler(sources)
        exhausted_sources: set[str] = set()
        failed_sources: dict[str, str] = {}
        total_requests = 0
        total_source_ms = 0.0
        total_found = 0
        has_parallel_fetcher = hasattr(self.source_manager, "fetch_sources_parallel")

        while checkpoint.saved_total < target_count:
            control_state = should_continue()
            if control_state == "PAUSE":
                self.repo.update_job_status(job_id, "PAUSED", last_message="Dijeda oleh pengguna. Checkpoint tersimpan.")
                return "PAUSED"
            if control_state == "STOP":
                self.repo.update_job_status(job_id, "STOPPED", last_message="Dihentikan oleh pengguna.")
                return "STOPPED"

            if (time.monotonic() - start_ts) >= self.max_execution_seconds:
                self.repo.update_job_status(
                    job_id,
                    "PAUSED",
                    last_message="Batas waktu eksekusi sesi tercapai. Checkpoint disimpan; klik LANJUTKAN PENGAMBILAN secara manual.",
                )
                return "PAUSED"

            wave_sources = scheduler.pick_next_wave(
                max_concurrent=self.max_workers if has_parallel_fetcher else 1,
                exhausted_names=exhausted_sources,
            )
            if not wave_sources:
                rss_errors = [f"{k}: {v}" for k, v in failed_sources.items()]
                reason_summary = f" Gagal akses ({len(failed_sources)} sumber): {'; '.join(rss_errors[:4])}" if rss_errors else ""
                exhausted_ok = max(0, len(exhausted_sources) - len(failed_sources))
                self.repo.update_job_status(
                    job_id,
                    "STOPPED",
                    last_message=(
                        f"Seluruh sumber tersedia habis diperiksa ({exhausted_ok} selesai paginasi, {len(failed_sources)} gagal). "
                        f"Terkumpul {checkpoint.saved_total} data baru unik dari target {target_count}.{reason_summary}"
                    ),
                )
                return "STOPPED"

            next_batch_num = checkpoint.last_batch_number + 1
            if on_before_source:
                on_before_source(
                    {
                        "name": ", ".join(s["name"] for s in wave_sources),
                        "category": ", ".join(dict.fromkeys(s["category"] for s in wave_sources)),
                        "running_sources": len(wave_sources),
                        "active_sources": len(sources) - len(exhausted_sources),
                    },
                    next_batch_num,
                )

            remaining_target = max(1, target_count - checkpoint.saved_total)
            wave_budget = min(batch_size, max(len(wave_sources) * 20, remaining_target))
            limits = {
                s["name"]: compute_adaptive_source_limit(wave_budget, s, len(wave_sources))
                for s in wave_sources
            }

            if has_parallel_fetcher:
                outcomes = self.source_manager.fetch_sources_parallel(
                    sources=wave_sources,
                    keywords=keywords,
                    cursors=checkpoint.source_cursors,
                    limits=limits,
                    max_workers=self.max_workers,
                )
            else:
                # Fallback path for simple single-source mocks
                outcomes = []
                for s in wave_sources:
                    t0 = time.monotonic()
                    try:
                        items, nc, ex = self.source_manager.fetch_from_source(
                            source=s,
                            keywords=keywords,
                            cursor=checkpoint.source_cursors.get(s["name"], s.get("last_cursor") or ""),
                            limit=limits[s["name"]],
                        )
                        outcomes.append({
                            "source": s,
                            "items": items,
                            "next_cursor": nc,
                            "exhausted": ex,
                            "elapsed_ms": round((time.monotonic() - t0) * 1000.0, 2),
                            "error": None,
                        })
                    except Exception as exc:
                        outcomes.append({
                            "source": s,
                            "items": [],
                            "next_cursor": checkpoint.source_cursors.get(s["name"], ""),
                            "exhausted": True,
                            "elapsed_ms": round((time.monotonic() - t0) * 1000.0, 2),
                            "error": str(exc)[:500],
                        })

            for outcome in outcomes:
                src = outcome["source"]
                total_requests += 1
                total_source_ms += float(outcome["elapsed_ms"])
                checkpoint.last_source_index = (checkpoint.last_source_index + 1) % len(sources)

                if outcome["error"]:
                    err_msg = str(outcome["error"])
                    checkpoint.error_total += 1
                    failed_sources[src["name"]] = err_msg
                    exhausted_sources.add(src["name"])
                    scheduler.record_outcome(src["name"], 0, 0, 0, outcome["elapsed_ms"], True, True)
                    self.repo.log_error(job_id=job_id, source_name=src["name"], url=src["url"], error_message=err_msg)
                    self.repo.update_source_stats(source_name=src["name"], err_delta=1, last_error=err_msg)

                    if on_batch_update:
                        elapsed_s = max(0.01, time.monotonic() - start_ts)
                        prog = TargetProgress(
                            target=target_count,
                            saved_total=checkpoint.saved_total,
                            article_saved=checkpoint.article_total,
                            journal_saved=checkpoint.journal_total,
                            news_saved=checkpoint.news_total,
                            duplicate_total=checkpoint.duplicate_total,
                            invalid_total=checkpoint.invalid_total,
                            error_total=checkpoint.error_total,
                        )
                        on_batch_update(
                            prog,
                            {
                                "source": src["name"],
                                "category": src["category"],
                                "batch_number": checkpoint.last_batch_number + 1,
                                "found": 0,
                                "saved": 0,
                                "duplicate": 0,
                                "invalid": 0,
                                "error": 1,
                                "error_message": err_msg,
                                "active_sources": len(sources) - len(exhausted_sources),
                                "running_sources": len(wave_sources),
                                "request_count": total_requests,
                                "requests_per_min": round(total_requests / (elapsed_s / 60.0), 1),
                                "records_per_min": round(checkpoint.saved_total / (elapsed_s / 60.0), 1),
                                "avg_source_ms": round(total_source_ms / max(1, total_requests), 1),
                                "elapsed_seconds": round(elapsed_s, 1),
                                "total_found": total_found,
                            },
                        )
                    continue

                raw_items = outcome["items"]
                total_found += len(raw_items)
                checkpoint.source_cursors[src["name"]] = outcome["next_cursor"]
                if outcome["exhausted"]:
                    exhausted_sources.add(src["name"])

                stats, checkpoint = self.process_single_batch(
                    job_id=job_id,
                    target_count=target_count,
                    batch_size=batch_size,
                    checkpoint=checkpoint,
                    raw_items=raw_items,
                    source_name=src["name"],
                    filtered_count=int(outcome.get("filtered_count") or 0),
                )
                scheduler.record_outcome(
                    src["name"],
                    stats["found"],
                    stats["saved"],
                    stats["duplicate"],
                    outcome["elapsed_ms"],
                    bool(outcome["exhausted"]),
                    False,
                )

                if on_batch_update:
                    elapsed_s = max(0.01, time.monotonic() - start_ts)
                    prog = TargetProgress(
                        target=target_count,
                        saved_total=checkpoint.saved_total,
                        article_saved=checkpoint.article_total,
                        journal_saved=checkpoint.journal_total,
                        news_saved=checkpoint.news_total,
                        duplicate_total=checkpoint.duplicate_total,
                        invalid_total=checkpoint.invalid_total,
                        error_total=checkpoint.error_total,
                    )
                    on_batch_update(
                        prog,
                        {
                            "source": src["name"],
                            "category": src["category"],
                            "error": 0,
                            "active_sources": len(sources) - len(exhausted_sources),
                            "running_sources": len(wave_sources),
                            "request_count": total_requests,
                            "requests_per_min": round(total_requests / (elapsed_s / 60.0), 1),
                            "records_per_min": round(checkpoint.saved_total / (elapsed_s / 60.0), 1),
                            "avg_source_ms": round(total_source_ms / max(1, total_requests), 1),
                            "elapsed_seconds": round(elapsed_s, 1),
                            "total_found": total_found,
                            **stats,
                        },
                    )

        self.repo.update_job_status(job_id, "COMPLETED", last_message="Target pengambilan berhasil tercapai.")
        return "COMPLETED"
