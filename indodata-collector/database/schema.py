SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS collected_data (
    id BIGSERIAL PRIMARY KEY,
    job_id TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL CHECK (category IN ('ARTICLE', 'JOURNAL', 'NEWS')),
    source_name TEXT NOT NULL,
    original_url TEXT,
    canonical_url TEXT,
    normalized_url TEXT,
    doi TEXT,
    guid TEXT,
    author TEXT NOT NULL DEFAULT '',
    published_at TEXT NOT NULL DEFAULT '',
    collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    language TEXT NOT NULL DEFAULT 'en',
    keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
    content_hash TEXT NOT NULL,
    title_date_key TEXT NOT NULL,
    normalized_title TEXT NOT NULL DEFAULT '',
    CONSTRAINT uq_collected_doi UNIQUE (doi),
    CONSTRAINT uq_collected_original_url UNIQUE (original_url),
    CONSTRAINT uq_collected_canonical_url UNIQUE (canonical_url),
    CONSTRAINT uq_collected_normalized_url UNIQUE (normalized_url),
    CONSTRAINT uq_collected_guid UNIQUE (guid),
    CONSTRAINT uq_collected_title_date_key UNIQUE (title_date_key),
    CONSTRAINT uq_collected_content_hash UNIQUE (content_hash)
);

CREATE INDEX IF NOT EXISTS idx_collected_category ON collected_data (category);
CREATE INDEX IF NOT EXISTS idx_collected_source ON collected_data (source_name);
CREATE INDEX IF NOT EXISTS idx_collected_language ON collected_data (language);
CREATE INDEX IF NOT EXISTS idx_collected_collected_at ON collected_data (collected_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_collected_published_at ON collected_data (published_at);
CREATE INDEX IF NOT EXISTS idx_collected_normalized_title ON collected_data (normalized_title);
CREATE INDEX IF NOT EXISTS idx_collected_keywords_gin ON collected_data USING GIN (keywords);

CREATE TABLE IF NOT EXISTS sources (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL CHECK (category IN ('ARTICLE', 'JOURNAL', 'NEWS')),
    source_type TEXT NOT NULL CHECK (source_type IN ('API', 'RSS', 'SITEMAP', 'ARCHIVE')),
    url TEXT NOT NULL UNIQUE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    found_count BIGINT NOT NULL DEFAULT 0,
    saved_count BIGINT NOT NULL DEFAULT 0,
    duplicate_count BIGINT NOT NULL DEFAULT 0,
    filtered_count BIGINT NOT NULL DEFAULT 0,
    error_count BIGINT NOT NULL DEFAULT 0,
    last_cursor TEXT NOT NULL DEFAULT '',
    last_error TEXT NOT NULL DEFAULT '',
    last_checked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS collection_jobs (
    id TEXT PRIMARY KEY,
    target_count BIGINT NOT NULL,
    batch_size INTEGER NOT NULL,
    keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
    categories JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL CHECK (status IN ('IDLE', 'RUNNING', 'PAUSED', 'STOPPED', 'COMPLETED', 'FAILED')),
    found_count BIGINT NOT NULL DEFAULT 0,
    saved_count BIGINT NOT NULL DEFAULT 0,
    article_count BIGINT NOT NULL DEFAULT 0,
    journal_count BIGINT NOT NULL DEFAULT 0,
    news_count BIGINT NOT NULL DEFAULT 0,
    duplicate_count BIGINT NOT NULL DEFAULT 0,
    filtered_count BIGINT NOT NULL DEFAULT 0,
    invalid_count BIGINT NOT NULL DEFAULT 0,
    error_count BIGINT NOT NULL DEFAULT 0,
    active_source_name TEXT NOT NULL DEFAULT '',
    last_message TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS collection_batches (
    id BIGSERIAL PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES collection_jobs(id) ON DELETE CASCADE,
    batch_number INTEGER NOT NULL,
    source_name TEXT NOT NULL,
    found_count INTEGER NOT NULL DEFAULT 0,
    saved_count INTEGER NOT NULL DEFAULT 0,
    duplicate_count INTEGER NOT NULL DEFAULT 0,
    filtered_count INTEGER NOT NULL DEFAULT 0,
    invalid_count INTEGER NOT NULL DEFAULT 0,
    error_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('COMPLETED', 'FAILED', 'PARTIAL')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_job_batch UNIQUE (job_id, batch_number)
);

CREATE TABLE IF NOT EXISTS collection_checkpoints (
    job_id TEXT PRIMARY KEY REFERENCES collection_jobs(id) ON DELETE CASCADE,
    last_batch_number INTEGER NOT NULL DEFAULT 0,
    saved_total BIGINT NOT NULL DEFAULT 0,
    article_total BIGINT NOT NULL DEFAULT 0,
    journal_total BIGINT NOT NULL DEFAULT 0,
    news_total BIGINT NOT NULL DEFAULT 0,
    duplicate_total BIGINT NOT NULL DEFAULT 0,
    invalid_total BIGINT NOT NULL DEFAULT 0,
    error_total BIGINT NOT NULL DEFAULT 0,
    last_source_index INTEGER NOT NULL DEFAULT 0,
    source_cursors JSONB NOT NULL DEFAULT '{}'::jsonb,
    checked_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS duplicate_logs (
    id BIGSERIAL PRIMARY KEY,
    job_id TEXT,
    title TEXT NOT NULL,
    source_name TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('ARTICLE', 'JOURNAL', 'NEWS')),
    match_type TEXT NOT NULL,
    matched_record_id BIGINT,
    similarity_score REAL NOT NULL DEFAULT 1.0,
    original_url TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dup_logs_created ON duplicate_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS scraping_errors (
    id BIGSERIAL PRIMARY KEY,
    job_id TEXT,
    source_name TEXT NOT NULL,
    url TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL,
    status_code INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scraping_errors_created ON scraping_errors (created_at DESC);

CREATE TABLE IF NOT EXISTS search_history (
    id BIGSERIAL PRIMARY KEY,
    base_keyword TEXT NOT NULL UNIQUE,
    expanded_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
    total_found BIGINT NOT NULL DEFAULT 0,
    total_saved BIGINT NOT NULL DEFAULT 0,
    last_searched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
"""
