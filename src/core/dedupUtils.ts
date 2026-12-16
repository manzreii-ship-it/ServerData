import type { DataCategory, RawScrapedItem } from './types.ts';

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
  'ref',
  'source',
  'spm',
]);

const STOPWORDS = new Set([
  'di', 'ke', 'dari', 'yang', 'dan', 'atau', 'untuk', 'pada', 'dalam', 'dengan',
  'ini', 'itu', 'adalah', 'sebagai', 'kembali', 'tentang', 'oleh', 'terhadap',
  'the', 'a', 'an', 'in', 'on', 'at', 'of', 'for', 'to', 'and', 'or', 'with',
  'is', 'are', 'was', 'were', 'by', 'as', 'amid', 'after', 'over', 'into',
]);

export function normalizeWhitespace(text: string | undefined | null): string {
  if (!text) return '';
  return String(text).replace(/\s+/g, ' ').trim();
}

export function normalizeUrl(raw: string | undefined | null): string {
  if (!raw) return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    let host = parsed.hostname.toLowerCase();
    if (host.startsWith('www.')) host = host.slice(4);
    const params = Array.from(parsed.searchParams.entries())
      .filter(([k]) => !TRACKING_PARAMS.has(k.toLowerCase()))
      .sort(([a], [b]) => a.localeCompare(b));
    const search = params.length > 0 ? `?${new URLSearchParams(params).toString()}` : '';
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `https://${host}${pathname}${search}`;
  } catch {
    return '';
  }
}

export function normalizeDoi(doi: string | undefined | null): string {
  if (!doi) return '';
  return doi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, '')
    .replace(/\/+$/, '');
}

