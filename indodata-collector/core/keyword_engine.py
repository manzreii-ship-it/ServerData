import re
from typing import Iterable

BROAD_NEWS_INDICATORS = {
    "*",
    "all",
    "semua",
    "berita",
    "news",
    "terkini",
    "latest",
    "update",
    "headline",
    "indonesia",
    "nasional",
    "dunia",
    "world",
    "global",
}

NEWS_CONTEXT_STOPWORDS = {
    "dan", "atau", "yang", "di", "ke", "dari", "untuk", "pada", "dalam", "dengan",
    "the", "and", "or", "in", "on", "of", "for", "to", "with", "about", "amid",
}

SYNONYM_GROUPS: dict[str, list[str]] = {
    "berita": [
        "Berita", "News", "Indonesia", "Nasional", "Regional", "Daerah",
        "Ekonomi", "Politik", "Teknologi", "Pendidikan", "Olahraga", "Internasional",
        "Hukum", "Pemerintah", "Masyarakat", "Terkini",
    ],
    "news": [
        "News", "Berita", "Indonesia", "National", "Nasional", "World", "Internasional",
        "Economy", "Ekonomi", "Politics", "Politik", "Technology", "Teknologi",
        "Education", "Pendidikan", "Sports", "Olahraga", "Breaking",
    ],
    "indonesia": [
        "Indonesia", "Nasional", "Jakarta", "Pemerintah", "Daerah", "Regional",
        "Kementerian", "Presiden", "DPR", "Ekonomi", "Rupiah", "Pemda",
        "Jawa", "Sumatera", "Kalimantan", "Sulawesi", "Papua", "Nusantara",
    ],
    "nasional": [
        "Nasional", "National", "Indonesia", "Pemerintah", "Presiden", "Kementerian",
        "DPR", "Kebijakan", "Negara", "Masyarakat", "Publik", "Hukum",
    ],
    "regional": [
        "Regional", "Daerah", "Provinsi", "Pemda", "Gubernur", "Bupati", "Wali Kota",
        "Kota", "Kabupaten", "Jakarta", "Jawa", "Bandung", "Surabaya", "Semarang",
        "Medan", "Makassar", "Bali", "Kalimantan", "Sumatera", "Sulawesi", "Papua",
    ],
    "daerah": [
        "Daerah", "Regional", "Pemda", "Provinsi", "Kabupaten", "Kota",
        "Gubernur", "Bupati", "Wali Kota", "Warga", "Kecamatan", "Desa",
    ],
    "politik": [
        "Politik", "Politics", "Pemerintah", "Presiden", "Menteri", "DPR", "MPR",
        "Partai", "Pemilu", "Pilkada", "Kebijakan", "Parlemen", "Diplomasi",
        "Koalisi", "KPK", "Hukum", "Undang-Undang",
    ],
    "politics": [
        "Politics", "Politik", "Government", "Election", "Parliament", "Policy",
        "Diplomacy", "President", "Minister", "Legislation", "Governance",
    ],
    "conflict": [
        "Conflict", "Konflik", "War", "Perang", "Invasion", "Invasi", "Armed Conflict", "Military Conflict",
        "Civil War", "Russia Ukraine War", "Israel Palestine Conflict",
        "Perang Rusia Ukraina", "Konflik Timur Tengah", "Perselisihan", "Sengketa",
        "Ketegangan", "Bentrokan", "Serangan", "Serbuan", "Gencatan Senjata", "Krisis",
        "Militer", "Keamanan", "Pertahanan", "TNI", "Polri", "Ukraine", "Ukraina",
        "Russia", "Rusia", "Gaza", "Israel", "Palestine", "Palestina",
        "Middle East", "Timur Tengah", "Attack", "Clashes", "Ceasefire",
        "Tension", "Crisis", "Security", "Geopolitik", "Ketegangan Geopolitik",
        "Demonstrasi", "Ricuh", "Diplomasi", "Sanksi",
    ],
    "konflik": [
        "Konflik", "Conflict", "Perang", "War", "Invasi", "Invasion", "Armed Conflict",
        "Ketegangan Geopolitik", "Konflik Timur Tengah", "Perang Rusia Ukraina",
        "Perselisihan", "Sengketa", "Pertikaian", "Ketegangan", "Bentrokan", "Serangan",
        "Serbuan", "Baku Tembak", "Gencatan Senjata", "Krisis", "Militer", "Keamanan",
        "Pertahanan", "Ukraina", "Ukraine", "Rusia", "Russia", "Gaza", "Israel",
        "Palestina", "Palestine", "Timur Tengah", "Geopolitik", "Diplomasi", "Sanksi", "Papua", "Demo",
    ],
    "economy": [
        "Economy", "Ekonomi", "Inflation", "Inflasi", "Macroeconomics",
        "Pertumbuhan Ekonomi", "Monetary Policy", "Kebijakan Moneter",
        "Perdagangan", "Trade", "Ekspor", "Impor", "Investasi", "Investment",
        "Pasar", "Market", "Bank Sentral", "Bank Indonesia", "Rupiah", "IHSG",
        "Bursa", "Keuangan", "Finance", "Bisnis", "Business", "APBN", "Pajak", "UMKM",
    ],
    "ekonomi": [
        "Ekonomi", "Economy", "Inflasi", "Inflation", "Pertumbuhan Ekonomi",
        "Kebijakan Moneter", "Perdagangan", "Ekspor", "Impor", "Investasi",
        "Keuangan", "Finance", "Pasar", "Rupiah", "Bank Indonesia", "IHSG",
        "Bisnis", "Harga", "APBN", "Pajak", "UMKM", "Industri", "Energi",
    ],
    "bisnis": [
        "Bisnis", "Business", "Ekonomi", "Economy", "Perusahaan", "Korporasi",
        "Startup", "UMKM", "Investasi", "Saham", "Bursa", "Pasar Modal", "Syariah",
        "Wirausaha", "Entrepreneur", "Pendapatan", "Laba", "Industri", "Ritel",
    ],
    "business": [
        "Business", "Bisnis", "Corporate", "Company", "Startup", "Investment",
        "Market", "Finance", "Commerce", "Trade", "Entrepreneurship", "Retail",
    ],
    "hukum": [
        "Hukum", "Law", "Legal", "Pengadilan", "Mahkamah Agung", "MK", "KPK",
        "Kejaksaan", "Polri", "Polisi", "Jaksa", "Hakim", "Tersangka", "Korupsi",
        "Pidana", "Perdata", "Undang-Undang", "Regulasi", "KUHP", "Ham",
    ],
    "law": [
        "Law", "Hukum", "Legal", "Court", "Justice", "Legislation", "Regulation",
        "Crime", "Police", "Prosecution", "Corruption", "Constitution", "Human Rights",
    ],
    "lingkungan": [
        "Lingkungan", "Environment", "Iklim", "Perubahan Iklim", "Climate Change",
        "Hutan", "Kehutanan", "Konservasi", "Polusi", "Emisi", "Energi Terbarukan",
        "Bencana", "Banjir", "Longsor", "Karhutla", "Satwa", "Biodiversitas", "BMKG",
    ],
    "environment": [
        "Environment", "Lingkungan", "Climate", "Forest", "Conservation", "Pollution",
        "Sustainability", "Biodiversity", "Renewable Energy", "Ecology",
    ],
    "climate": [
        "Climate Change", "Perubahan Iklim", "Global Warming", "Pemanasan Global",
        "Renewable Energy", "Energi Terbarukan", "Carbon Emissions", "Emisi Karbon",
        "Lingkungan", "Environment", "Banjir", "Longsor", "Cuaca", "BMKG", "Bencana",
    ],
    "health": [
        "Public Health", "Kesehatan Masyarakat", "Epidemiology", "Pandemic", "Pandemi",
        "Clinical Research", "Kesehatan Global", "Kesehatan", "Health",
        "Rumah Sakit", "Dokter", "Obat", "Vaksin", "BPJS", "Kemenkes", "Nutrition",
    ],
    "kesehatan": [
        "Kesehatan", "Health", "Rumah Sakit", "Kemenkes", "BPJS", "Dokter",
        "Penyakit", "Vaksin", "Obat", "Gizi", "Masyarakat", "Medis", "Stunting", "Diet",
    ],
    "ai": [
        "Artificial Intelligence", "Kecerdasan Buatan", "Machine Learning",
        "Deep Learning", "Large Language Model", "Generative AI", "Otomasi",
        "Teknologi", "Digital",
    ],
    "technology": [
        "Technology", "Teknologi", "Cybersecurity", "Keamanan Siber",
        "Digital Transformation", "Transformasi Digital", "Inovasi", "Digital",
        "Internet", "Aplikasi", "Startup", "Siber", "Data", "Kominfo", "AI", "Gadget",
    ],
    "teknologi": [
        "Teknologi", "Technology", "Digital", "Internet", "Siber", "Keamanan Siber",
        "Aplikasi", "Startup", "Inovasi", "Kecerdasan Buatan", "AI", "Telekomunikasi",
        "Satelit", "Data", "Perangkat",
    ],
    "education": [
        "Education", "Pendidikan", "Higher Education", "Pendidikan Tinggi",
        "Pedagogy", "Kurikulum", "Sekolah", "Universitas", "Kampus",
        "Mahasiswa", "Siswa", "Guru", "Dosen", "Beasiswa", "Kemendikbud",
    ],
    "pendidikan": [
        "Pendidikan", "Education", "Sekolah", "Universitas", "Kampus",
        "Mahasiswa", "Siswa", "Pelajar", "Guru", "Dosen", "Kurikulum",
        "Beasiswa", "Riset", "Belajar", "SNBT", "PPDB",
    ],
    "olahraga": [
        "Olahraga", "Sports", "Sepak Bola", "Timnas", "Liga", "Badminton",
        "Bulu Tangkis", "PSSI", "MotoGP", "Basket", "Voli", "Atlet",
        "Pertandingan", "Piala", "Medali", "Klasemen", "Pemain", "Pelatih",
    ],
    "sports": [
        "Sports", "Olahraga", "Football", "Sepak Bola", "Soccer", "Match",
        "League", "Championship", "Athlete", "Tournament", "Olympic",
    ],
    "internasional": [
        "Internasional", "International", "Dunia", "World", "Global",
        "Luar Negeri", "PBB", "UN", "ASEAN", "Amerika", "Eropa", "Asia",
        "Timur Tengah", "Konflik", "Diplomasi", "KTT",
    ],
}


