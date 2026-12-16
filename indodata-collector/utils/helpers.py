import hashlib
import re
from datetime import datetime, timezone
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

TRACKING_PARAMS = {
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
    "fbclid", "gclid", "mc_cid", "mc_eid", "ref", "source", "spm", "yclid",
}


def normalize_whitespace(text: str | None) -> str:
    if not text:
        return ""
    return re.sub(r"\s+", " ", str(text)).strip()


def normalize_url(url: str | None) -> str:
    if not url:
        return ""
    raw = url.strip()
    if not raw:
        return ""
    try:
        parsed = urlparse(raw)
        if parsed.scheme not in ("http", "https"):
            return ""
        netloc = parsed.netloc.lower()
        if netloc.startswith("www."):
            netloc = netloc[4:]
        clean_query = [
            (k, v)
            for k, v in parse_qsl(parsed.query, keep_blank_values=False)
            if k.lower() not in TRACKING_PARAMS
        ]
        clean_query.sort(key=lambda pair: pair[0])
        path = parsed.path.rstrip("/") or "/"
        return urlunparse((
            "https",
            netloc,
            path,
            "",
            urlencode(clean_query),
            "",
        ))
    except Exception:
        return raw.lower()


def normalize_doi(doi: str | None) -> str:
    if not doi:
        return ""
    cleaned = doi.strip().lower()
    cleaned = re.sub(r"^https?://(dx\.)?doi\.org/", "", cleaned)
    return cleaned.strip("/")


def normalize_title(title: str | None) -> str:
    if not title:
        return ""
    text = title.lower().strip()
    text = re.sub(r"[^\w\s]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


_ID_MONTHS = {
    "januari": 1, "jan": 1,
    "februari": 2, "feb": 2,
    "maret": 3, "mar": 3,
    "april": 4, "apr": 4,
    "mei": 5, "may": 5,
    "juni": 6, "jun": 6,
    "juli": 7, "jul": 7,
    "agustus": 8, "agu": 8, "agt": 8, "aug": 8,
    "september": 9, "sep": 9, "sept": 9,
    "oktober": 10, "okt": 10, "oct": 10,
    "november": 11, "nov": 11, "nop": 11,
    "desember": 12, "des": 12, "dec": 12,
}


def parse_date_iso(raw_date: str | None) -> str:
    if not raw_date:
        return ""
    from email.utils import parsedate_to_datetime
    val = str(raw_date).strip()

    match = re.search(r"\b((?:19|20)\d{2})[-/](\d{1,2})[-/](\d{1,2})\b", val)
    if match:
        y, m, d = int(match.group(1)), int(match.group(2)), int(match.group(3))
        if 1 <= m <= 12 and 1 <= d <= 31:
            return f"{y:04d}-{m:02d}-{d:02d}"

    try:
        dt = parsedate_to_datetime(val)
        return dt.strftime("%Y-%m-%d")
    except Exception:
        pass

    try:
        iso_candidate = val.replace("Z", "+00:00")
        dt = datetime.fromisoformat(iso_candidate)
        return dt.strftime("%Y-%m-%d")
    except Exception:
        pass

    for fmt in ("%Y-%m-%d", "%Y-%m-%dT%H:%M:%SZ", "%a, %d %b %Y %H:%M:%S %Z", "%d %b %Y %H:%M:%S"):
        try:
            dt = datetime.strptime(val[:32], fmt)
            return dt.strftime("%Y-%m-%d")
        except Exception:
            continue

    id_match = re.search(r"\b(\d{1,2})\s+([a-zA-Z]+)\s+((?:19|20)\d{2})\b", val)
    if id_match:
        d = int(id_match.group(1))
        mon = _ID_MONTHS.get(id_match.group(2).lower())
        y = int(id_match.group(3))
        if mon and 1 <= d <= 31:
            return f"{y:04d}-{mon:02d}-{d:02d}"

    year_match = re.search(r"\b(19|20)\d{2}\b", val)
    if year_match:
        return year_match.group(0)
    return ""


def compute_sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8", errors="ignore")).hexdigest()


def build_title_date_key(title: str, published_at: str) -> str:
    norm_title = normalize_title(title)
    date_part = parse_date_iso(published_at) or "undated"
    return compute_sha256(f"{norm_title}::{date_part}")


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def format_int(value: int) -> str:
    return f"{int(value):,}".replace(",", ".")
