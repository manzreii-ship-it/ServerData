from typing import Any
import feedparser
import requests
from bs4 import BeautifulSoup
from config.settings import DEFAULT_SETTINGS
from utils.helpers import normalize_whitespace


def _strip_html(raw: str) -> str:
    if not raw:
        return ""
    soup = BeautifulSoup(raw, "html.parser")
    return normalize_whitespace(soup.get_text(" "))


def fetch_rss_items(
    url: str,
    source_name: str,
    category: str,
    keywords: list[str] | None = None,
    timeout: int = 15,
) -> list[dict[str, Any]]:
    headers = {"User-Agent": DEFAULT_SETTINGS["user_agent"]}
    resp = requests.get(url, headers=headers, timeout=timeout)
    resp.raise_for_status()

    parsed = feedparser.parse(resp.content)
    results: list[dict[str, Any]] = []
    kw_lower = [k.lower() for k in (keywords or []) if k.strip()]

    for entry in parsed.entries:
        title = normalize_whitespace(entry.get("title", ""))
        link = str(entry.get("link") or "").strip()
        guid = normalize_whitespace(entry.get("id") or entry.get("guid") or link)
        summary = _strip_html(entry.get("summary") or entry.get("description") or "")
        content_list = entry.get("content") or []
        body = _strip_html(content_list[0].get("value", "")) if content_list else summary
        published = str(entry.get("published") or entry.get("updated") or "")
        author = normalize_whitespace(entry.get("author") or "")

        if kw_lower:
            haystack = f"{title} {summary} {body}".lower()
            if not any(kw in haystack for kw in kw_lower):
                continue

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
            "language": "id" if any(s in source_name.lower() for s in ("antara", "tempo", "republika", "cnn indonesia")) else "en",
            "keywords": [k for k in (keywords or []) if k.lower() in f"{title} {summary}".lower()][:10],
        })
    return results
