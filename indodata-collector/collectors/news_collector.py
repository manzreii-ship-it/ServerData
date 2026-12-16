from typing import Any
import requests
from config.settings import DEFAULT_SETTINGS
from collectors.rss_collector import fetch_rss_items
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
        items = fetch_rss_items(url, name, "NEWS", keywords=keywords, timeout=timeout)
        return items[:limit], "done", True

    if source_type == "SITEMAP":
        items = fetch_sitemap_items(url, name, "NEWS", keywords=keywords, limit=limit, timeout=timeout)
        return items, "done", True

    if "gdeltproject.org" in url:
        headers = {"User-Agent": DEFAULT_SETTINGS["user_agent"]}
        query = keywords[0] if keywords else "world"
        params = {
            "query": query,
            "mode": "ArtList",
            "maxrecords": min(limit, 50),
            "format": "json",
            "sort": "DateDesc",
        }
        resp = requests.get(url, params=params, headers=headers, timeout=timeout)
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
                "keywords": [query],
            })
        return results, "done", True

    return [], "done", True
