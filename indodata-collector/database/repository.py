import json
from typing import Any
from database.connection import db_transaction, HAS_PSYCOPG3


def _fetchall_dict(cur) -> list[dict[str, Any]]:
    rows = cur.fetchall()
    if not rows:
        return []
    if HAS_PSYCOPG3 or isinstance(rows[0], dict):
        return [dict(r) for r in rows]
    cols = [desc[0] for desc in cur.description]
    return [dict(zip(cols, r)) for r in rows]


def _fetchone_dict(cur) -> dict[str, Any] | None:
    row = cur.fetchone()
    if row is None:
        return None
    if HAS_PSYCOPG3 or isinstance(row, dict):
        return dict(row)
    cols = [desc[0] for desc in cur.description]
    return dict(zip(cols, row))


class DataRepository:
    def get_dashboard_metrics(self) -> dict[str, int]:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT
                        COUNT(*)::BIGINT AS total_saved,
                        COUNT(*) FILTER (WHERE category = 'ARTICLE')::BIGINT AS total_articles,
                        COUNT(*) FILTER (WHERE category = 'JOURNAL')::BIGINT AS total_journals,
                        COUNT(*) FILTER (WHERE category = 'NEWS')::BIGINT AS total_news
                    FROM collected_data;
                    """
                )
                counts = _fetchone_dict(cur) or {}
                cur.execute("SELECT COUNT(*)::BIGINT AS total_duplicates FROM duplicate_logs;")
                dup = _fetchone_dict(cur) or {}
                cur.execute(
                    """
                    SELECT
                        COUNT(*) FILTER (WHERE is_active = TRUE)::BIGINT AS active_sources,
                        COUNT(*) FILTER (WHERE error_count > 0)::BIGINT AS error_sources
                    FROM sources;
                    """
                )
                src = _fetchone_dict(cur) or {}
                cur.execute("SELECT COUNT(*)::BIGINT AS total_errors FROM scraping_errors;")
                err = _fetchone_dict(cur) or {}
                return {
                    "total_saved": int(counts.get("total_saved", 0)),
                    "total_articles": int(counts.get("total_articles", 0)),
                    "total_journals": int(counts.get("total_journals", 0)),
                    "total_news": int(counts.get("total_news", 0)),
                    "total_duplicates": int(dup.get("total_duplicates", 0)),
                    "active_sources": int(src.get("active_sources", 0)),
                    "error_sources": int(src.get("error_sources", 0)),
                    "total_errors": int(err.get("total_errors", 0)),
                }

    def get_news_dashboard_metrics(self) -> dict[str, Any]:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT COUNT(*)::BIGINT AS news_saved FROM collected_data WHERE category = 'NEWS';")
                saved_row = _fetchone_dict(cur) or {}

                cur.execute("SELECT COUNT(*)::BIGINT AS news_duplicates FROM duplicate_logs WHERE category = 'NEWS';")
                dup_row = _fetchone_dict(cur) or {}

                cur.execute(
                    """
                    SELECT
                        COALESCE(SUM(found_count), 0)::BIGINT AS news_found,
                        COALESCE(SUM(filtered_count), 0)::BIGINT AS news_filtered_out,
                        COALESCE(SUM(error_count), 0)::BIGINT AS news_source_errors,
                        COUNT(*) FILTER (WHERE is_active = TRUE)::BIGINT AS news_active_sources,
                        COUNT(*) FILTER (WHERE error_count > 0)::BIGINT AS news_error_sources
                    FROM sources
                    WHERE category = 'NEWS';
                    """
                )
                src_agg = _fetchone_dict(cur) or {}

                cur.execute(
                    """
                    SELECT
                        COUNT(cb.id)::BIGINT AS news_pages_processed,
                        COUNT(cb.id) FILTER (WHERE cb.status <> 'FAILED')::BIGINT AS news_feeds_succeeded,
                        COUNT(cb.id) FILTER (WHERE cb.status = 'FAILED')::BIGINT AS news_feeds_failed,
                        COALESCE(SUM(cb.invalid_count + cb.error_count), 0)::BIGINT AS news_batch_failed,
                        COALESCE(SUM(cb.filtered_count), 0)::BIGINT AS news_batch_filtered
                    FROM collection_batches cb
                    JOIN sources s ON s.name = cb.source_name
                    WHERE s.category = 'NEWS';
                    """
                )
                batch_agg = _fetchone_dict(cur) or {}

                cur.execute(
                    """
                    SELECT COALESCE(news_count, 0)::BIGINT AS session_news_saved
                    FROM collection_jobs
                    WHERE categories::text LIKE '%%NEWS%%' OR news_count > 0
                    ORDER BY created_at DESC
                    LIMIT 1;
                    """
                )
                job_row = _fetchone_dict(cur) or {}

                cur.execute(
                    """
                    SELECT
                        name, source_type, is_active, found_count, saved_count,
                        duplicate_count, filtered_count, error_count, last_cursor, last_error, last_checked_at
                    FROM sources
                    WHERE category = 'NEWS'
                    ORDER BY saved_count DESC, found_count DESC, id ASC;
                    """
                )
                per_source = _fetchall_dict(cur)

                news_failed = int(batch_agg.get("news_batch_failed", 0)) or int(src_agg.get("news_source_errors", 0))
                news_filtered_out = max(
                    int(src_agg.get("news_filtered_out", 0)),
                    int(batch_agg.get("news_batch_filtered", 0)),
                )
                return {
                    "news_found": int(src_agg.get("news_found", 0)),
                    "news_saved": int(saved_row.get("news_saved", 0)),
                    "session_news_saved": int(job_row.get("session_news_saved", 0)),
                    "news_duplicates": int(dup_row.get("news_duplicates", 0)),
                    "news_filtered_out": news_filtered_out,
                    "news_failed": news_failed,
                    "news_feeds_succeeded": int(batch_agg.get("news_feeds_succeeded", 0)),
                    "news_feeds_failed": int(batch_agg.get("news_feeds_failed", 0)),
                    "news_active_sources": int(src_agg.get("news_active_sources", 0)),
                    "news_error_sources": int(src_agg.get("news_error_sources", 0)),
                    "news_pages_processed": int(batch_agg.get("news_pages_processed", 0)),
                    "news_per_source": per_source,
                }

    def list_sources(self, active_only: bool = False) -> list[dict[str, Any]]:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                query = "SELECT * FROM sources"
                if active_only:
                    query += " WHERE is_active = TRUE"
                query += " ORDER BY id ASC;"
                cur.execute(query)
                return _fetchall_dict(cur)

    def upsert_source(self, name: str, category: str, source_type: str, url: str, is_active: bool = True) -> None:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO sources (name, category, source_type, url, is_active)
                    VALUES (%s, %s, %s, %s, %s)
                    ON CONFLICT (name) DO UPDATE SET
                        category = EXCLUDED.category,
                        source_type = EXCLUDED.source_type,
                        url = EXCLUDED.url,
                        is_active = EXCLUDED.is_active,
                        updated_at = NOW();
                    """,
                    (name, category, source_type, url, is_active),
                )

    def update_source_stats(
        self,
        source_name: str,
        found_delta: int = 0,
        saved_delta: int = 0,
        dup_delta: int = 0,
        filtered_delta: int = 0,
        err_delta: int = 0,
        last_cursor: str | None = None,
        last_error: str | None = None,
    ) -> None:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE sources
                    SET found_count = found_count + %s,
                        saved_count = saved_count + %s,
                        duplicate_count = duplicate_count + %s,
                        filtered_count = filtered_count + %s,
                        error_count = error_count + %s,
                        last_cursor = COALESCE(%s, last_cursor),
                        last_error = COALESCE(%s, last_error),
                        last_checked_at = NOW(),
                        updated_at = NOW()
                    WHERE name = %s;
                    """,
                    (found_delta, saved_delta, dup_delta, filtered_delta, err_delta, last_cursor, last_error, source_name),
                )

    def toggle_source(self, source_id: int, is_active: bool) -> None:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE sources SET is_active = %s, updated_at = NOW() WHERE id = %s;",
                    (is_active, source_id),
                )

    def find_existing_duplicate(self, item: dict[str, Any]) -> tuple[str | None, int | None]:
        """Check database for exact multi-layer duplicates before inserting."""
        matches = self.bulk_find_existing_duplicates([item])
        return matches.get(0, (None, None))

    def bulk_find_existing_duplicates(self, items: list[dict[str, Any]]) -> dict[int, tuple[str, int]]:
        """
        Batch-check database indexes across DOI, URLs, GUID, title_date_key, and content_hash
        using at most 7 indexed ANY(%s) queries on one pooled connection instead of N*7 queries.
        """
        if not items:
            return {}

        col_specs = [
            ("DOI", "doi", "doi"),
            ("ORIGINAL_URL", "original_url", "original_url"),
            ("CANONICAL_URL", "canonical_url", "canonical_url"),
            ("NORMALIZED_URL", "normalized_url", "normalized_url"),
            ("GUID", "guid", "guid"),
            ("TITLE_DATE", "title_date_key", "title_date_key"),
            ("CONTENT_HASH", "content_hash", "content_hash"),
        ]

        lookup_maps: dict[str, dict[str, int]] = {}
        with db_transaction() as conn:
            with conn.cursor() as cur:
                for match_type, col, key in col_specs:
                    vals = list({str(it.get(key)) for it in items if it.get(key)})
                    if not vals:
                        continue
                    cur.execute(f"SELECT id, {col} AS val FROM collected_data WHERE {col} = ANY(%s);", (vals,))
                    col_map: dict[str, int] = {}
                    for row in _fetchall_dict(cur):
                        if row.get("val"):
                            col_map[str(row["val"])] = int(row["id"])
                    if col_map:
                        lookup_maps[match_type] = col_map

        results: dict[int, tuple[str, int]] = {}
        for idx, it in enumerate(items):
            for match_type, _col, key in col_specs:
                val = it.get(key)
                if val and match_type in lookup_maps and str(val) in lookup_maps[match_type]:
                    results[idx] = (match_type, lookup_maps[match_type][str(val)])
                    break
        return results

    def get_recent_titles_for_similarity(self, category: str | None = None, limit: int = 300) -> list[dict[str, Any]]:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                if category:
                    cur.execute(
                        "SELECT id, title, normalized_title, published_at FROM collected_data WHERE category = %s ORDER BY id DESC LIMIT %s;",
                        (category, limit),
                    )
                else:
                    cur.execute(
                        "SELECT id, title, normalized_title, published_at FROM collected_data ORDER BY id DESC LIMIT %s;",
                        (limit,),
                    )
                return _fetchall_dict(cur)

    def insert_collected_record(self, item: dict[str, Any]) -> int | None:
        """Insert a validated record idempotently using ON CONFLICT DO NOTHING."""
        inserted = self.bulk_insert_collected_records([item])
        return int(inserted[0]["id"]) if inserted else None

    def bulk_insert_collected_records(self, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """
        Bulk-insert validated records in a single Neon PostgreSQL transaction using
        ON CONFLICT DO NOTHING RETURNING id, content_hash.
        Returns only the rows actually persisted.
        """
        if not items:
            return []

        rows_params = [
            (
                item.get("job_id"),
                item["title"],
                item.get("description", ""),
                item.get("content", ""),
                item["category"],
                item["source_name"],
                item.get("original_url") or None,
                item.get("canonical_url") or None,
                item.get("normalized_url") or None,
                item.get("doi") or None,
                item.get("guid") or None,
                item.get("author", ""),
                item.get("published_at", ""),
                item.get("language", "en"),
                json.dumps(item.get("keywords", [])),
                item["content_hash"],
                item["title_date_key"],
                item.get("normalized_title", ""),
            )
            for item in items
        ]

        insert_sql = """
            INSERT INTO collected_data (
                job_id, title, description, content, category, source_name,
                original_url, canonical_url, normalized_url, doi, guid,
                author, published_at, language, keywords, content_hash,
                title_date_key, normalized_title
            )
            VALUES (
                %s, %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s,
                %s, %s, %s, %s::jsonb, %s,
                %s, %s
            )
            ON CONFLICT DO NOTHING
            RETURNING id, content_hash;
        """

        persisted: list[dict[str, Any]] = []
        with db_transaction() as conn:
            with conn.cursor() as cur:
                if HAS_PSYCOPG3:
                    cur.executemany(insert_sql, rows_params, returning=True)
                    while True:
                        res_rows = _fetchall_dict(cur)
                        persisted.extend(res_rows)
                        if not cur.nextset():
                            break
                else:
                    import psycopg2.extras
                    bulk_sql_v2 = """
                        INSERT INTO collected_data (
                            job_id, title, description, content, category, source_name,
                            original_url, canonical_url, normalized_url, doi, guid,
                            author, published_at, language, keywords, content_hash,
                            title_date_key, normalized_title
                        )
                        VALUES %s
                        ON CONFLICT DO NOTHING
                        RETURNING id, content_hash;
                    """
                    res_rows = psycopg2.extras.execute_values(
                        cur,
                        bulk_sql_v2,
                        rows_params,
                        template="(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s)",
                        fetch=True,
                    )
                    for r in res_rows:
                        persisted.append({"id": int(r[0]), "content_hash": str(r[1])})
        return persisted

    def log_duplicate(
        self,
        job_id: str | None,
        title: str,
        source_name: str,
        category: str,
        match_type: str,
        matched_record_id: int | None,
        similarity_score: float,
        original_url: str = "",
    ) -> None:
        self.bulk_log_duplicates([{
            "job_id": job_id,
            "title": title,
            "source_name": source_name,
            "category": category,
            "match_type": match_type,
            "matched_record_id": matched_record_id,
            "similarity_score": similarity_score,
            "original_url": original_url,
        }])

    def bulk_log_duplicates(self, entries: list[dict[str, Any]]) -> None:
        if not entries:
            return
        rows_params = [
            (
                e.get("job_id"),
                str(e.get("title", ""))[:500],
                str(e.get("source_name", "")),
                str(e.get("category", "ARTICLE")),
                str(e.get("match_type", "CONTENT_HASH")),
                e.get("matched_record_id"),
                float(e.get("similarity_score", 1.0)),
                str(e.get("original_url", ""))[:2000],
            )
            for e in entries
        ]
        sql = """
            INSERT INTO duplicate_logs (
                job_id, title, source_name, category, match_type,
                matched_record_id, similarity_score, original_url
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s);
        """
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.executemany(sql, rows_params)

    def log_error(self, job_id: str | None, source_name: str, url: str, error_message: str, status_code: int = 0) -> None:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO scraping_errors (job_id, source_name, url, error_message, status_code)
                    VALUES (%s, %s, %s, %s, %s);
                    """,
                    (job_id, source_name, url[:2000], error_message[:2000], status_code),
                )

    def create_job(self, job_id: str, target_count: int, batch_size: int, keywords: list[str], categories: list[str]) -> None:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO collection_jobs (id, target_count, batch_size, keywords, categories, status)
                    VALUES (%s, %s, %s, %s::jsonb, %s::jsonb, 'RUNNING');
                    """,
                    (job_id, target_count, batch_size, json.dumps(keywords), json.dumps(categories)),
                )
                cur.execute(
                    """
                    INSERT INTO collection_checkpoints (job_id)
                    VALUES (%s)
                    ON CONFLICT (job_id) DO NOTHING;
                    """,
                    (job_id,),
                )

    def update_job_status(self, job_id: str, status: str, active_source_name: str = "", last_message: str = "") -> None:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE collection_jobs
                    SET status = %s,
                        active_source_name = COALESCE(NULLIF(%s, ''), active_source_name),
                        last_message = COALESCE(NULLIF(%s, ''), last_message),
                        updated_at = NOW()
                    WHERE id = %s;
                    """,
                    (status, active_source_name, last_message, job_id),
                )

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT * FROM collection_jobs WHERE id = %s;", (job_id,))
                return _fetchone_dict(cur)

    def list_jobs(self, limit: int = 50) -> list[dict[str, Any]]:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT * FROM collection_jobs ORDER BY created_at DESC LIMIT %s;", (limit,))
                return _fetchall_dict(cur)

    def get_latest_resumable_job(self) -> dict[str, Any] | None:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT j.*, c.last_batch_number, c.last_source_index, c.source_cursors, c.checked_keywords
                    FROM collection_jobs j
                    LEFT JOIN collection_checkpoints c ON c.job_id = j.id
                    WHERE j.status IN ('PAUSED', 'RUNNING', 'FAILED')
                    ORDER BY j.updated_at DESC
                    LIMIT 1;
                    """
                )
                return _fetchone_dict(cur)

    def save_batch_and_checkpoint(
        self,
        job_id: str,
        batch_number: int,
        source_name: str,
        found_count: int,
        saved_count: int,
        article_saved: int,
        journal_saved: int,
        news_saved: int,
        duplicate_count: int,
        invalid_count: int,
        error_count: int,
        batch_status: str,
        last_source_index: int,
        source_cursors: dict[str, str],
        checked_keywords: list[str],
        filtered_count: int = 0,
    ) -> None:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO collection_batches (
                        job_id, batch_number, source_name, found_count, saved_count,
                        duplicate_count, filtered_count, invalid_count, error_count, status
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (job_id, batch_number) DO NOTHING;
                    """,
                    (job_id, batch_number, source_name, found_count, saved_count, duplicate_count, filtered_count, invalid_count, error_count, batch_status),
                )
                cur.execute(
                    """
                    UPDATE collection_jobs
                    SET found_count = found_count + %s,
                        saved_count = saved_count + %s,
                        article_count = article_count + %s,
                        journal_count = journal_count + %s,
                        news_count = news_count + %s,
                        duplicate_count = duplicate_count + %s,
                        filtered_count = filtered_count + %s,
                        invalid_count = invalid_count + %s,
                        error_count = error_count + %s,
                        active_source_name = %s,
                        updated_at = NOW()
                    WHERE id = %s;
                    """,
                    (
                        found_count, saved_count, article_saved, journal_saved, news_saved,
                        duplicate_count, filtered_count, invalid_count, error_count, source_name, job_id,
                    ),
                )
                cur.execute(
                    """
                    UPDATE collection_checkpoints
                    SET last_batch_number = %s,
                        saved_total = saved_total + %s,
                        article_total = article_total + %s,
                        journal_total = journal_total + %s,
                        news_total = news_total + %s,
                        duplicate_total = duplicate_total + %s,
                        invalid_total = invalid_total + %s,
                        error_total = error_total + %s,
                        last_source_index = %s,
                        source_cursors = %s::jsonb,
                        checked_keywords = %s::jsonb,
                        updated_at = NOW()
                    WHERE job_id = %s;
                    """,
                    (
                        batch_number, saved_count, article_saved, journal_saved, news_saved,
                        duplicate_count, invalid_count, error_count, last_source_index,
                        json.dumps(source_cursors), json.dumps(checked_keywords), job_id,
                    ),
                )

    def query_collected_data(
        self,
        search_title: str = "",
        search_keyword: str = "",
        category: str = "ALL",
        source_name: str = "ALL",
        language: str = "ALL",
        date_from: str = "",
        date_to: str = "",
        limit: int = 25,
        offset: int = 0,
    ) -> tuple[list[dict[str, Any]], int]:
        where_clauses: list[str] = []
        params: list[Any] = []

        if search_title:
            where_clauses.append("title ILIKE %s")
            params.append(f"%{search_title}%")
        if search_keyword:
            where_clauses.append("(title ILIKE %s OR description ILIKE %s OR keywords::text ILIKE %s)")
            kw_pat = f"%{search_keyword}%"
            params.extend([kw_pat, kw_pat, kw_pat])
        if category and category != "ALL":
            where_clauses.append("category = %s")
            params.append(category)
        if source_name and source_name != "ALL":
            where_clauses.append("source_name = %s")
            params.append(source_name)
        if language and language != "ALL":
            where_clauses.append("language = %s")
            params.append(language)
        if date_from:
            where_clauses.append("published_at >= %s")
            params.append(date_from)
        if date_to:
            where_clauses.append("published_at <= %s")
            params.append(date_to)

        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute(f"SELECT COUNT(*)::BIGINT AS total FROM collected_data {where_sql};", params)
                total = int((_fetchone_dict(cur) or {}).get("total", 0))
                cur.execute(
                    f"""
                    SELECT id, title, description, category, source_name, original_url,
                           doi, author, published_at, collected_at, language, keywords
                    FROM collected_data
                    {where_sql}
                    ORDER BY id DESC
                    LIMIT %s OFFSET %s;
                    """,
                    [*params, limit, offset],
                )
                rows = _fetchall_dict(cur)
        return rows, total

    def stream_collected_data_batches(
        self,
        category: str = "ALL",
        source_name: str = "ALL",
        date_from: str = "",
        date_to: str = "",
        chunk_size: int = 1000,
    ):
        """Keyset-paginated generator for memory-safe large exports."""
        last_id = 0
        while True:
            where_clauses = ["id > %s"]
            params: list[Any] = [last_id]
            if category and category != "ALL":
                where_clauses.append("category = %s")
                params.append(category)
            if source_name and source_name != "ALL":
                where_clauses.append("source_name = %s")
                params.append(source_name)
            if date_from:
                where_clauses.append("published_at >= %s")
                params.append(date_from)
            if date_to:
                where_clauses.append("published_at <= %s")
                params.append(date_to)

            where_sql = " AND ".join(where_clauses)
            with db_transaction() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        f"""
                        SELECT id, title, description, content, category, source_name,
                               original_url, canonical_url, doi, guid, author,
                               published_at, collected_at, language, keywords, content_hash
                        FROM collected_data
                        WHERE {where_sql}
                        ORDER BY id ASC
                        LIMIT %s;
                        """,
                        [*params, chunk_size],
                    )
                    batch = _fetchall_dict(cur)
            if not batch:
                break
            yield batch
            last_id = int(batch[-1]["id"])

    def record_search_history(self, base_keyword: str, expanded_keywords: list[str], found_delta: int, saved_delta: int) -> None:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO search_history (base_keyword, expanded_keywords, total_found, total_saved, last_searched_at)
                    VALUES (%s, %s::jsonb, %s, %s, NOW())
                    ON CONFLICT (base_keyword) DO UPDATE SET
                        expanded_keywords = EXCLUDED.expanded_keywords,
                        total_found = search_history.total_found + EXCLUDED.total_found,
                        total_saved = search_history.total_saved + EXCLUDED.total_saved,
                        last_searched_at = NOW();
                    """,
                    (base_keyword.strip().lower(), json.dumps(expanded_keywords), found_delta, saved_delta),
                )

    def list_error_logs(self, limit: int = 100) -> list[dict[str, Any]]:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT * FROM scraping_errors ORDER BY created_at DESC LIMIT %s;", (limit,))
                return _fetchall_dict(cur)

    def list_duplicate_logs(self, limit: int = 100) -> list[dict[str, Any]]:
        with db_transaction() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT * FROM duplicate_logs ORDER BY created_at DESC LIMIT %s;", (limit,))
                return _fetchall_dict(cur)
