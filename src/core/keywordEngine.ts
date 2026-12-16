const SYNONYM_GROUPS: Record<string, string[]> = {
  conflict: [
    'Conflict',
    'Konflik',
    'War',
    'Perang',
    'Armed Conflict',
    'Military Conflict',
    'Civil War',
    'Russia Ukraine War',
    'Israel Palestine Conflict',
    'Perang Rusia Ukraina',
    'Konflik Timur Tengah',
    'Perselisihan',
    'Sengketa',
    'Ketegangan',
    'Bentrokan',
    'Serangan',
    'Gencatan Senjata',
    'Krisis',
    'Militer',
    'Keamanan',
    'Ukraine',
    'Ukraina',
    'Russia',
    'Rusia',
    'Gaza',
    'Israel',
    'Palestine',
    'Palestina',
    'Middle East',
    'Timur Tengah',
    'Attack',
    'Clashes',
    'Ceasefire',
    'Tension',
    'Crisis',
    'Security',
  ],
  konflik: [
    'Konflik',
    'Conflict',
    'Perang',
    'War',
    'Armed Conflict',
    'Ketegangan Geopolitik',
    'Konflik Timur Tengah',
    'Perang Rusia Ukraina',
    'Perselisihan',
    'Sengketa',
    'Ketegangan',
    'Bentrokan',
    'Serangan',
    'Gencatan Senjata',
    'Krisis',
    'Militer',
    'Keamanan',
    'Ukraina',
    'Ukraine',
    'Rusia',
    'Russia',
    'Gaza',
    'Israel',
    'Palestina',
    'Palestine',
  ],
  economy: [
    'Economy',
    'Ekonomi',
    'Inflation',
    'Inflasi',
    'Macroeconomics',
    'Pertumbuhan Ekonomi',
    'Monetary Policy',
    'Kebijakan Moneter',
    'Perdagangan',
    'Trade',
    'Ekspor',
    'Investasi',
    'Investment',
    'Pasar',
    'Market',
    'Bank Sentral',
  ],
  ekonomi: [
    'Ekonomi',
    'Economy',
    'Inflasi',
    'Inflation',
    'Pertumbuhan Ekonomi',
    'Kebijakan Moneter',
    'Perdagangan Global',
    'Ekspor',
    'Investasi',
    'Keuangan',
    'Finance',
    'Pasar',
  ],
  climate: [
    'Climate Change',
    'Perubahan Iklim',
    'Global Warming',
    'Pemanasan Global',
    'Renewable Energy',
    'Energi Terbarukan',
    'Carbon Emissions',
    'Emisi Karbon',
    'Lingkungan',
    'Environment',
    'Banjir',
    'Cuaca',
  ],
  health: [
    'Public Health',
    'Kesehatan Masyarakat',
    'Epidemiology',
    'Pandemic',
    'Pandemi',
    'Clinical Research',
    'Kesehatan Global',
    'Kesehatan',
    'Health',
    'Rumah Sakit',
    'Vaksin',
  ],
  ai: [
    'Artificial Intelligence',
    'Kecerdasan Buatan',
    'Machine Learning',
    'Deep Learning',
    'Large Language Model',
    'Generative AI',
    'Otomasi',
  ],
  technology: [
    'Technology',
    'Teknologi',
    'Cybersecurity',
    'Keamanan Siber',
    'Digital Transformation',
    'Transformasi Digital',
    'Inovasi',
    'Digital',
  ],
  education: [
    'Education',
    'Pendidikan',
    'Higher Education',
    'Pendidikan Tinggi',
    'Pedagogy',
    'Kurikulum',
    'Sekolah',
    'Universitas',
  ],
};

export function expandSmartKeyword(base: string): string[] {
  const clean = base.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const lower = clean.toLowerCase();
  const variants: string[] = [clean];

  if (SYNONYM_GROUPS[lower]) {
    variants.push(...SYNONYM_GROUPS[lower]);
  } else {
    for (const [groupKey, groupVals] of Object.entries(SYNONYM_GROUPS)) {
      if (groupKey.includes(lower) || lower.includes(groupKey) || groupVals.some((v) => v.toLowerCase() === lower)) {
        variants.push(...groupVals);
      }
    }
  }

  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const v of variants) {
    const vl = v.toLowerCase();
    if (!seen.has(vl)) {
      seen.add(vl);
      deduped.push(v);
    }
  }
  return deduped;
}

export function expandSmartKeywords(input: string, alreadyChecked: string[] = []): string[] {
  const checkedSet = new Set(alreadyChecked.map((k) => k.toLowerCase()));
  const baseTerms = input
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const result: string[] = [];

  for (const term of baseTerms) {
    for (const v of expandSmartKeyword(term)) {
      const vl = v.toLowerCase();
      if (!seen.has(vl) && !checkedSet.has(vl)) {
        seen.add(vl);
        result.push(v);
      }
    }
  }
  return result;
}
