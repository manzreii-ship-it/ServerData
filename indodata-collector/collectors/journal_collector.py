import json
from typing import Any
try:
    import requests
except ImportError:
    requests = None  # type: ignore[assignment]
from config.settings import DEFAULT_SETTINGS
from collectors.rss_collector import fetch_rss_paginated
from utils.helpers import normalize_whitespace


def _reconstruct_openalex_abstract(inverted_index: dict[str, list[int]] | None) -> str:
    if not inverted_index:
        return ""
    words: dict[int, str] = {}
    for word, positions in inverted_index.items():
        for pos in positions:
            words[pos] = word
    return " ".join(words[i] for i in sorted(words))


def _parse_api_cursor(cursor: str) -> tuple[int, int]:
    if cursor.startswith("{"):
        try:
            d = json.loads(cursor)
            return int(d.get("kw_idx", 0)), int(d.get("offset", 0))
        except Exception:
            pass
    if cursor.isdigit():
        return 0, int(cursor)
    return 0, 0


def fetch_journals(
    source: dict[str, Any],
    keywords: list[str],
    cursor: str = "",
    limit: int = 50,
    timeout: int = 15,
) -> tuple[list[dict[str, Any]], str, bool]:
    source_type = source["source_type"]
    url = source["url"]
    name = source["name"]

    if source_type == "RSS":
        return fetch_rss_paginated(url, name, "JOURNAL", keywords=keywords, cursor=cursor, limit=limit, timeout=timeout)

    headers = {"User-Agent": DEFAULT_SETTINGS["user_agent"]}
    kw_list = [k.strip() for k in keywords if k.strip() and k.strip() != "*"] or ["science"]
    kw_idx, offset = _parse_api_cursor(cursor)
    if kw_idx >= len(kw_list):
        kw_idx = 0
    query = kw_list[kw_idx]
    req_limit = max(1, min(int(limit or 50), 100))
    results: list[dict[str, Any]] = []

    if "crossref.org" in url:
        params = {"query": query, "rows": req_limit, "offset": offset}
        resp = requests.get(url, params=params, headers=headers, timeout=timeout)
        resp.raise_for_status()
        items = resp.json().get("message", {}).get("items", [])
        for row in items:
            titles = row.get("title") or []
            title = normalize_whitespace(titles[0] if titles else "")
            if not title:
                continue
            doi = row.get("DOI") or ""
            item_url = row.get("URL") or (f"https://doi.org/{doi}" if doi else "")
            authors = [
                normalize_whitespace(f"{a.get('given', '')} {a.get('family', '')}")
                for a in (row.get("author") or [])[:5]
            ]
            date_parts = (row.get("issued") or {}).get("date-parts") or [[]]
            pub_date = "-".join(str(p).zfill(2) for p in date_parts[0][:3]) if date_parts[0] else ""
            abstract = normalize_whitespace(row.get("abstract") or f"Crossref scholarly work: {title}")
            results.append({
                "title": title,
                "description": abstract[:1500],
                "content": abstract,
                "category": "JOURNAL",
                "source_name": name,
                "original_url": item_url,
                "canonical_url": item_url,
                "doi": doi,
                "guid": doi or item_url,
                "author": ", ".join(a for a in authors if a),
                "published_at": pub_date,
                "language": str(row.get("language") or "en")[:10],
                "keywords": (row.get("subject") or [query])[:10],
            })
        if len(items) < req_limit:
            next_kw = kw_idx + 1
            exhausted = next_kw >= len(kw_list)
            return results, json.dumps({"kw_idx": 0 if exhausted else next_kw, "offset": 0}), exhausted
        return results, json.dumps({"kw_idx": kw_idx, "offset": offset + len(items)}), False

    if "openalex.org" in url:
        page = max(1, offset) if offset >= 1 else 1
        params = {"search": query, "per-page": req_limit, "page": page}
        resp = requests.get(url, params=params, headers=headers, timeout=timeout)
        resp.raise_for_status()
        items = resp.json().get("results", [])
        for row in items:
            title = normalize_whitespace(row.get("title"))
            if not title:
                continue
            doi = (row.get("doi") or "").replace("https://doi.org/", "")
            item_url = row.get("doi") or row.get("id") or ""
            abstract = _reconstruct_openalex_abstract(row.get("abstract_inverted_index")) or f"OpenAlex indexed publication: {title}"
            authors = [
                normalize_whitespace((a.get("author") or {}).get("display_name"))
                for a in (row.get("authorships") or [])[:5]
            ]
            results.append({
                "title": title,
                "description": abstract[:1500],
                "content": abstract,
                "category": "JOURNAL",
                "source_name": name,
                "original_url": item_url,
                "canonical_url": item_url,
                "doi": doi,
                "guid": row.get("id") or doi,
                "author": ", ".join(a for a in authors if a),
                "published_at": str(row.get("publication_date") or row.get("publication_year") or ""),
                "language": str(row.get("language") or "en")[:10],
                "keywords": [c.get("display_name", "") for c in (row.get("concepts") or [])[:8] if c.get("display_name")],
            })
        if len(items) < req_limit:
            next_kw = kw_idx + 1
            exhausted = next_kw >= len(kw_list)
            return results, json.dumps({"kw_idx": 0 if exhausted else next_kw, "offset": 1}), exhausted
        return results, json.dumps({"kw_idx": kw_idx, "offset": page + 1}), False

    if "doaj.org" in url:
        page = max(1, offset) if offset >= 1 else 1
        resp = requests.get(
            f"{url.rstrip('/')}/{requests.utils.quote(query)}",
            params={"page": page, "pageSize": req_limit},
            headers=headers,
            timeout=timeout,
        )
        resp.raise_for_status()
        items = resp.json().get("results", [])
        for row in items:
            bib = row.get("bibjson") or {}
            title = normalize_whitespace(bib.get("title"))
            if not title:
                continue
            doi = ""
            for ident in bib.get("identifier") or []:
                if ident.get("type") == "doi":
                    doi = ident.get("id", "")
            links = bib.get("link") or []
            item_url = links[0].get("url", "") if links else (f"https://doi.org/{doi}" if doi else "")
            abstract = normalize_whitespace(bib.get("abstract") or title)
            authors = [normalize_whitespace(a.get("name")) for a in (bib.get("author") or [])[:5]]
            results.append({
                "title": title,
                "description": abstract[:1500],
                "content": abstract,
                "category": "JOURNAL",
                "source_name": name,
                "original_url": item_url,
                "canonical_url": item_url,
                "doi": doi,
                "guid": row.get("id") or doi or item_url,
                "author": ", ".join(a for a in authors if a),
                "published_at": str(bib.get("year") or ""),
                "language": "en",
                "keywords": (bib.get("keywords") or [query])[:10],
            })
        if len(items) < req_limit:
            next_kw = kw_idx + 1
            exhausted = next_kw >= len(kw_list)
            return results, json.dumps({"kw_idx": 0 if exhausted else next_kw, "offset": 1}), exhausted
        return results, json.dumps({"kw_idx": kw_idx, "offset": page + 1}), False

    if "semanticscholar.org" in url:
        params = {
            "query": query,
            "offset": offset,
            "limit": req_limit,
            "fields": "title,abstract,url,year,publicationDate,authors,externalIds",
        }
        resp = requests.get(url, params=params, headers=headers, timeout=timeout)
        resp.raise_for_status()
        items = resp.json().get("data", [])
        for row in items:
            title = normalize_whitespace(row.get("title"))
            if not title:
                continue
            ext = row.get("externalIds") or {}
            doi = ext.get("DOI") or ""
            item_url = row.get("url") or (f"https://doi.org/{doi}" if doi else "")
            abstract = normalize_whitespace(row.get("abstract") or f"Semantic Scholar paper: {title}")
            authors = [normalize_whitespace(a.get("name")) for a in (row.get("authors") or [])[:5]]
            results.append({
                "title": title,
                "description": abstract[:1500],
                "content": abstract,
                "category": "JOURNAL",
                "source_name": name,
                "original_url": item_url,
                "canonical_url": item_url,
                "doi": doi,
                "guid": row.get("paperId") or doi or item_url,
                "author": ", ".join(a for a in authors if a),
                "published_at": str(row.get("publicationDate") or row.get("year") or ""),
                "language": "en",
                "keywords": [query],
            })
        if len(items) < req_limit:
            next_kw = kw_idx + 1
            exhausted = next_kw >= len(kw_list)
            return results, json.dumps({"kw_idx": 0 if exhausted else next_kw, "offset": 0}), exhausted
        return results, json.dumps({"kw_idx": kw_idx, "offset": offset + len(items)}), False

    return [], "done", True
