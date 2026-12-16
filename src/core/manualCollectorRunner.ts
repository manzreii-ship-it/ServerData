import { validateAndEnrichItem } from './dedupUtils.ts';
import {
  checkAndPersistRecord,
  listRecentTitlesForSimilarity,
  logDuplicate,
  logScrapingError,
  recordSearchHistory,
  saveBatchAndUpdateCheckpoint,
  updateJobStatus,
  updateSourceStats,
} from './firestoreService.ts';
import type {
  CollectionCheckpoint,
  CollectionJob,
  CollectorSettings,
  DataCategory,
  RawScrapedItem,
  SourceEntry,
} from './types.ts';

export interface BatchEventLog {
  batchNumber: number;
  sourceName: string;
  category: string;
  found: number;
  saved: number;
  duplicate: number;
  invalid: number;
  error: number;
  message: string;
}

export interface ActivitySnapshot {
  statusLabel: string;
  category: string;
  sourceName: string;
  batchNumber: number;
  keywordLabel: string;
  found: number;
  saved: number;
  duplicate: number;
  invalid: number;
  error: number;
  errorMessage: string;
  totalSaved: number;
  targetCount: number;
  percentage: number;
}

export type ControlSignal = 'RUN' | 'PAUSE' | 'STOP';

export function interleaveSourcesByCategory(sources: SourceEntry[]): SourceEntry[] {
  const buckets: Record<DataCategory, SourceEntry[]> = {
    ARTICLE: [],
    JOURNAL: [],
    NEWS: [],
  };
  const extras: SourceEntry[] = [];
  for (const s of sources) {
    if (s.category in buckets) {
      buckets[s.category].push(s);
    } else {
      extras.push(s);
    }
  }
  const order: DataCategory[] = ['ARTICLE', 'JOURNAL', 'NEWS'];
  const maxLen = Math.max(buckets.ARTICLE.length, buckets.JOURNAL.length, buckets.NEWS.length, 0);
  const interleaved: SourceEntry[] = [];
  for (let i = 0; i < maxLen; i += 1) {
    for (const cat of order) {
      if (i < buckets[cat].length) {
        interleaved.push(buckets[cat][i]);
      }
    }
  }
  return [...interleaved, ...extras];
}

function getCategoryActivityStatus(category: string): string {
  if (category === 'NEWS') return 'SEDANG MENGAMBIL BERITA';
  if (category === 'JOURNAL') return 'SEDANG MENGAMBIL JURNAL';
  if (category === 'ARTICLE') return 'SEDANG MENGAMBIL ARTIKEL';
  return 'SEDANG MENGAMBIL DATA';
}

function calcPct(saved: number, target: number): number {
  if (target <= 0) return 0;
  return Math.min(100, Number(((saved / target) * 100).toFixed(1)));
}

