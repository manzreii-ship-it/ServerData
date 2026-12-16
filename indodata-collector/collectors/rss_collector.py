import hashlib
import html
import json
import re
import threading
from types import SimpleNamespace
from typing import Any
from urllib.parse import urljoin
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
        def get(url: str, headers: dict[str, str] | None = None, params: dict[str, Any] | None = None, timeout: int = 15, **_kwargs: Any):
            if params:
                from urllib.parse import urlencode
                sep = "&" if "?" in url else "?"
                url = f"{url}{sep}{urlencode(params)}"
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

from core.keyword_engine import match_news_keywords
from utils.helpers import normalize_whitespace

RSS_HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; IndoDataCollector/1.0; +https://github.com/indodata-collector)",
    "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
}

_FILTER_STATE = threading.local()


def consume_last_filtered_count() -> int:
    val = int(getattr(_FILTER_STATE, "filtered_count", 0) or 0)
    _FILTER_STATE.filtered_count = 0
    return val


INDO_SOURCE_HINTS = (
    "antara", "tempo", "republika", "cnnindonesia", "cnbcindonesia", "detik",
    "sindonews", "okezone", "viva", "jpnn", "liputan6", "rri", "kumparan",
    "katadata", "bbc indonesia", "dw indonesia", "mongabay", "cifor", "forestsnews",
    "gl=id", "hl=id", "indonesia",
)


def _strip_html(raw: str) -> str:
    if not raw:
        return ""
    unescaped = html.unescape(str(raw))
    if BeautifulSoup is not None:
        soup = BeautifulSoup(unescaped, "html.parser")
        return normalize_whitespace(soup.get_text(" "))
    return normalize_whitespace(re.sub(r"<[^>]+>", " ", unescaped))


def _short_sig(value: str) -> str:
    return hashlib.sha1(value.encode("utf-8", errors="ignore")).hexdigest()[:8]


def _extract_entries_regex_fallback(xml_text: str) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    for block in re.findall(r"<item\b[^>]*>(.*?)</item>", xml_text, flags=re.IGNORECASE | re.DOTALL):
        def _tag(t: str) -> str:
            m = re.search(rf"<{t}\b[^>]*>(?:<!\[CDATA\[(.*?)\]\]>|(.*?))</{t}>", block, flags=re.IGNORECASE | re.DOTALL)
            if not m:
                return ""
            return (m.group(1) if m.group(1) is not None else m.group(2) or "").strip()

        cats = [
            {"term": (c1 if c1 is not None else c2 or "").strip()}
            for c1, c2 in re.findall(r"<category\b[^>]*>(?:<!\[CDATA\[(.*?)\]\]>|(.*?))</category>", block, flags=re.IGNORECASE | re.DOTALL)
        ]
        entries.append({
            "title": html.unescape(_tag("title")),
            "link": html.unescape(_tag("link")),
            "guid": html.unescape(_tag("guid")),
            "description": _tag("description"),
            "summary": _tag("description"),
            "published": _tag("pubDate") or _tag("dc:date"),
            "author": _tag("author") or _tag("dc:creator"),
            "tags": cats,
        })
    return entries


def _parse_feed_entries(content: bytes) -> list[dict[str, Any]]:
    if feedparser is not None:
        parsed = feedparser.parse(content)
        if parsed.entries:
            return list(parsed.entries)

    xml_text = content.decode("utf-8", errors="replace")
    try:
        root = ET.fromstring(content)
    except Exception:
        return _extract_entries_regex_fallback(xml_text)

    entries: list[dict[str, Any]] = []
    for item in root.findall(".//item"):
        tags = [{"term": (c.text or "").strip()} for c in item.findall("category") if c.text]
        content_encoded = item.findtext("{http://purl.org/rss/1.0/modules/content/}encoded") or ""
        desc = item.findtext("description") or ""
        entries.append({
            "title": item.findtext("title") or "",
            "link": item.findtext("link") or "",
            "guid": item.findtext("guid") or "",
            "summary": desc,
            "description": desc,
            "content": [{"value": content_encoded}] if content_encoded else [],
            "published": item.findtext("pubDate") or item.findtext("{http://purl.org/dc/elements/1.1/}date") or "",
            "author": item.findtext("author") or item.findtext("{http://purl.org/dc/elements/1.1/}creator") or "",
            "tags": tags,
        })
    if not entries:
        for entry in root.findall(".//{http://www.w3.org/2005/Atom}entry"):
            link_el = entry.find("{http://www.w3.org/2005/Atom}link[@rel='alternate']") or entry.find("{http://www.w3.org/2005/Atom}link")
            link = link_el.attrib.get("href", "") if link_el is not None else ""
            raw_content = entry.findtext("{http://www.w3.org/2005/Atom}content") or ""
            entries.append({
                "title": entry.findtext("{http://www.w3.org/2005/Atom}title") or "",
                "link": link,
                "id": entry.findtext("{http://www.w3.org/2005/Atom}id") or "",
                "summary": entry.findtext("{http://www.w3.org/2005/Atom}summary") or raw_content,
                "content": [{"value": raw_content}] if raw_content else [],
                "published": entry.findtext("{http://www.w3.org/2005/Atom}published")
                or entry.findtext("{http://www.w3.org/2005/Atom}updated")
                or "",
                "tags": [],
            })
    if not entries:
        return _extract_entries_regex_fallback(xml_text)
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
                "offset": max(0, int(parsed.get("offset", 0))),
                "last_guid": str(parsed.get("last_guid", "")),
                "last_url": str(parsed.get("last_url", "")),
                "seen_guids": list(parsed.get("seen_guids", []))[-40:],
            }
    except Exception:
        pass
    if cursor.isdigit():
        return {"offset": int(cursor), "last_guid": "", "last_url": "", "seen_guids": []}
    return {"offset": 0, "last_guid": "", "last_url": "", "seen_guids": []}


