import time
from typing import Any, Callable
from core.checkpoint import CheckpointState
from core.deduplication import MultiLayerDeduplicator
from core.progress import TargetProgress
from core.validation import validate_and_enrich_record


class BatchManager:
    """
    Processes manual collection batches with strict separation between:
    found, validated/saved (new only), duplicate, invalid, and failed.
    Never modifies previous batches if a later batch fails.
    """

    def __init__(
        self,
        repo,
        source_manager,
        similarity_threshold: float = 0.64,
        max_execution_seconds: int = 480,
    ):
        self.repo = repo
        self.source_manager = source_manager
        self.deduplicator = MultiLayerDeduplicator(similarity_threshold=similarity_threshold)
        self.max_execution_seconds = max_execution_seconds

    def process_single_batch(
        self,
        job_id: str,
        target_count: int,
        batch_size: int,
        checkpoint: CheckpointState,
        raw_items: list[dict[str, Any]],
        source_name: str,
    ) -> tuple[dict[str, int], CheckpointState]:
        remaining_needed = max(0, target_count - checkpoint.saved_total)
        batch_number = checkpoint.last_batch_number + 1

        found_count = len(raw_items)
        saved_count = 0
        article_saved = 0
        journal_saved = 0
        news_saved = 0
        duplicate_count = 0
        invalid_count = 0

        for raw in raw_items:
            if saved_count >= remaining_needed:
                break

            is_valid, enriched, _reason = validate_and_enrich_record(raw, job_id=job_id)
            if not is_valid:
                invalid_count += 1
                continue

            is_dup, match_type, matched_id, sim_score = self.deduplicator.check_duplicate(enriched, repo=self.repo)
            if is_dup:
                duplicate_count += 1
                self.repo.log_duplicate(
                    job_id=job_id,
                    title=enriched["title"],
                    source_name=enriched["source_name"],
                    category=enriched["category"],
                    match_type=match_type or "CONTENT_HASH",
                    matched_record_id=matched_id,
                    similarity_score=sim_score,
                    original_url=enriched["original_url"],
                )
                continue

            inserted_id = self.repo.insert_collected_record(enriched)
            if inserted_id is None:
                # Caught by PostgreSQL UNIQUE constraint ON CONFLICT DO NOTHING
                duplicate_count += 1
                self.repo.log_duplicate(
                    job_id=job_id,
                    title=enriched["title"],
                    source_name=enriched["source_name"],
                    category=enriched["category"],
                    match_type="DB_UNIQUE_CONSTRAINT",
                    matched_record_id=None,
                    similarity_score=1.0,
                    original_url=enriched["original_url"],
                )
                continue

            self.deduplicator.register_saved(enriched, record_id=inserted_id)
            saved_count += 1
            if enriched["category"] == "ARTICLE":
                article_saved += 1
            elif enriched["category"] == "JOURNAL":
                journal_saved += 1
            elif enriched["category"] == "NEWS":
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
            last_cursor=checkpoint.source_cursors.get(source_name),
        )

        stats = {
            "batch_number": batch_number,
            "found": found_count,
            "saved": saved_count,
            "duplicate": duplicate_count,
            "invalid": invalid_count,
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
    ) -> str:
        """
        Executes manual collection synchronously batch-by-batch while user keeps it active.
        Stops gracefully on target reached, sources exhausted, pause/stop signal, or hosting timeout budget.
        """
        start_ts = time.monotonic()
        recent_rows = self.repo.get_recent_titles_for_similarity(limit=300)
        self.deduplicator.warm_recent_titles(recent_rows)

        sources = [
            s for s in self.repo.list_sources(active_only=True)
            if s["category"] in categories
        ]
        if not sources:
            self.repo.update_job_status(job_id, "STOPPED", last_message="Tidak ada sumber aktif untuk kategori yang dipilih.")
            return "STOPPED"

        exhausted_sources: set[str] = set()
        idx = checkpoint.last_source_index % len(sources)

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

            if len(exhausted_sources) >= len(sources):
                self.repo.update_job_status(
                    job_id,
                    "STOPPED",
                    last_message=f"Seluruh sumber tersedia telah habis. Terkumpul {checkpoint.saved_total} dari target {target_count}.",
                )
                return "STOPPED"

            src = sources[idx]
            idx = (idx + 1) % len(sources)
            checkpoint.last_source_index = idx

            if src["name"] in exhausted_sources:
                continue

            cursor = checkpoint.source_cursors.get(src["name"], src.get("last_cursor") or "")
            try:
                raw_items, next_cursor, exhausted = self.source_manager.fetch_from_source(
                    source=src,
                    keywords=keywords,
                    cursor=cursor,
                    limit=min(batch_size, max(20, target_count - checkpoint.saved_total)),
                )
                checkpoint.source_cursors[src["name"]] = next_cursor
                if exhausted or not raw_items:
                    exhausted_sources.add(src["name"])

                stats, checkpoint = self.process_single_batch(
                    job_id=job_id,
                    target_count=target_count,
                    batch_size=batch_size,
                    checkpoint=checkpoint,
                    raw_items=raw_items,
                    source_name=src["name"],
                )
                if on_batch_update:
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
                    on_batch_update(prog, {"source": src["name"], **stats})
            except Exception as exc:
                checkpoint.error_total += 1
                exhausted_sources.add(src["name"])
                self.repo.log_error(job_id=job_id, source_name=src["name"], url=src["url"], error_message=str(exc))
                self.repo.update_source_stats(source_name=src["name"], err_delta=1, last_error=str(exc)[:500])

        self.repo.update_job_status(job_id, "COMPLETED", last_message="Target pengambilan berhasil tercapai.")
        return "COMPLETED"