def expand_keyword(base_keyword: str) -> list[str]:
    clean = " ".join(base_keyword.strip().split())
    if not clean:
        return []
    key = clean.lower()
    variants: list[str] = [clean]

    if key in SYNONYM_GROUPS:
        variants.extend(SYNONYM_GROUPS[key])
    else:
        for group_key, group_vals in SYNONYM_GROUPS.items():
            if group_key in key or key in group_key or any(v.lower() == key for v in group_vals):
                variants.extend(group_vals)

    seen: set[str] = set()
    ordered: list[str] = []
    for v in variants:
        vl = v.lower()
        if vl not in seen:
            seen.add(vl)
            ordered.append(v)
    return ordered


def expand_keywords(raw_keywords: Iterable[str], already_checked: set[str] | None = None) -> list[str]:
    checked = {k.lower() for k in (already_checked or set())}
    result: list[str] = []
    seen: set[str] = set()
    for kw in raw_keywords:
        for variant in expand_keyword(kw):
            vl = variant.lower()
            if vl not in seen and vl not in checked:
                seen.add(vl)
                result.append(variant)
    return result


def is_broad_news_query(keywords: Iterable[str] | None) -> bool:
    kw_list = [str(k).strip().lower() for k in (keywords or []) if str(k).strip()]
    if not kw_list:
        return True
    if any(k in BROAD_NEWS_INDICATORS for k in kw_list):
        return True
    # Multi-category default search covering 3+ distinct topics also acts as general news collection
    if len(kw_list) >= 25:
        return True
    return False