def serialize_rss_cursor(offset: int, last_guid: str, last_url: str, seen_guids: list[str]) -> str:
    compact_seen = [_short_sig(g) if len(g) > 10 else g for g in seen_guids[-34:]]
    payload = {
        "offset": offset,
        "last_guid": last_guid[:60],
        "last_url": last_url[:80],
        "seen_guids": compact_seen,
    }
    encoded = json.dumps(payload, separators=(",", ":"))
    while len(encoded) > 480 and len(payload["seen_guids"]) > 0:
        payload["seen_guids"].pop(0)
        encoded = json.dumps(payload, separators=(",", ":"))
    return encoded[:500]


def fetch_rss_paginated(
    url: str,
    source_name: str,
    category: str,
    keywords: list[str] | None = None,
    cursor: str = "",
    limit: int = 50,
    timeout: int = 15,
) -> tuple[list[dict[str, Any]], str, bool]:
    """
    Fetch RSS/Atom entries with real offset pagination and checked GUID/URL history.
    Supports contextual NEWS matching (broad & synonym/token matching) and resilient HTML/XML parsing.
    """
    _FILTER_STATE.filtered_count = 0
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

    if offset >= len(entries):
        offset = 0

    kw_lower = [k.lower().strip() for k in (keywords or []) if k.strip() and k.strip() != "*"]
    meta_lower = (source_name + " " + url).lower()
    is_indo = any(s in meta_lower for s in INDO_SOURCE_HINTS)

    results: list[dict[str, Any]] = []
    filtered_count = 0
    idx = offset

    while idx < len(entries) and len(results) < limit:
        entry = entries[idx]
        idx += 1

        title = _strip_html(entry.get("title", ""))
        raw_link = html.unescape(str(entry.get("link") or "").strip())
        link = urljoin(url, raw_link) if raw_link else ""
        raw_guid = normalize_whitespace(entry.get("id") or entry.get("guid") or link)
        guid = raw_guid or link
        if not title or (not link and not guid):
            continue

        sig_guid = _short_sig(guid) if guid else ""
        sig_link = _short_sig(link) if link else ""
        if (
            (guid and (guid in seen_set or sig_guid in seen_set))
            or (link and (link in seen_set or sig_link in seen_set))
        ):
            continue

        summary = _strip_html(entry.get("summary") or entry.get("description") or "")
        content_list = entry.get("content") or []
        body = _strip_html(content_list[0].get("value", "")) if content_list else summary
        if not summary:
            summary = body or title
        if not body:
            body = summary or title

        tags_text = " ".join(
            normalize_whitespace(t.get("term", ""))
            for t in (entry.get("tags") or [])
            if isinstance(t, dict)
        )
        published = str(entry.get("published") or entry.get("updated") or "").strip()
        author = normalize_whitespace(entry.get("author") or "")

        haystack = f"{title} {summary} {body} {tags_text} {link}".lower()
        if category == "NEWS":
            matched, matched_kws = match_news_keywords(haystack, keywords)
            if not matched:
                filtered_count += 1
                continue
        else:
            matched_kws = [k for k in kw_lower if _matches_keyword(haystack, k)] if kw_lower else []
            if kw_lower and not matched_kws:
                filtered_count += 1
                continue

        token = sig_guid or sig_link
        if token and token not in seen_set:
            seen_set.add(token)
            seen_list.append(token)
        if guid:
            last_guid = guid
        if link:
            last_url = link

        results.append({
            "title": title,
            "description": summary,
            "content": body,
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

    _FILTER_STATE.filtered_count = filtered_count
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