export async function runManualCollectionLoop(params: {
  uid: string;
  job: CollectionJob;
  checkpoint: CollectionCheckpoint;
  sources: SourceEntry[];
  settings: CollectorSettings;
  baseKeywordInput: string;
  getControlSignal: () => ControlSignal;
  onProgress: (job: CollectionJob, checkpoint: CollectionCheckpoint, log?: BatchEventLog) => void;
  onActivityUpdate?: (snapshot: ActivitySnapshot) => void;
}): Promise<CollectionJob> {
  const { uid, sources, settings, baseKeywordInput, getControlSignal, onProgress, onActivityUpdate } = params;
  let currentJob = { ...params.job };
  let currentCp = { ...params.checkpoint };

  const filteredSources = sources.filter(
    (s) => s.isActive && currentJob.categories.includes(s.category),
  );
  const activeSources = interleaveSourcesByCategory(filteredSources);
  const keywordLabel = currentJob.keywords.slice(0, 3).join(', ') || 'world';

  if (activeSources.length === 0) {
    const msg = 'Tidak ada sumber aktif untuk kategori yang dipilih.';
    await updateJobStatus(uid, currentJob.id, 'STOPPED', msg);
    currentJob = { ...currentJob, status: 'STOPPED', lastMessage: msg };
    onProgress(currentJob, currentCp);
    return currentJob;
  }

  onActivityUpdate?.({
    statusLabel: 'SEDANG MENGAMBIL DATA',
    category: currentJob.categories.join(', '),
    sourceName: 'Menyiapkan rotasi sumber...',
    batchNumber: currentCp.lastBatchNumber + 1,
    keywordLabel,
    found: 0,
    saved: currentJob.savedCount,
    duplicate: currentJob.duplicateCount,
    invalid: currentJob.invalidCount,
    error: currentJob.errorCount,
    errorMessage: '',
    totalSaved: currentJob.savedCount,
    targetCount: currentJob.targetCount,
    percentage: calcPct(currentJob.savedCount, currentJob.targetCount),
  });

  const recentTitles = await listRecentTitlesForSimilarity(uid);
  const sessionCache = {
    seenKeys: new Set<string>(),
    recentTitles,
  };

  const sourceList = activeSources.map((s) => ({ ...s }));
  const sourceCursors = new Map<string, string>(sourceList.map((s) => [s.id, s.lastCursor || '']));
  const exhaustedIds = new Set<string>();
  const failedNewsSources: Array<{ name: string; error: string }> = [];
  let succeededNewsCount = 0;

  let sourceIdx = currentCp.lastSourceIndex % sourceList.length;
  let batchNum = currentCp.lastBatchNumber;

  while (currentJob.savedCount < currentJob.targetCount) {
    const sig = getControlSignal();
    if (sig === 'PAUSE') {
      const msg = 'Dijeda oleh pengguna. Checkpoint tersimpan permanen.';
      await updateJobStatus(uid, currentJob.id, 'PAUSED', msg);
      currentJob = { ...currentJob, status: 'PAUSED', lastMessage: msg };
      onProgress(currentJob, currentCp);
      return currentJob;
    }
    if (sig === 'STOP') {
      const msg = 'Dihentikan oleh pengguna. Data yang tersimpan tetap aman.';
      await updateJobStatus(uid, currentJob.id, 'STOPPED', msg);
      currentJob = { ...currentJob, status: 'STOPPED', lastMessage: msg };
      onProgress(currentJob, currentCp);
      return currentJob;
    }

    if (exhaustedIds.size >= sourceList.length) {
      let msg = `Seluruh sumber tersedia telah diperiksa. Terkumpul ${currentJob.savedCount} dari target ${currentJob.targetCount}.`;
      if (currentJob.categories.includes('NEWS') && succeededNewsCount === 0 && failedNewsSources.length > 0) {
        const causes = failedNewsSources
          .slice(0, 4)
          .map((f) => `${f.name}: ${f.error}`)
          .join('; ');
        msg = `${msg} Semua sumber berita gagal diakses (${causes}).`;
      }
      await updateJobStatus(uid, currentJob.id, 'STOPPED', msg);
      currentJob = { ...currentJob, status: 'STOPPED', lastMessage: msg };
      onProgress(currentJob, currentCp);
      return currentJob;
    }

    const src = sourceList[sourceIdx];
    const nextIdx = (sourceIdx + 1) % sourceList.length;
    sourceIdx = nextIdx;

    if (exhaustedIds.has(src.id)) {
      continue;
    }

    batchNum += 1;
    const cursor = sourceCursors.get(src.id) || '';
    const remainingTarget = currentJob.targetCount - currentJob.savedCount;
    const fetchLimit = Math.min(currentJob.batchSize, Math.max(20, remainingTarget), 50);

    onActivityUpdate?.({
      statusLabel: getCategoryActivityStatus(src.category),
      category: src.category,
      sourceName: src.name,
      batchNumber: batchNum,
      keywordLabel,
      found: 0,
      saved: 0,
      duplicate: 0,
      invalid: 0,
      error: 0,
      errorMessage: '',
      totalSaved: currentJob.savedCount,
      targetCount: currentJob.targetCount,
      percentage: calcPct(currentJob.savedCount, currentJob.targetCount),
    });

    try {
      const resp = await fetch('/api/scrape/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: {
            name: src.name,
            category: src.category,
            sourceType: src.sourceType,
            url: src.url,
          },
          keywords: currentJob.keywords,
          cursor,
          limit: fetchLimit,
          respectRobotsTxt: settings.respectRobotsTxt,
        }),
      });

      const data = (await resp.json()) as {
        items?: RawScrapedItem[];
        nextCursor?: string;
        exhausted?: boolean;
        sourceError?: { message: string; statusCode: number };
      };

      if (data.sourceError) {
        exhaustedIds.add(src.id);
        if (src.category === 'NEWS') {
          failedNewsSources.push({ name: src.name, error: data.sourceError.message });
        }
        await logScrapingError(uid, {
          jobId: currentJob.id,
          sourceId: src.id,
          sourceName: src.name,
          url: src.url,
          errorMessage: data.sourceError.message,
          statusCode: data.sourceError.statusCode || 502,
        });
        await updateSourceStats(uid, src, {
          found: 0,
          saved: 0,
          duplicate: 0,
          error: 1,
          lastError: data.sourceError.message,
        });
        src.errorCount += 1;
        src.lastError = data.sourceError.message;

        const errMsg = `Sumber ${src.name} (${src.category}) gagal: ${data.sourceError.message}. Beralih ke sumber berikutnya.`;
        const updated = await saveBatchAndUpdateCheckpoint(uid, currentJob, currentCp, {
          batchNumber: batchNum,
          sourceId: src.id,
          sourceName: src.name,
          foundCount: 0,
          savedCount: 0,
          articleSaved: 0,
          journalSaved: 0,
          newsSaved: 0,
          duplicateCount: 0,
          invalidCount: 0,
          errorCount: 1,
          status: 'FAILED',
          nextSourceIndex: nextIdx,
          lastMessage: errMsg,
        });
        currentJob = updated.job;
        currentCp = updated.checkpoint;
        onActivityUpdate?.({
          statusLabel: getCategoryActivityStatus(src.category),
          category: src.category,
          sourceName: src.name,
          batchNumber: batchNum,
          keywordLabel,
          found: 0,
          saved: 0,
          duplicate: 0,
          invalid: 0,
          error: 1,
          errorMessage: data.sourceError.message,
          totalSaved: currentJob.savedCount,
          targetCount: currentJob.targetCount,
          percentage: calcPct(currentJob.savedCount, currentJob.targetCount),
        });
        onProgress(currentJob, currentCp, {
          batchNumber: batchNum,
          sourceName: src.name,
          category: src.category,
          found: 0,
          saved: 0,
          duplicate: 0,
          invalid: 0,
          error: 1,
          message: data.sourceError.message,
        });
        continue;
      }

      if (src.category === 'NEWS') {
        succeededNewsCount += 1;
      }

      const rawItems = data.items || [];
      const nextCursor = data.nextCursor || '';
      if (nextCursor) {
        sourceCursors.set(src.id, nextCursor);
      }
      if (data.exhausted === true || (rawItems.length === 0 && data.exhausted !== false)) {
        exhaustedIds.add(src.id);
      }

      let savedCount = 0;
      let articleSaved = 0;
      let journalSaved = 0;
      let newsSaved = 0;
      let duplicateCount = 0;
      let invalidCount = 0;

      for (const raw of rawItems) {
        if (getControlSignal() !== 'RUN') break;
        if (savedCount >= remainingTarget) break;

        const validation = await validateAndEnrichItem(raw);
        if (!validation.valid) {
          invalidCount += 1;
          continue;
        }

        const res = await checkAndPersistRecord(
          uid,
          currentJob.id,
          validation.payload,
          sessionCache,
          settings.similarityThreshold,
        );
        if (res.status === 'DUPLICATE') {
          duplicateCount += 1;
          await logDuplicate(uid, {
            jobId: currentJob.id,
            title: validation.payload.title,
            sourceName: validation.payload.sourceName,
            category: validation.payload.category,
            matchType: res.matchType,
            matchedRecordId: res.matchedRecordId,
            similarityScore: res.similarityScore,
            originalUrl: validation.payload.originalUrl,
          });
          continue;
        }

        savedCount += 1;
        if (validation.payload.category === 'ARTICLE') articleSaved += 1;
        else if (validation.payload.category === 'JOURNAL') journalSaved += 1;
        else if (validation.payload.category === 'NEWS') newsSaved += 1;
      }

      await updateSourceStats(uid, src, {
        found: rawItems.length,
        saved: savedCount,
        duplicate: duplicateCount,
        error: 0,
        lastCursor: nextCursor || src.lastCursor,
      });
      src.foundCount += rawItems.length;
      src.savedCount += savedCount;
      src.duplicateCount += duplicateCount;
      src.lastCursor = nextCursor || src.lastCursor;

      const batchMessage = `Batch #${batchNum} [${src.name} - ${src.category}]: ditemukan ${rawItems.length}, baru ${savedCount}, duplikat ${duplicateCount}, tidak valid ${invalidCount}.`;
      const updated = await saveBatchAndUpdateCheckpoint(uid, currentJob, currentCp, {
        batchNumber: batchNum,
        sourceId: src.id,
        sourceName: src.name,
        foundCount: rawItems.length,
        savedCount,
        articleSaved,
        journalSaved,
        newsSaved,
        duplicateCount,
        invalidCount,
        errorCount: 0,
        status: 'COMPLETED',
        nextSourceIndex: nextIdx,
        lastMessage: batchMessage,
      });
      currentJob = updated.job;
      currentCp = updated.checkpoint;
      onActivityUpdate?.({
        statusLabel: getCategoryActivityStatus(src.category),
        category: src.category,
        sourceName: src.name,
        batchNumber: batchNum,
        keywordLabel,
        found: rawItems.length,
        saved: savedCount,
        duplicate: duplicateCount,
        invalid: invalidCount,
        error: 0,
        errorMessage: '',
        totalSaved: currentJob.savedCount,
        targetCount: currentJob.targetCount,
        percentage: calcPct(currentJob.savedCount, currentJob.targetCount),
      });
      onProgress(currentJob, currentCp, {
        batchNumber: batchNum,
        sourceName: src.name,
        category: src.category,
        found: rawItems.length,
        saved: savedCount,
        duplicate: duplicateCount,
        invalid: invalidCount,
        error: 0,
        message: batchMessage,
      });

      if (settings.rateLimitMs > 0 && currentJob.savedCount < currentJob.targetCount) {
        await new Promise((r) => setTimeout(r, Math.min(settings.rateLimitMs, 3000)));
      }
    } catch (err) {
      exhaustedIds.add(src.id);
      const errMsg = err instanceof Error ? err.message : 'Kesalahan jaringan batch.';
      if (src.category === 'NEWS') {
        failedNewsSources.push({ name: src.name, error: errMsg });
      }
      await logScrapingError(uid, {
        jobId: currentJob.id,
        sourceId: src.id,
        sourceName: src.name,
        url: src.url,
        errorMessage: errMsg,
        statusCode: 0,
      });
      await updateSourceStats(uid, src, {
        found: 0,
        saved: 0,
        duplicate: 0,
        error: 1,
        lastError: errMsg,
      });
      onActivityUpdate?.({
        statusLabel: getCategoryActivityStatus(src.category),
        category: src.category,
        sourceName: src.name,
        batchNumber: batchNum,
        keywordLabel,
        found: 0,
        saved: 0,
        duplicate: 0,
        invalid: 0,
        error: 1,
        errorMessage: errMsg,
        totalSaved: currentJob.savedCount,
        targetCount: currentJob.targetCount,
        percentage: calcPct(currentJob.savedCount, currentJob.targetCount),
      });
      onProgress(currentJob, currentCp, {
        batchNumber: batchNum,
        sourceName: src.name,
        category: src.category,
        found: 0,
        saved: 0,
        duplicate: 0,
        invalid: 0,
        error: 1,
        message: errMsg,
      });
    }
  }

  if (baseKeywordInput.trim()) {
    await recordSearchHistory(
      uid,
      baseKeywordInput.split(',')[0].trim(),
      currentJob.keywords,
      currentJob.foundCount,
      currentJob.savedCount,
    );
  }

  const finalMsg = `Target tercapai: ${currentJob.savedCount} data baru berhasil disimpan.`;
  await updateJobStatus(uid, currentJob.id, 'COMPLETED', finalMsg);
  currentJob = { ...currentJob, status: 'COMPLETED', lastMessage: finalMsg };
  onProgress(currentJob, currentCp);
  return currentJob;
}
