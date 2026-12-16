from typing import Any
import requests
from config.settings import DEFAULT_SETTINGS
from collectors.rss_collector import fetch_rss_items
from collectors.sitemap_collector import fetch_sitemap_items
from utils.helpers import normalize_whitespace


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
        items = fetch_rss_items(url, name, "ARTICLE", keywords=keywords, timeout=timeout)
        return items[:limit], "done", True

    if source_type == "SITEMAP":
        items = fetch_sitemap_items(url, name, "ARTICLE", keywords=keywords, limit=limit, timeout=timeout)
        return items, "done", True

    headers = {"User-Agent": DEFAULT_SETTINGS["user_agent"]}
    page = int(cursor) if cursor.isdigit() else 1
    query = keywords[0] if keywords else "technology"
    results: list[dict[str, Any]] = []

    if "dev.to" in url:
        params = {"per_page": min(limit, 50), "page": page}
        if keywords:
            params["tag"] = query.lower().split()[0]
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
                "keywords": row.get("tag_list") or keywords[:5],
            })
        exhausted = len(data) == 0
        return results, str(page + 1), exhausted

    if "hn.algolia.com" in url:
        params = {"query": query, "tags": "story", "hitsPerPage": min(limit, 50), "page": page - 1}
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
        return results, str(page + 1), len(hits) == 0

    if "wikipedia.org" in url:
        params = {
            "action": "query",
            "list": "search",
            "srsearch": query,
            "format": "json",
            "srlimit": min(limit, 50),
            "sroffset": (page - 1) * 50,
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
        return results, str(page + 1), len(items) == 0

    return [], "done", True
