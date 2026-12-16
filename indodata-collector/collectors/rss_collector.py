import json
import re
from types import SimpleNamespace
from typing import Any
from urllib.request import Request, urlopen
from xml.etree import ElementTree as ET

try:
    import feedparser
except ImportError:
    feedparser = None  # type: ignore[assignment]

try:
    import requests
except ImportError:
    class _RequestsShim:
        @staticmethod
        def get(url: str, headers: dict[str, str] | None = None, timeout: int = 15, **_kwargs: Any):
            req = Request(url, headers=headers or {})
            with urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
                status = getattr(resp, "status", 200)
                return SimpleNamespace(
                    content=raw,
                    text=raw.decode("utf-8", errors="replace"),
                    status_code=status,
                    raise_for_status=lambda: None,
                    json=lambda: json.loads(raw.decode("utf-8", errors="replace")),
                )

    requests = _RequestsShim()  # type: ignore[assignment]

try:
    from bs4 import BeautifulSoup
except ImportError:
    BeautifulSoup = None  # type: ignore[assignment]

from utils.helpers import normalize_whitespace

RSS_HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; IndoDataCollector/1.0; +https://github.com/indodata-collector)",
    "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
}


def _strip_html(raw: str) -> str:
    if not raw:
        return ""
    if BeautifulSoup is not None:
        soup = BeautifulSoup(raw, "html.parser")
        return normalize_whitespace(soup.get_text(" "))
    return normalize_whitespace(re.sub(r"<[^>]+>", " ", raw))


def _parse_feed_entries(content: bytes) -> list[dict[str, Any]]:
    if feedparser is not None:
        parsed = feedparser.parse(content)
        return list(parsed.entries or [])

    root = ET.fromstring(content)
    entries: list[dict[str, Any]] = []
    # Standard RSS 2.0 <item>
    for item in root.findall(".//item"):
        tags = [{"term": (c.text or "").strip()} for c in item.findall("category") if c.text]
        entries.append({
            "title": item.findtext("title") or "",
            "link": item.findtext("link") or "",
            "guid": item.findtext("guid") or "",
            "summary": item.findtext("description") or "",
            "description": item.findtext("description") or "",
            "published": item.findtext("pubDate") or "",
            "author": item.findtext("author") or "",
            "tags": tags,
        })
    if not entries:
        # Atom <entry>
        for entry in root.findall(".//{http://www.w3.org/2005/Atom}entry"):
            link_el = entry.find("{http://www.w3.org/2005/Atom}link")
            link = link_el.attrib.get("href", "") if link_el is not None else ""
            entries.append({
                "title": entry.findtext("{http://www.w3.org/2005/Atom}title") or "",
                "link": link,
                "id": entry.findtext("{http://www.w3.org/2005/Atom}id") or "",
                "summary": entry.findtext("{http://www.w3.org/2005/Atom}summary") or "",
                "published": entry.findtext("{http://www.w3.org/2005/Atom}published")
                or entry.findtext("{http://www.w3.org/2005/Atom}updated")
                or "",
                "tags": [],
            })
    return entries


def _matches_keyword(haystack: str, kw: str) -> bool:
    if not kw:
        return False
    if len(kw) <= 4 and " " not in kw:
        return re.search(rf"(?<![a-z0-9]){re.escape(kw)}(?![a-z0-9])", haystack) is not None
    return kw in haystack


def parse_rss_cursor(cursor: str) -> dict[str, Any]:
    if not cursor or cursor in ("done", "error"):
        return {"offset": 0, "last_guid": "", "last_url": "", "seen_guids": []}
    try:
        parsed = json.loads(cursor)
        if isinstance(parsed, dict):
            return {
                "offset": int(parsed.get("offset", 0)),
                "last_guid": str(parsed.get("last_guid", "")),
                "last_url": str(parsed.get("last_url", "")),
                "seen_guids": list(parsed.get("seen_guids", []))[-60:],
            }
    except Exception:
        pass
    if cursor.isdigit():
        return {"offset": int(cursor), "last_guid": "", "last_url": "", "seen_guids": []}
    return {"offset": 0, "last_guid": "", "last_url": "", "seen_guids": []}


