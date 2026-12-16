from typing import Any
import requests
from config.settings import DEFAULT_SETTINGS
from collectors.rss_collector import fetch_rss_items
from utils.helpers import normalize_whitespace


def _reconstruct_openalex_abstract(inverted_index: dict[str, list[int]] | None) -> str:
    if not inverted_index:
        return ""
    words: dict[int, str] = {}
    for word, positions in inverted_index.items():
        for pos in positions:
            words[pos] = word
    return " ".join(words[i] for i in sorted(words))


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
        items = fetch_rss_items(url, name, "JOURNAL", keywords=keywords, timeout=timeout)
        return items[:limit], "done", True

    headers = {"User-Agent": DEFAULT_SETTINGS["user_agent"]}
    query = keywords[0] if keywords else "science"
    results: list[dict[str, Any]] = []

    if "crossref.org" in url:
        offset = int(cursor) if cursor.isdigit() else 0
        params = {"query": query, "rows": min(limit, 50), "offset": offset}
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
        return results, str(offset + len(items)), len(items) == 0

    if "openalex.org" in url:
        page = int(cursor) if cursor.isdigit() else 1
        params = {"search": query, "per-page": min(limit, 50), "page": page}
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
        return results, str(page + 1), len(items) == 0

    if "doaj.org" in url:
        page = int(cursor) if cursor.isdigit() else 1
        resp = requests.get(f"{url.rstrip('/')}/{requests.utils.quote(query)}", params={"page": page, "pageSize": min(limit, 50)}, headers=headers, timeout=timeout)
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
        return results, str(page + 1), len(items) == 0

    if "semanticscholar.org" in url:
        offset = int(cursor) if cursor.isdigit() else 0
        params = {
            "query": query,
            "offset": offset,
            "limit": min(limit, 50),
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
        return results, str(offset + len(items)), len(items) == 0

    return [], "done", True
