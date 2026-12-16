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

export type ControlSignal = 'RUN' | 'PAUSE' | 'STOP';

export async function runManualCollectionLoop(params: {
  uid: string;
  job: CollectionJob;
  checkpoint: CollectionCheckpoint;
  sources: SourceEntry[];
  settings: CollectorSettings;
  baseKeywordInput: string;
  getControlSignal: () => ControlSignal;
  onProgress: (job: CollectionJob, checkpoint: CollectionCheckpoint, log?: BatchEventLog) => void;
}): Promise<CollectionJob> {
  const { uid, sources, settings, baseKeywordInput, getControlSignal, onProgress } = params;
  let currentJob = { ...params.job };
  let currentCp = { ...params.checkpoint };

  const activeSources = sources.filter(
    (s) => s.isActive && currentJob.categories.includes(s.category),
  );

  if (activeSources.length === 0) {
    const msg = 'Tidak ada sumber aktif untuk kategori yang dipilih.';
    await updateJobStatus(uid, currentJob.id, 'STOPPED', msg);
    currentJob = { ...currentJob, status: 'STOPPED', lastMessage: msg };
    onProgress(currentJob, currentCp);
    return currentJob;
  }

  const recentTitles = await listRecentTitlesForSimilarity(uid);
  const sessionCache = {
    seenKeys: new Set<string>(),
    recentTitles,
  };

  const sourceList = activeSources.map((s) => ({ ...s }));
  const sourceCursors = new Map<string, string>(sourceList.map((s) => [s.id, s.lastCursor || '']));
  const exhaustedIds = new Set<string>();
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
      const msg = `Seluruh sumber tersedia telah diperiksa. Terkumpul ${currentJob.savedCount} dari target ${currentJob.targetCount}.`;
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
          lastMessage: `Sumber ${src.name} error (${data.sourceError.message}), beralih ke sumber berikutnya.`,
        });
        currentJob = updated.job;
        currentCp = updated.checkpoint;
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

      const rawItems = data.items || [];
      sourceCursors.set(src.id, data.nextCursor || 'done');
      if (data.exhausted || rawItems.length === 0) {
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
        lastCursor: data.nextCursor || 'done',
      });
      src.foundCount += rawItems.length;
      src.savedCount += savedCount;
      src.duplicateCount += duplicateCount;
      src.lastCursor = data.nextCursor || 'done';

      const batchMessage = `Batch #${batchNum} [${src.name}]: ditemukan ${rawItems.length}, baru ${savedCount}, duplikat ${duplicateCount}, tidak valid ${invalidCount}.`;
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
