from typing import Any
from xml.etree import ElementTree as ET
try:
    import requests
except ImportError:
    requests = None  # type: ignore[assignment]
try:
    from bs4 import BeautifulSoup
except ImportError:
    BeautifulSoup = None  # type: ignore[assignment]
from config.settings import DEFAULT_SETTINGS
from utils.helpers import normalize_whitespace


def fetch_sitemap_items(
    sitemap_url: str,
    source_name: str,
    category: str,
    keywords: list[str] | None = None,
    limit: int = 30,
    timeout: int = 15,
) -> list[dict[str, Any]]:
    headers = {"User-Agent": DEFAULT_SETTINGS["user_agent"]}
    resp = requests.get(sitemap_url, headers=headers, timeout=timeout)
    resp.raise_for_status()

    root = ET.fromstring(resp.content)
    ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    urls: list[tuple[str, str]] = []
    for url_el in root.findall(".//sm:url", ns):
        loc = url_el.findtext("sm:loc", default="", namespaces=ns).strip()
        lastmod = url_el.findtext("sm:lastmod", default="", namespaces=ns).strip()
        if loc:
            urls.append((loc, lastmod))
    if not urls:
        for loc_el in root.findall(".//loc"):
            if loc_el.text:
                urls.append((loc_el.text.strip(), ""))

    kw_lower = [k.lower() for k in (keywords or []) if k.strip()]
    results: list[dict[str, Any]] = []
    for loc, lastmod in urls[:limit]:
        if kw_lower and not any(kw.replace(" ", "-") in loc.lower() or kw in loc.lower() for kw in kw_lower):
            continue
        try:
            page_resp = requests.get(loc, headers=headers, timeout=timeout)
            page_resp.raise_for_status()
            soup = BeautifulSoup(page_resp.text, "html.parser")
            title_tag = soup.find("h1") or soup.find("title")
            title = normalize_whitespace(title_tag.get_text() if title_tag else "")
            meta_desc = soup.find("meta", attrs={"name": "description"})
            desc = normalize_whitespace(meta_desc.get("content") if meta_desc else "")
            canonical_tag = soup.find("link", attrs={"rel": "canonical"})
            canonical = str(canonical_tag.get("href") or loc).strip() if canonical_tag else loc
            paragraphs = " ".join(p.get_text(" ") for p in soup.find_all("p")[:8])
            content = normalize_whitespace(paragraphs) or desc or title
            if not title:
                continue
            results.append({
                "title": title,
                "description": desc or content[:400],
                "content": content,
                "category": category,
                "source_name": source_name,
                "original_url": loc,
                "canonical_url": canonical,
                "doi": "",
                "guid": loc,
                "author": "",
                "published_at": lastmod,
                "language": "en",
                "keywords": keywords[:10] if keywords else [],
            })
        except Exception:
            continue
    return results
