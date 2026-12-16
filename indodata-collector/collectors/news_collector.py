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


def fetch_news(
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
        return fetch_rss_paginated(
            url=url,
            source_name=name,
            category="NEWS",
            keywords=keywords,
            cursor=cursor,
            limit=limit,
            timeout=timeout,
        )

    if source_type == "SITEMAP":
        items = fetch_sitemap_items(url, name, "NEWS", keywords=keywords, limit=limit, timeout=timeout)
        return items, "done", True

    if "gdeltproject.org" in url:
        headers = {"User-Agent": DEFAULT_SETTINGS["user_agent"]}
        kw_list = [k.strip() for k in keywords if k.strip() and k.strip() != "*"] or ["world"]
        # Rotate across keyword chunks of 4 OR-clauses so all keywords are queried, never just keywords[0]
        try:
            state = json.loads(cursor) if cursor.startswith("{") else {}
        except Exception:
            state = {}
        kw_idx = int(state.get("kw_idx", 0))
        chunk = kw_list[kw_idx: kw_idx + 4]
        if not chunk:
            return [], json.dumps({"kw_idx": 0}), True

        query_expr = "(" + " OR ".join(f'"{k}"' if " " in k else k for k in chunk) + ")"
        params = {
            "query": query_expr,
            "mode": "ArtList",
            "maxrecords": min(limit, 50),
            "format": "json",
            "sort": "DateDesc",
        }
        resp = requests.get(url, params=params, headers=headers, timeout=max(timeout, 20))
        resp.raise_for_status()
        articles = resp.json().get("articles", [])
        results: list[dict[str, Any]] = []
        for row in articles:
            title = normalize_whitespace(row.get("title"))
            item_url = str(row.get("url") or "").strip()
            if not title or not item_url:
                continue
            results.append({
                "title": title,
                "description": f"{row.get('domain', '')} - {title}",
                "content": f"{title} ({row.get('domain', '')})",
                "category": "NEWS",
                "source_name": name,
                "original_url": item_url,
                "canonical_url": item_url,
                "doi": "",
                "guid": item_url,
                "author": normalize_whitespace(row.get("domain")),
                "published_at": str(row.get("seendate") or "")[:10],
                "language": str(row.get("language") or "en").lower()[:10],
                "keywords": chunk,
            })
        next_kw_idx = kw_idx + 4
        exhausted = next_kw_idx >= len(kw_list)
        return results, json.dumps({"kw_idx": 0 if exhausted else next_kw_idx}), exhausted

    return [], "done", True
