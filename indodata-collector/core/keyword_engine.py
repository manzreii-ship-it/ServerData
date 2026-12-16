from typing import Iterable

SYNONYM_GROUPS: dict[str, list[str]] = {
    "conflict": [
        "Conflict",
        "Konflik",
        "War",
        "Perang",
        "Armed Conflict",
        "Military Conflict",
        "Civil War",
        "Russia Ukraine War",
        "Israel Palestine Conflict",
        "Perang Rusia Ukraina",
        "Konflik Timur Tengah",
        "Perselisihan",
        "Sengketa",
        "Ketegangan",
        "Bentrokan",
        "Serangan",
        "Gencatan Senjata",
        "Krisis",
        "Militer",
        "Keamanan",
        "Ukraine",
        "Ukraina",
        "Russia",
        "Rusia",
        "Gaza",
        "Israel",
        "Palestine",
        "Palestina",
        "Middle East",
        "Timur Tengah",
        "Attack",
        "Clashes",
        "Ceasefire",
        "Tension",
        "Crisis",
        "Security",
    ],
    "konflik": [
        "Konflik",
        "Conflict",
        "Perang",
        "War",
        "Armed Conflict",
        "Ketegangan Geopolitik",
        "Konflik Timur Tengah",
        "Perang Rusia Ukraina",
        "Perselisihan",
        "Sengketa",
        "Ketegangan",
        "Bentrokan",
        "Serangan",
        "Gencatan Senjata",
        "Krisis",
        "Militer",
        "Keamanan",
        "Ukraina",
        "Ukraine",
        "Rusia",
        "Russia",
        "Gaza",
        "Israel",
        "Palestina",
        "Palestine",
    ],
    "economy": [
        "Economy",
        "Ekonomi",
        "Inflation",
        "Inflasi",
        "Macroeconomics",
        "Pertumbuhan Ekonomi",
        "Monetary Policy",
        "Kebijakan Moneter",
        "Perdagangan",
        "Trade",
        "Ekspor",
        "Investasi",
        "Investment",
        "Pasar",
        "Market",
        "Bank Sentral",
    ],
    "ekonomi": [
        "Ekonomi",
        "Economy",
        "Inflasi",
        "Inflation",
        "Pertumbuhan Ekonomi",
        "Kebijakan Moneter",
        "Perdagangan Global",
        "Ekspor",
        "Investasi",
        "Keuangan",
        "Finance",
        "Pasar",
    ],
    "climate": [
        "Climate Change",
        "Perubahan Iklim",
        "Global Warming",
        "Pemanasan Global",
        "Renewable Energy",
        "Energi Terbarukan",
        "Carbon Emissions",
        "Emisi Karbon",
        "Lingkungan",
        "Environment",
        "Banjir",
        "Cuaca",
    ],
    "health": [
        "Public Health",
        "Kesehatan Masyarakat",
        "Epidemiology",
        "Pandemic",
        "Pandemi",
        "Clinical Research",
        "Kesehatan Global",
        "Kesehatan",
        "Health",
        "Rumah Sakit",
        "Vaksin",
    ],
    "ai": [
        "Artificial Intelligence",
        "Kecerdasan Buatan",
        "Machine Learning",
        "Deep Learning",
        "Large Language Model",
        "Generative AI",
        "Otomasi",
    ],
    "technology": [
        "Technology",
        "Teknologi",
        "Cybersecurity",
        "Keamanan Siber",
        "Digital Transformation",
        "Transformasi Digital",
        "Inovasi",
        "Digital",
    ],
    "education": [
        "Education",
        "Pendidikan",
        "Higher Education",
        "Pendidikan Tinggi",
        "Pedagogy",
        "Kurikulum",
        "Sekolah",
        "Universitas",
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
            if group_key in key or any(v.lower() == key for v in group_vals):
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
