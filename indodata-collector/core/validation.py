from typing import Any
from config.settings import VALID_CATEGORIES
from utils.helpers import (
    build_title_date_key,
    compute_sha256,
    normalize_doi,
    normalize_title,
    normalize_url,
    normalize_whitespace,
    parse_date_iso,
)


def validate_and_enrich_record(raw: dict[str, Any], job_id: str | None = None) -> tuple[bool, dict[str, Any], str]:
    """
    Validate raw scraped record strictly before deduplication or persistence.
    Rejects fabricated, empty, or identity-less items honestly.
    """
    title = normalize_whitespace(raw.get("title"))
    if len(title) < 8:
        return False, {}, "Judul kosong atau terlalu pendek (< 8 karakter)."

    category = str(raw.get("category", "")).upper().strip()
    if category not in VALID_CATEGORIES:
        return False, {}, f"Kategori tidak valid: {category}"

    source_name = normalize_whitespace(raw.get("source_name"))
    if not source_name:
        return False, {}, "Nama sumber kosong."

    original_url = str(raw.get("original_url") or "").strip()
    canonical_url = str(raw.get("canonical_url") or original_url).strip()
    normalized_url = normalize_url(canonical_url or original_url)
    doi = normalize_doi(raw.get("doi"))
    guid = normalize_whitespace(raw.get("guid"))

    if not any([doi, normalized_url, guid]):
        return False, {}, "Identitas tidak cukup (DOI, URL valid, dan GUID kosong)."

    description = normalize_whitespace(raw.get("description"))[:4000]
    content = normalize_whitespace(raw.get("content") or description)[:20000]
    if not description and not content:
        return False, {}, "Deskripsi dan konten kosong."

    published_at = parse_date_iso(raw.get("published_at"))
    author = normalize_whitespace(raw.get("author"))[:300]
    language = normalize_whitespace(raw.get("language") or "en").lower()[:16] or "en"
    keywords = [normalize_whitespace(k) for k in (raw.get("keywords") or []) if normalize_whitespace(k)][:25]

    norm_title = normalize_title(title)
    title_date_key = build_title_date_key(title, published_at)
    hash_seed = f"{norm_title}|{normalize_whitespace(content)[:2000]}"
    content_hash = compute_sha256(hash_seed)

    enriched = {
        "job_id": job_id,
        "title": title[:500],
        "description": description,
        "content": content,
        "category": category,
        "source_name": source_name[:200],
        "original_url": original_url[:2000],
        "canonical_url": canonical_url[:2000],
        "normalized_url": normalized_url[:2000],
        "doi": doi[:256],
        "guid": guid[:500],
        "author": author,
        "published_at": published_at,
        "language": language,
        "keywords": keywords,
        "content_hash": content_hash,
        "title_date_key": title_date_key,
        "normalized_title": norm_title[:500],
    }
    return True, enriched, ""
