export type DataCategory = 'ARTICLE' | 'JOURNAL' | 'NEWS';
export type SourceType = 'API' | 'RSS' | 'SITEMAP' | 'ARCHIVE';
export type JobStatus = 'IDLE' | 'RUNNING' | 'PAUSED' | 'STOPPED' | 'COMPLETED' | 'FAILED';
export type MatchLayerType =
  | 'DOI'
  | 'ORIGINAL_URL'
  | 'CANONICAL_URL'
  | 'GUID'
  | 'NORMALIZED_URL'
  | 'TITLE_DATE'
  | 'TITLE_SIMILARITY'
  | 'CONTENT_HASH';

export interface CollectedRecord {
  id?: string;
  ownerId: string;
  jobId: string;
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
  collectedAt: unknown;
  language: string;
  keywords: string[];
  contentHash: string;
  titleDateKey: string;
}

export interface SourceEntry {
  id: string;
  ownerId: string;
  name: string;
  category: DataCategory;
  sourceType: SourceType;
  url: string;
  isActive: boolean;
  foundCount: number;
  savedCount: number;
  duplicateCount: number;
  filteredCount?: number;
  errorCount: number;
  lastCursor: string;
  lastError: string;
  lastCheckedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CollectionJob {
  id: string;
  ownerId: string;
  targetCount: number;
  batchSize: number;
  keywords: string[];
  categories: DataCategory[];
  status: JobStatus;
  foundCount: number;
  savedCount: number;
  articleCount: number;
  journalCount: number;
  newsCount: number;
  duplicateCount: number;
  filteredCount?: number;
  invalidCount: number;
  errorCount: number;
  activeSourceName: string;
  lastMessage: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CollectionCheckpoint {
  id: string;
  ownerId: string;
  jobId: string;
  lastBatchNumber: number;
  savedTotal: number;
  articleTotal: number;
  journalTotal: number;
  newsTotal: number;
  duplicateTotal: number;
  invalidTotal: number;
  errorTotal: number;
  lastSourceIndex: number;
  checkedKeywords: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DuplicateLog {
  id?: string;
  ownerId: string;
  jobId: string;
  title: string;
  sourceName: string;
  category: DataCategory;
  matchType: MatchLayerType;
  matchedRecordId: string;
  similarityScore: number;
  originalUrl: string;
  createdAt?: unknown;
}

export interface ScrapingError {
  id?: string;
  ownerId: string;
  jobId: string;
  sourceId: string;
  sourceName: string;
  url: string;
  errorMessage: string;
  statusCode: number;
  createdAt?: unknown;
}

export interface SearchHistoryEntry {
  id: string;
  ownerId: string;
  baseKeyword: string;
  expandedKeywords: string[];
  totalFound: number;
  totalSaved: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CollectorSettings {
  ownerId: string;
  defaultTarget: number;
  defaultBatchSize: number;
  rateLimitMs: number;
  similarityThreshold: number;
  respectRobotsTxt: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RawScrapedItem {
  title: string;
  description: string;
  content: string;
  category: DataCategory;
  sourceName: string;
  originalUrl: string;
  canonicalUrl: string;
  doi: string;
  guid: string;
  author: string;
  publishedAt: string;
  language: string;
  keywords: string[];
}