export function normalizeTitle(title: string | undefined | null): string {
  if (!title) return '';
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ID_MONTHS: Record<string, number> = {
  januari: 1, jan: 1,
  februari: 2, feb: 2,
  maret: 3, mar: 3,
  april: 4, apr: 4,
  mei: 5, may: 5,
  juni: 6, jun: 6,
  juli: 7, jul: 7,
  agustus: 8, agu: 8, ags: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, okt: 10, oct: 10,
  november: 11, nov: 11, nop: 11,
  desember: 12, des: 12, dec: 12,
};

export function parseDateIso(raw: string | undefined | null): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  const isoMatch = trimmed.match(/\b(19|20)\d{2}-\d{2}-\d{2}\b/);
  if (isoMatch) return isoMatch[0];

  const slashMatch = trimmed.match(/\b((?:19|20)\d{2})\/(\d{2})\/(\d{2})\b/);
  if (slashMatch) return `${slashMatch[1]}-${slashMatch[2]}-${slashMatch[3]}`;

  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }

  const indoMatch = trimmed.toLowerCase().match(/\b(\d{1,2})\s+([a-z]+)\s+((?:19|20)\d{2})\b/);
  if (indoMatch) {
    const day = Number(indoMatch[1]);
    const mon = ID_MONTHS[indoMatch[2]];
    const year = Number(indoMatch[3]);
    if (mon && day >= 1 && day <= 31) {
      return `${year}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const yearMatch = trimmed.match(/\b(19|20)\d{2}\b/);
  return yearMatch ? yearMatch[0] : '';
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function meaningfulTokens(title: string): Set<string> {
  const tokens = normalizeTitle(title).split(' ');
  return new Set(tokens.filter((t) => (t.length > 2 || /^\d+$/.test(t)) && !STOPWORDS.has(t)));
}

function levenshteinSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const maxLen = Math.max(a.length, b.length);
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = Math.min(prev, dp[j - 1], dp[j]) + 1;
      }
      prev = temp;
    }
  }
  return 1 - dp[b.length] / maxLen;
}

export function computeTitleSimilarity(titleA: string, titleB: string): number {
  const tokA = meaningfulTokens(titleA);
  const tokB = meaningfulTokens(titleB);
  if (tokA.size === 0 || tokB.size === 0) return 0;

  const numsA = Array.from(tokA).filter((t) => /^\d+$/.test(t));
  const numsB = Array.from(tokB).filter((t) => /^\d+$/.test(t));
  if (numsA.length > 0 && numsB.length > 0 && numsA.join(',') !== numsB.join(',')) {
    return 0;
  }

  let shared = 0;
  for (const t of tokA) {
    if (tokB.has(t)) shared++;
  }
  if (shared < 2 && normalizeTitle(titleA) !== normalizeTitle(titleB)) return 0;

  const overlap = shared / Math.min(tokA.size, tokB.size);
  const jaccard = shared / (tokA.size + tokB.size - shared);
  const sortedA = Array.from(tokA).sort().join(' ');
  const sortedB = Array.from(tokB).sort().join(' ');
  const seq = levenshteinSimilarity(sortedA, sortedB);

  return Number((0.45 * seq + 0.4 * overlap + 0.15 * jaccard).toFixed(4));
}

export interface ValidatedRecordPayload {
  title: string;
  description: string;
  content: string;
  category: DataCategory;
  sourceName: string;
  originalUrl: string;
  canonicalUrl: string;
  normalizedUrl: string;
  doi: string;
  guid: string;
  author: string;
  publishedAt: string;
  language: string;
  keywords: string[];
  contentHash: string;
  titleDateKey: string;
}

export async function validateAndEnrichItem(
  raw: RawScrapedItem,
): Promise<{ valid: true; payload: ValidatedRecordPayload } | { valid: false; reason: string }> {
  const title = normalizeWhitespace(raw.title).slice(0, 500);
  if (title.length < 8) {
    return { valid: false, reason: 'Judul kosong atau terlalu pendek.' };
  }

  if (!['ARTICLE', 'JOURNAL', 'NEWS'].includes(raw.category)) {
    return { valid: false, reason: 'Kategori tidak valid.' };
  }

  const sourceName = normalizeWhitespace(raw.sourceName).slice(0, 200);
  if (!sourceName) {
    return { valid: false, reason: 'Nama sumber kosong.' };
  }

  const originalUrl = normalizeWhitespace(raw.originalUrl).slice(0, 2000);
  const canonicalUrl = normalizeWhitespace(raw.canonicalUrl || originalUrl).slice(0, 2000);
  const normalizedUrl = normalizeUrl(canonicalUrl || originalUrl).slice(0, 2000);
  const doi = normalizeDoi(raw.doi).slice(0, 256);
  const guid = normalizeWhitespace(raw.guid).slice(0, 500);

  if (!doi && !normalizedUrl && !guid) {
    return { valid: false, reason: 'Identitas tidak mencukupi (DOI, URL, dan GUID kosong).' };
  }

  const description = normalizeWhitespace(raw.description).slice(0, 4000);
  const content = normalizeWhitespace(raw.content || description).slice(0, 20000);
  if (!description && !content) {
    return { valid: false, reason: 'Deskripsi dan konten kosong.' };
  }

  const publishedAt = parseDateIso(raw.publishedAt).slice(0, 64);
  const normTitle = normalizeTitle(title);
  const titleDateKey = await sha256Hex(`${normTitle}::${publishedAt || 'undated'}`);
  const contentHash = await sha256Hex(`${normTitle}|${content.slice(0, 2000)}`);

  return {
    valid: true,
    payload: {
      title,
      description,
      content,
      category: raw.category,
      sourceName,
      originalUrl,
      canonicalUrl,
      normalizedUrl,
      doi,
      guid,
      author: normalizeWhitespace(raw.author).slice(0, 300),
      publishedAt,
      language: (normalizeWhitespace(raw.language || 'en').toLowerCase() || 'en').slice(0, 16),
      keywords: (raw.keywords || []).map((k) => normalizeWhitespace(k)).filter(Boolean).slice(0, 25),
      contentHash,
      titleDateKey,
    },
  };
}
