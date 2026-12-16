const SYNONYM_GROUPS: Record<string, string[]> = {
  berita: [
    'Berita', 'News', 'Indonesia', 'Nasional', 'Regional', 'Daerah',
    'Ekonomi', 'Politik', 'Teknologi', 'Pendidikan', 'Olahraga', 'Internasional',
    'Hukum', 'Pemerintah', 'Masyarakat', 'Terkini',
  ],
  news: [
    'News', 'Berita', 'Indonesia', 'National', 'Nasional', 'World', 'Internasional',
    'Economy', 'Ekonomi', 'Politics', 'Politik', 'Technology', 'Teknologi',
    'Education', 'Pendidikan', 'Sports', 'Olahraga', 'Breaking',
  ],
  indonesia: [
    'Indonesia', 'Nasional', 'Jakarta', 'Pemerintah', 'Daerah', 'Regional',
    'Kementerian', 'Presiden', 'DPR', 'Ekonomi', 'Rupiah', 'Pemda',
    'Jawa', 'Sumatera', 'Kalimantan', 'Sulawesi', 'Papua', 'Nusantara',
  ],
  nasional: [
    'Nasional', 'National', 'Indonesia', 'Pemerintah', 'Presiden', 'Kementerian',
    'DPR', 'Kebijakan', 'Negara', 'Masyarakat', 'Publik', 'Hukum',
  ],
  regional: [
    'Regional', 'Daerah', 'Provinsi', 'Pemda', 'Gubernur', 'Bupati', 'Wali Kota',
    'Kota', 'Kabupaten', 'Jakarta', 'Jawa', 'Bandung', 'Surabaya', 'Semarang',
    'Medan', 'Makassar', 'Bali', 'Kalimantan', 'Sumatera', 'Sulawesi', 'Papua',
  ],
  daerah: [
    'Daerah', 'Regional', 'Pemda', 'Provinsi', 'Kabupaten', 'Kota',
    'Gubernur', 'Bupati', 'Wali Kota', 'Warga', 'Kecamatan', 'Desa',
  ],
  politik: [
    'Politik', 'Politics', 'Pemerintah', 'Presiden', 'Menteri', 'DPR', 'MPR',
    'Partai', 'Pemilu', 'Pilkada', 'Kebijakan', 'Parlemen', 'Diplomasi',
    'Koalisi', 'KPK', 'Hukum', 'Undang-Undang',
  ],
  politics: [
    'Politics', 'Politik', 'Government', 'Election', 'Parliament', 'Policy',
    'Diplomacy', 'President', 'Minister', 'Legislation', 'Governance',
  ],
  conflict: [
    'Conflict', 'Konflik', 'War', 'Perang', 'Invasion', 'Invasi', 'Armed Conflict', 'Military Conflict',
    'Civil War', 'Russia Ukraine War', 'Israel Palestine Conflict',
    'Perang Rusia Ukraina', 'Konflik Timur Tengah', 'Perselisihan', 'Sengketa',
    'Ketegangan', 'Bentrokan', 'Serangan', 'Serbuan', 'Gencatan Senjata', 'Krisis',
    'Militer', 'Keamanan', 'Pertahanan', 'TNI', 'Polri', 'Ukraine', 'Ukraina',
    'Russia', 'Rusia', 'Gaza', 'Israel', 'Palestine', 'Palestina',
    'Middle East', 'Timur Tengah', 'Attack', 'Clashes', 'Ceasefire',
    'Tension', 'Crisis', 'Security', 'Geopolitik', 'Ketegangan Geopolitik',
    'Demonstrasi', 'Ricuh', 'Diplomasi', 'Sanksi',
  ],
  konflik: [
    'Konflik', 'Conflict', 'Perang', 'War', 'Invasi', 'Invasion', 'Armed Conflict',
    'Ketegangan Geopolitik', 'Konflik Timur Tengah', 'Perang Rusia Ukraina',
    'Perselisihan', 'Sengketa', 'Pertikaian', 'Ketegangan', 'Bentrokan', 'Serangan',
    'Serbuan', 'Baku Tembak', 'Gencatan Senjata', 'Krisis', 'Militer', 'Keamanan',
    'Pertahanan', 'Ukraina', 'Ukraine', 'Rusia', 'Russia', 'Gaza', 'Israel',
    'Palestina', 'Palestine', 'Timur Tengah', 'Geopolitik', 'Diplomasi', 'Sanksi', 'Papua', 'Demo',
  ],
  economy: [
    'Economy', 'Ekonomi', 'Inflation', 'Inflasi', 'Macroeconomics',
    'Pertumbuhan Ekonomi', 'Monetary Policy', 'Kebijakan Moneter',
    'Perdagangan', 'Trade', 'Ekspor', 'Impor', 'Investasi', 'Investment',
    'Pasar', 'Market', 'Bank Sentral', 'Bank Indonesia', 'Rupiah', 'IHSG',
    'Bursa', 'Keuangan', 'Finance', 'Bisnis', 'Business', 'APBN', 'Pajak', 'UMKM',
  ],
  ekonomi: [
    'Ekonomi', 'Economy', 'Inflasi', 'Inflation', 'Pertumbuhan Ekonomi',
    'Kebijakan Moneter', 'Perdagangan', 'Ekspor', 'Impor', 'Investasi',
    'Keuangan', 'Finance', 'Pasar', 'Rupiah', 'Bank Indonesia', 'IHSG',
    'Bisnis', 'Harga', 'APBN', 'Pajak', 'UMKM', 'Industri', 'Energi',
  ],
  bisnis: [
    'Bisnis', 'Business', 'Ekonomi', 'Economy', 'Perusahaan', 'Korporasi',
    'Startup', 'UMKM', 'Investasi', 'Saham', 'Bursa', 'Pasar Modal', 'Syariah',
    'Wirausaha', 'Entrepreneur', 'Pendapatan', 'Laba', 'Industri', 'Ritel',
  ],
  business: [
    'Business', 'Bisnis', 'Corporate', 'Company', 'Startup', 'Investment',
    'Market', 'Finance', 'Commerce', 'Trade', 'Entrepreneurship', 'Retail',
  ],
  hukum: [
    'Hukum', 'Law', 'Legal', 'Pengadilan', 'Mahkamah Agung', 'MK', 'KPK',
    'Kejaksaan', 'Polri', 'Polisi', 'Jaksa', 'Hakim', 'Tersangka', 'Korupsi',
    'Pidana', 'Perdata', 'Undang-Undang', 'Regulasi', 'KUHP', 'Ham',
  ],
  law: [
    'Law', 'Hukum', 'Legal', 'Court', 'Justice', 'Legislation', 'Regulation',
    'Crime', 'Police', 'Prosecution', 'Corruption', 'Constitution', 'Human Rights',
  ],
  lingkungan: [
    'Lingkungan', 'Environment', 'Iklim', 'Perubahan Iklim', 'Climate Change',
    'Hutan', 'Kehutanan', 'Konservasi', 'Polusi', 'Emisi', 'Energi Terbarukan',
    'Bencana', 'Banjir', 'Longsor', 'Karhutla', 'Satwa', 'Biodiversitas', 'BMKG',
  ],
  environment: [
    'Environment', 'Lingkungan', 'Climate', 'Forest', 'Conservation', 'Pollution',
    'Sustainability', 'Biodiversity', 'Renewable Energy', 'Ecology',
  ],
  climate: [
    'Climate Change', 'Perubahan Iklim', 'Global Warming', 'Pemanasan Global',
    'Renewable Energy', 'Energi Terbarukan', 'Carbon Emissions', 'Emisi Karbon',
    'Lingkungan', 'Environment', 'Banjir', 'Longsor', 'Cuaca', 'BMKG', 'Bencana',
  ],
  health: [
    'Public Health', 'Kesehatan Masyarakat', 'Epidemiology', 'Pandemic', 'Pandemi',
    'Clinical Research', 'Kesehatan Global', 'Kesehatan', 'Health',
    'Rumah Sakit', 'Dokter', 'Obat', 'Vaksin', 'BPJS', 'Kemenkes', 'Nutrition',
  ],
  kesehatan: [
    'Kesehatan', 'Health', 'Rumah Sakit', 'Kemenkes', 'BPJS', 'Dokter',
    'Penyakit', 'Vaksin', 'Obat', 'Gizi', 'Masyarakat', 'Medis', 'Stunting', 'Diet',
  ],
  ai: [
    'Artificial Intelligence', 'Kecerdasan Buatan', 'Machine Learning',
    'Deep Learning', 'Large Language Model', 'Generative AI', 'Otomasi',
    'Teknologi', 'Digital',
  ],
  technology: [
    'Technology', 'Teknologi', 'Cybersecurity', 'Keamanan Siber',
    'Digital Transformation', 'Transformasi Digital', 'Inovasi', 'Digital',
    'Internet', 'Aplikasi', 'Startup', 'Siber', 'Data', 'Kominfo', 'AI', 'Gadget',
  ],
  teknologi: [
    'Teknologi', 'Technology', 'Digital', 'Internet', 'Siber', 'Keamanan Siber',
    'Aplikasi', 'Startup', 'Inovasi', 'Kecerdasan Buatan', 'AI', 'Telekomunikasi',
    'Satelit', 'Data', 'Perangkat',
  ],
  education: [
    'Education', 'Pendidikan', 'Higher Education', 'Pendidikan Tinggi',
    'Pedagogy', 'Kurikulum', 'Sekolah', 'Universitas', 'Kampus',
    'Mahasiswa', 'Siswa', 'Guru', 'Dosen', 'Beasiswa', 'Kemendikbud',
  ],
  pendidikan: [
    'Pendidikan', 'Education', 'Sekolah', 'Universitas', 'Kampus',
    'Mahasiswa', 'Siswa', 'Pelajar', 'Guru', 'Dosen', 'Kurikulum',
    'Beasiswa', 'Riset', 'Belajar', 'SNBT', 'PPDB',
  ],
  olahraga: [
    'Olahraga', 'Sports', 'Sepak Bola', 'Timnas', 'Liga', 'Badminton',
    'Bulu Tangkis', 'PSSI', 'MotoGP', 'Basket', 'Voli', 'Atlet',
    'Pertandingan', 'Piala', 'Medali', 'Klasemen', 'Pemain', 'Pelatih',
  ],
  sports: [
    'Sports', 'Olahraga', 'Football', 'Sepak Bola', 'Soccer', 'Match',
    'League', 'Championship', 'Athlete', 'Tournament', 'Olympic',
  ],
  internasional: [
    'Internasional', 'International', 'Dunia', 'World', 'Global',
    'Luar Negeri', 'PBB', 'UN', 'ASEAN', 'Amerika', 'Eropa', 'Asia',
    'Timur Tengah', 'Konflik', 'Diplomasi', 'KTT',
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
