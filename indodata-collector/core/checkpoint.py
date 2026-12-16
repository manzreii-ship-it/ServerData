from dataclasses import dataclass, field
from typing import Any


@dataclass
class CheckpointState:
    job_id: str
    last_batch_number: int = 0
    saved_total: int = 0
    article_total: int = 0
    journal_total: int = 0
    news_total: int = 0
    duplicate_total: int = 0
    invalid_total: int = 0
    error_total: int = 0
    last_source_index: int = 0
    source_cursors: dict[str, str] = field(default_factory=dict)
    checked_keywords: list[str] = field(default_factory=list)

    @classmethod
    def from_db_row(cls, row: dict[str, Any]) -> "CheckpointState":
        return cls(
            job_id=str(row["id"] if "id" in row else row["job_id"]),
            last_batch_number=int(row.get("last_batch_number") or 0),
            saved_total=int(row.get("saved_count") or row.get("saved_total") or 0),
            article_total=int(row.get("article_count") or row.get("article_total") or 0),
            journal_total=int(row.get("journal_count") or row.get("journal_total") or 0),
            news_total=int(row.get("news_count") or row.get("news_total") or 0),
            duplicate_total=int(row.get("duplicate_count") or row.get("duplicate_total") or 0),
            invalid_total=int(row.get("invalid_count") or row.get("invalid_total") or 0),
            error_total=int(row.get("error_count") or row.get("error_total") or 0),
            last_source_index=int(row.get("last_source_index") or 0),
            source_cursors=dict(row.get("source_cursors") or {}),
            checked_keywords=list(row.get("checked_keywords") or []),
        )
