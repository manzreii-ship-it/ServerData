import html
import json
import re
from typing import Any
from urllib.parse import quote_plus

from collectors.rss_collector import _FILTER_STATE, fetch_rss_paginated, requests as safe_requests
from collectors.sitemap_collector import fetch_sitemap_items
from config.settings import DEFAULT_SETTINGS
from core.keyword_engine import match_news_keywords
from utils.helpers import normalize_whitespace


def _strip_html(raw: str | None) -> str:
    if not raw:
        return ""
    return normalize_whitespace(re.sub(r"<[^>]+>", " ", html.unescape(str(raw))))


def _parse_api_cursor(cursor: str, default_page: int = 1) -> tuple[int, int]:
    if cursor and cursor.startswith("{"):
        try:
            d = json.loads(cursor)
            return max(0, int(d.get("kw_idx", 0))), max(default_page, int(d.get("page", default_page)))
        except Exception:
            pass
    if cursor and cursor.isdigit():
        return 0, max(default_page, int(cursor))
    return 0, default_page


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
    lower_url = url.lower()
    req_limit = max(1, min(int(limit or 50), 100))

    if source_type == "RSS":
        return fetch_rss_paginated(
            url=url,
            source_name=name,
            category="NEWS",
            keywords=keywords,
            cursor=cursor,
            limit=req_limit,
            timeout=timeout,
        )

    if source_type == "SITEMAP":
        _FILTER_STATE.filtered_count = 0
        items = fetch_sitemap_items(url, name, "NEWS", keywords=keywords, limit=req_limit, timeout=timeout)
        return items, "done", True

    headers = {"User-Agent": DEFAULT_SETTINGS["user_agent"]}
    _FILTER_STATE.filtered_count = 0

    # Google News Indonesia Search RSS API (supports keyword rotation across 100 items/query)
    if "news.google.com/rss/search" in lower_url:
        kw_list = [k.strip() for k in keywords if k.strip() and k.strip() != "*"] or [
            "Indonesia", "Ekonomi Indonesia", "Politik Indonesia", "Teknologi", "Pendidikan", "Olahraga", "Konflik"
        ]
        kw_idx, _page = _parse_api_cursor(cursor, default_page=1)
        if kw_idx >= len(kw_list):
            kw_idx = 0
        query = kw_list[kw_idx]
        search_url = f"https://news.google.com/rss/search?q={quote_plus(query)}&hl=id&gl=ID&ceid=ID:id"
        # Pass None keywords so Google News's own search results are not over-filtered locally
        items, _rss_cursor, _rss_ex = fetch_rss_paginated(
            url=search_url,
            source_name=name,
            category="NEWS",
            keywords=None,
            cursor="",
            limit=req_limit,
            timeout=timeout,
        )
        for it in items:
            it["language"] = "id"
            if query not in it.get("keywords", []):
                it["keywords"] = [query, *it.get("keywords", [])][:10]
        next_kw = kw_idx + 1
        exhausted = next_kw >= len(kw_list)
        return items, json.dumps({"kw_idx": 0 if exhausted else next_kw, "page": 1}), exhausted

    # WordPress REST API (e.g., Mongabay Indonesia / CIFOR deep multi-page news archive)
    if "/wp-json/wp/v2/posts" in lower_url:
        kw_idx, page = _parse_api_cursor(cursor, default_page=1)
        params: dict[str, Any] = {"per_page": min(req_limit, 100), "page": page}
        resp = safe_requests.get(url, params=params, headers=headers, timeout=timeout)
        resp.raise_for_status()
        rows = resp.json()
        if not isinstance(rows, list):
            rows = []
        results: list[dict[str, Any]] = []
        filtered_count = 0
        for row in rows:
            title = _strip_html((row.get("title") or {}).get("rendered"))
            item_url = str(row.get("link") or "").strip()
            if not title or not item_url:
                continue
            excerpt = _strip_html((row.get("excerpt") or {}).get("rendered"))
            body = _strip_html((row.get("content") or {}).get("rendered")) or excerpt or title
            guid = str((row.get("guid") or {}).get("rendered") or row.get("id") or item_url).strip()
            haystack = f"{title} {excerpt} {body} {item_url}".lower()
            matched, matched_kws = match_news_keywords(haystack, keywords)
            if not matched:
                filtered_count += 1
                continue
            results.append({
                "title": title,
                "description": excerpt or body[:1200] or title,
                "content": body,
                "category": "NEWS",
                "source_name": name,
                "original_url": item_url,
                "canonical_url": item_url,
                "doi": "",
                "guid": guid,
                "author": name,
                "published_at": str(row.get("date") or ""),
                "language": "id",
                "keywords": matched_kws[:10] if matched_kws else ([k for k in keywords[:8] if k and k != "*"] or ["indonesia"]),
            })
        _FILTER_STATE.filtered_count = filtered_count
        exhausted = len(rows) < min(req_limit, 100)
        return results, json.dumps({"kw_idx": kw_idx, "page": 1 if exhausted else page + 1}), exhausted

    if "gdeltproject.org" in lower_url:
        kw_list = [k.strip() for k in keywords if k.strip() and k.strip() != "*"] or ["Indonesia", "world"]
        kw_idx, _ = _parse_api_cursor(cursor, default_page=0)
        chunk = kw_list[kw_idx: kw_idx + 4]
        if not chunk:
            return [], json.dumps({"kw_idx": 0}), True

        query_expr = "(" + " OR ".join(f'"{k}"' if " " in k else k for k in chunk) + ")"
        params = {
            "query": query_expr,
            "mode": "ArtList",
            "maxrecords": min(req_limit, 100),
            "format": "json",
            "sort": "DateDesc",
        }
        resp = safe_requests.get(url, params=params, headers=headers, timeout=max(timeout, 20))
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
