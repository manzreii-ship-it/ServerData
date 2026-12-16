from collections import defaultdict
from difflib import SequenceMatcher
from typing import Any
from utils.helpers import normalize_title

STOPWORDS = {
    "di", "ke", "dari", "yang", "dan", "atau", "untuk", "pada", "dalam", "dengan",
    "ini", "itu", "adalah", "sebagai", "kembali", "tentang", "oleh", "terhadap",
    "the", "a", "an", "in", "on", "at", "of", "for", "to", "and", "or", "with",
    "is", "are", "was", "were", "by", "as", "amid", "after", "over", "into",
}


def meaningful_tokens(title: str) -> set[str]:
    tokens = normalize_title(title).split()
    return {t for t in tokens if (len(t) > 2 or t.isdigit()) and t not in STOPWORDS}


def compute_title_similarity(title_a: str, title_b: str) -> float:
    tokens_a = meaningful_tokens(title_a)
    tokens_b = meaningful_tokens(title_b)
    if not tokens_a or not tokens_b:
        return 0.0

    # Distinct numbered series/reports (e.g. "Report 1" vs "Report 2") are not clones
    nums_a = {t for t in tokens_a if t.isdigit()}
    nums_b = {t for t in tokens_b if t.isdigit()}
    if nums_a and nums_b and nums_a != nums_b:
        return 0.0

    intersection = tokens_a & tokens_b
    if len(intersection) < 2 and tokens_a != tokens_b:
        return 0.0

    overlap_coeff = len(intersection) / min(len(tokens_a), len(tokens_b))
    jaccard = len(intersection) / len(tokens_a | tokens_b)
    sorted_a = " ".join(sorted(tokens_a))
    sorted_b = " ".join(sorted(tokens_b))
    seq_ratio = SequenceMatcher(None, sorted_a, sorted_b).ratio()

    return round((0.45 * seq_ratio) + (0.40 * overlap_coeff) + (0.15 * jaccard), 4)


class MultiLayerDeduplicator:
    """
    8-layer deduplication engine with inverted token index for fast similarity matching:
    1. DOI
    2. Original URL
    3. Canonical URL
    4. GUID RSS
    5. Normalized URL
    6. Title + Published Date key
    7. Fuzzy Title Similarity (cross-source clone detection)
    8. Content SHA-256 Hash
    """

    def __init__(self, similarity_threshold: float = 0.64):
        self.similarity_threshold = similarity_threshold
        self._seen_dois: dict[str, int | None] = {}
        self._seen_urls: dict[str, int | None] = {}
        self._seen_guids: dict[str, int | None] = {}
        self._seen_title_dates: dict[str, int | None] = {}
        self._seen_hashes: dict[str, int | None] = {}
        self._recent_titles: list[dict[str, Any]] = []
        self._token_index: dict[str, list[int]] = defaultdict(list)

    def _index_candidate(self, entry: dict[str, Any]) -> None:
        idx = len(self._recent_titles)
        self._recent_titles.append(entry)
        for tok in meaningful_tokens(entry.get("title", "")):
            self._token_index[tok].append(idx)

    def warm_recent_titles(self, recent_rows: list[dict[str, Any]]) -> None:
        self._recent_titles = []
        self._token_index.clear()
        for row in recent_rows[:500]:
            self._index_candidate(dict(row))

    def check_duplicate(self, item: dict[str, Any], repo=None) -> tuple[bool, str | None, int | None, float]:
        doi = item.get("doi") or ""
        if doi and doi in self._seen_dois:
            return True, "DOI", self._seen_dois[doi], 1.0

        for key_name, val in (
            ("ORIGINAL_URL", item.get("original_url") or ""),
            ("CANONICAL_URL", item.get("canonical_url") or ""),
            ("NORMALIZED_URL", item.get("normalized_url") or ""),
        ):
            if val and val in self._seen_urls:
                return True, key_name, self._seen_urls[val], 1.0

        guid = item.get("guid") or ""
        if guid and guid in self._seen_guids:
            return True, "GUID", self._seen_guids[guid], 1.0

        td_key = item.get("title_date_key") or ""
        if td_key and td_key in self._seen_title_dates:
            return True, "TITLE_DATE", self._seen_title_dates[td_key], 1.0

        c_hash = item.get("content_hash") or ""
        if c_hash and c_hash in self._seen_hashes:
            return True, "CONTENT_HASH", self._seen_hashes[c_hash], 1.0

        if repo is not None:
            db_match_type, db_id = repo.find_existing_duplicate(item)
            if db_match_type:
                return True, db_match_type, db_id, 1.0

        # 7. Fast inverted-index Title Similarity lookup
        title = item.get("title", "")
        pub_date = item.get("published_at", "")
        tokens = meaningful_tokens(title)
        if len(tokens) >= 2:
            candidate_hits: dict[int, int] = defaultdict(int)
            for tok in tokens:
                for cand_idx in self._token_index.get(tok, ()):
                    candidate_hits[cand_idx] += 1

            for cand_idx, shared_count in candidate_hits.items():
                if shared_count < 2:
                    continue
                candidate = self._recent_titles[cand_idx]
                cand_date = candidate.get("published_at", "")
                if pub_date and cand_date and pub_date[:7] != cand_date[:7]:
                    continue
                score = compute_title_similarity(title, candidate.get("title", ""))
                if score >= self.similarity_threshold:
                    cand_id = candidate.get("id")
                    return True, "TITLE_SIMILARITY", int(cand_id) if cand_id is not None else None, score

        return False, None, None, 0.0

    def register_saved(self, item: dict[str, Any], record_id: int | None = None) -> None:
        if item.get("doi"):
            self._seen_dois[item["doi"]] = record_id
        for u in (item.get("original_url"), item.get("canonical_url"), item.get("normalized_url")):
            if u:
                self._seen_urls[u] = record_id
        if item.get("guid"):
            self._seen_guids[item["guid"]] = record_id
        if item.get("title_date_key"):
            self._seen_title_dates[item["title_date_key"]] = record_id
        if item.get("content_hash"):
            self._seen_hashes[item["content_hash"]] = record_id

        if len(self._recent_titles) < 1500:
            self._index_candidate({
                "id": record_id,
                "title": item.get("title", ""),
                "published_at": item.get("published_at", ""),
            })