def serialize_rss_cursor(offset: int, last_guid: str, last_url: str, seen_guids: list[str]) -> str:
    payload = {
        "offset": offset,
        "last_guid": last_guid[:120],
        "last_url": last_url[:160],
        "seen_guids": [g[:80] for g in seen_guids[-20:]],
    }
    encoded = json.dumps(payload, separators=(",", ":"))
    if len(encoded) > 480:
        payload["seen_guids"] = [g[:80] for g in seen_guids[-5:]]
        encoded = json.dumps(payload, separators=(",", ":"))
    return encoded[:500]


def fetch_rss_paginated(
    url: str,
    source_name: str,
    category: str,
    keywords: list[str] | None = None,
    cursor: str = "",
    limit: int = 25,
    timeout: int = 15,
) -> tuple[list[dict[str, Any]], str, bool]:
    """
    Fetch RSS/Atom entries with real offset pagination and checked GUID/URL history.
    Returns (items, next_cursor_json, exhausted).
    """
    resp = requests.get(url, headers=RSS_HEADERS, timeout=timeout)
    resp.raise_for_status()

    entries = _parse_feed_entries(resp.content)
    if not entries:
        return [], serialize_rss_cursor(0, "", "", []), True

    state = parse_rss_cursor(cursor)
    offset = max(0, int(state["offset"]))
    seen_set = set(state["seen_guids"])
    seen_list = list(state["seen_guids"])
    last_guid = state["last_guid"]
    last_url = state["last_url"]

    # If feed restarted/updated at the top and offset exceeds entries, reset offset to 0 but keep seen_set
    if offset >= len(entries):
        offset = 0

    kw_lower = [k.lower().strip() for k in (keywords or []) if k.strip() and k.strip() != "*"]
    is_indo = any(s in (source_name + url).lower() for s in ("antara", "tempo", "republika", "cnnindonesia", "kompas"))

    results: list[dict[str, Any]] = []
    idx = offset

    while idx < len(entries) and len(results) < limit:
        entry = entries[idx]
        idx += 1

        title = normalize_whitespace(entry.get("title", ""))
        link = str(entry.get("link") or "").strip()
        guid = normalize_whitespace(entry.get("id") or entry.get("guid") or link)
        if not title or (not link and not guid):
            continue

        # Skip items already inspected in previous RSS cursor history
        if (guid and guid in seen_set) or (link and link in seen_set):
            continue

        summary = _strip_html(entry.get("summary") or entry.get("description") or "")
        content_list = entry.get("content") or []
        body = _strip_html(content_list[0].get("value", "")) if content_list else summary
        tags_text = " ".join(
            normalize_whitespace(t.get("term", ""))
            for t in (entry.get("tags") or [])
            if isinstance(t, dict)
        )
        published = str(entry.get("published") or entry.get("updated") or "")
        author = normalize_whitespace(entry.get("author") or "")

        haystack = f"{title} {summary} {body} {tags_text} {link}".lower()
        matched_kws = [k for k in kw_lower if _matches_keyword(haystack, k)] if kw_lower else []
        if kw_lower and not matched_kws:
            # Record seen GUID/URL so we don't re-scan irrelevant old feed items repeatedly
            if guid:
                seen_set.add(guid)
                seen_list.append(guid)
            continue

        if guid:
            seen_set.add(guid)
            seen_list.append(guid)
            last_guid = guid
        if link:
            last_url = link

        results.append({
            "title": title,
            "description": summary or title,
            "content": body or summary or title,
            "category": category,
            "source_name": source_name,
            "original_url": link,
            "canonical_url": link,
            "doi": "",
            "guid": guid,
            "author": author,
            "published_at": published,
            "language": "id" if is_indo else "en",
            "keywords": matched_kws[:10] if matched_kws else (keywords or [])[:5],
        })

    exhausted = idx >= len(entries)
    next_cursor = serialize_rss_cursor(0 if exhausted else idx, last_guid, last_url, seen_list)
    return results, next_cursor, exhausted


def fetch_rss_items(
    url: str,
    source_name: str,
    category: str,
    keywords: list[str] | None = None,
    timeout: int = 15,
) -> list[dict[str, Any]]:
    items, _cursor, _exhausted = fetch_rss_paginated(
        url=url,
        source_name=source_name,
        category=category,
        keywords=keywords,
        cursor="",
        limit=100,
        timeout=timeout,
    )
    return items
