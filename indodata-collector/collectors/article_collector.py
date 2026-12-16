import json
from typing import Any
try:
    import requests
except ImportError:
    requests = None  # type: ignore[assignment]
from config.settings import DEFAULT_SETTINGS
from collectors.rss_collector import fetch_rss_paginated
from collectors.sitemap_collector import fetch_sitemap_items
from utils.helpers import normalize_whitespace


def _parse_api_cursor(cursor: str) -> tuple[int, int]:
    if cursor.startswith("{"):
        try:
            d = json.loads(cursor)
            return int(d.get("kw_idx", 0)), int(d.get("page", 1))
        except Exception:
            pass
    if cursor.isdigit():
        return 0, int(cursor)
    return 0, 1


def fetch_articles(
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
        return fetch_rss_paginated(url, name, "ARTICLE", keywords=keywords, cursor=cursor, limit=limit, timeout=timeout)

    if source_type == "SITEMAP":
        items = fetch_sitemap_items(url, name, "ARTICLE", keywords=keywords, limit=limit, timeout=timeout)
        return items, "done", True

    headers = {"User-Agent": DEFAULT_SETTINGS["user_agent"]}
    kw_list = [k.strip() for k in keywords if k.strip() and k.strip() != "*"] or ["technology"]
    kw_idx, page = _parse_api_cursor(cursor)
    if kw_idx >= len(kw_list):
        kw_idx = 0
    query = kw_list[kw_idx]
    req_limit = max(1, min(int(limit or 50), 100))
    results: list[dict[str, Any]] = []

    if "dev.to" in url:
        params = {"per_page": req_limit, "page": page}
        tag = "".join(ch for ch in query.lower().split()[0] if ch.isalnum())
        if tag:
            params["tag"] = tag
        resp = requests.get(url, params=params, headers=headers, timeout=timeout)
        resp.raise_for_status()
        data = resp.json()
        for row in data:
            results.append({
                "title": normalize_whitespace(row.get("title")),
                "description": normalize_whitespace(row.get("description")),
                "content": normalize_whitespace(row.get("description") or row.get("title")),
                "category": "ARTICLE",
                "source_name": name,
                "original_url": row.get("url", ""),
                "canonical_url": row.get("canonical_url") or row.get("url", ""),
                "doi": "",
                "guid": str(row.get("id") or row.get("url", "")),
                "author": normalize_whitespace((row.get("user") or {}).get("name")),
                "published_at": str(row.get("published_at") or ""),
                "language": "en",
                "keywords": row.get("tag_list") or [query],
            })
        if len(data) < req_limit:
            next_kw = kw_idx + 1
            exhausted = next_kw >= len(kw_list)
            return results, json.dumps({"kw_idx": 0 if exhausted else next_kw, "page": 1}), exhausted
        return results, json.dumps({"kw_idx": kw_idx, "page": page + 1}), False

    if "hn.algolia.com" in url:
        params = {"query": query, "tags": "story", "hitsPerPage": req_limit, "page": page - 1}
        resp = requests.get(url, params=params, headers=headers, timeout=timeout)
        resp.raise_for_status()
        hits = resp.json().get("hits", [])
        for hit in hits:
            story_url = hit.get("url") or f"https://news.ycombinator.com/item?id={hit.get('objectID')}"
            title = normalize_whitespace(hit.get("title"))
            if not title:
                continue
            results.append({
                "title": title,
                "description": normalize_whitespace(hit.get("story_text") or title),
                "content": normalize_whitespace(hit.get("story_text") or title),
                "category": "ARTICLE",
                "source_name": name,
                "original_url": story_url,
                "canonical_url": story_url,
                "doi": "",
                "guid": str(hit.get("objectID") or story_url),
                "author": normalize_whitespace(hit.get("author")),
                "published_at": str(hit.get("created_at") or ""),
                "language": "en",
                "keywords": [query],
            })
        if len(hits) < req_limit:
            next_kw = kw_idx + 1
            exhausted = next_kw >= len(kw_list)
            return results, json.dumps({"kw_idx": 0 if exhausted else next_kw, "page": 1}), exhausted
        return results, json.dumps({"kw_idx": kw_idx, "page": page + 1}), False

    if "wikipedia.org" in url:
        params = {
            "action": "query",
            "list": "search",
            "srsearch": query,
            "format": "json",
            "srlimit": req_limit,
            "sroffset": (page - 1) * req_limit,
        }
        resp = requests.get(url, params=params, headers=headers, timeout=timeout)
        resp.raise_for_status()
        items = resp.json().get("query", {}).get("search", [])
        for it in items:
            page_id = it.get("pageid")
            wiki_url = f"https://en.wikipedia.org/?curid={page_id}"
            snippet = normalize_whitespace(it.get("snippet", "").replace("<span class=\"searchmatch\">", "").replace("</span>", ""))
            results.append({
                "title": normalize_whitespace(it.get("title")),
                "description": snippet,
                "content": snippet,
                "category": "ARTICLE",
                "source_name": name,
                "original_url": wiki_url,
                "canonical_url": wiki_url,
                "doi": "",
                "guid": str(page_id),
                "author": "Wikipedia Contributors",
                "published_at": str(it.get("timestamp") or ""),
                "language": "en",
                "keywords": [query],
            })
        if len(items) < req_limit:
            next_kw = kw_idx + 1
            exhausted = next_kw >= len(kw_list)
            return results, json.dumps({"kw_idx": 0 if exhausted else next_kw, "page": 1}), exhausted
        return results, json.dumps({"kw_idx": kw_idx, "page": page + 1}), False

    return [], "done", True