def build_news_match_tokens(keywords: Iterable[str] | None) -> tuple[list[str], list[str]]:
    """
    Build both phrase keywords and individual root tokens (>=4 chars) so Indonesian
    affixes (ber-/me-/per-/-an) and contextual headline variations match reliably.
    """
    phrases: list[str] = []
    tokens: list[str] = []
    seen_p: set[str] = set()
    seen_t: set[str] = set()

    for raw in keywords or []:
        clean = str(raw).strip().lower()
        if not clean or clean == "*":
            continue
        if clean not in seen_p:
            seen_p.add(clean)
            phrases.append(clean)
        for tok in re.findall(r"[a-z0-9]{4,}", clean):
            if tok not in NEWS_CONTEXT_STOPWORDS and tok not in seen_t:
                seen_t.add(tok)
                tokens.append(tok)
    return phrases, tokens


def match_news_keywords(haystack: str, keywords: Iterable[str] | None) -> tuple[bool, list[str]]:
    """
    Contextual matcher for NEWS:
    - Broad queries (empty, berita, news, indonesia, nasional, dunia, multi-topik) pass all valid news items.
    - Specific topic queries match expanded phrases AND individual root tokens across title, body, tags, and URL.
    """
    if is_broad_news_query(keywords):
        phrases, _ = build_news_match_tokens(keywords)
        hits = [p for p in phrases if p in haystack][:10]
        return True, hits

    phrases, tokens = build_news_match_tokens(keywords)
    if not phrases and not tokens:
        return True, []

    matched: list[str] = []
    for p in phrases:
        if len(p) <= 4 and " " not in p:
            if re.search(rf"(?<![a-z0-9]){re.escape(p)}(?![a-z0-9])", haystack):
                matched.append(p)
        elif p in haystack:
            matched.append(p)

    if not matched:
        for tok in tokens:
            if tok in haystack:
                matched.append(tok)

    return len(matched) > 0, matched[:10]
