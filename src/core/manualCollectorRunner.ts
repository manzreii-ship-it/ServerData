import { validateAndEnrichItem, type ValidatedRecordPayload } from './dedupUtils.ts';
import {
  bulkCheckAndPersistWave,
  listRecentTitlesForSimilarity,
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

export interface PerformanceMetrics {
  activeSources: number;
  runningSources: number;
  requestCount: number;
  requestsPerMin: number;
  totalFound: number;
  totalSaved: number;
  totalDuplicate: number;
  totalInvalid: number;
  totalError: number;
  recordsPerMin: number;
  avgSourceMs: number;
  dbSaveMs: number;
  elapsedSeconds: number;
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
  perfMetrics?: PerformanceMetrics;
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

export function computeAdaptiveSourceLimit(
  batchBudget: number,
  source: SourceEntry,
  activeWaveSize: number,
): number {
  const perShare = Math.max(15, Math.floor(batchBudget / Math.max(1, activeWaveSize)));
  if (source.sourceType === 'SITEMAP') return Math.min(perShare, 15);
  return Math.min(perShare, 100);
}

interface SourceTelemetry {
  source: SourceEntry;
  totalFound: number;
  totalSaved: number;
  totalDuplicates: number;
  totalErrors: number;
  totalElapsedMs: number;
  calls: number;
  lastWavePicked: number;
  hasNextPage: boolean;
}

export class SmartSourceScheduler {
  private telemetry = new Map<string, SourceTelemetry>();
  private orderedSources: SourceEntry[];
  private wave = 0;

  constructor(sources: SourceEntry[]) {
    this.orderedSources = interleaveSourcesByCategory(sources);
    for (const s of this.orderedSources) {
      this.telemetry.set(s.id, {
        source: s,
        totalFound: 0,
        totalSaved: 0,
        totalDuplicates: 0,
        totalErrors: 0,
        totalElapsedMs: 0,
        calls: 0,
        lastWavePicked: -1,
        hasNextPage: true,
      });
    }
  }

  private priorityScore(t: SourceTelemetry): number {
    if (!t.hasNextPage) return -1e9;
    if (t.calls === 0) return 120;
    const avgMs = t.totalElapsedMs / t.calls;
    const newYield = (t.totalSaved + 1) / (t.totalFound + 2);
    const dupPenalty = (t.totalDuplicates / (t.totalFound + 1)) * 20;
    const speedBonus = Math.max(0, 25 - avgMs / 400);
    const errorPenalty = t.totalErrors * 35;
    const starvationBonus = Math.max(0, this.wave - t.lastWavePicked) * 18;
    return newYield * 55 + speedBonus + starvationBonus - dupPenalty - errorPenalty;
  }

  pickNextWave(maxConcurrent: number, exhaustedIds: Set<string>): SourceEntry[] {
    const candidates = this.orderedSources.filter(
      (s) => !exhaustedIds.has(s.id) && this.telemetry.get(s.id)?.hasNextPage,
    );
    if (candidates.length === 0) return [];

    const waveIdx = this.wave;
    this.wave += 1;

    const ranked = [...candidates].sort((a, b) => {
      const ta = this.telemetry.get(a.id)!;
      const tb = this.telemetry.get(b.id)!;
      return this.priorityScore(tb) - this.priorityScore(ta);
    });

    const selected: SourceEntry[] = [];
    const usedIds = new Set<string>();
    const cats: DataCategory[] = ['ARTICLE', 'JOURNAL', 'NEWS'];
    const rotatedCats = [...cats.slice(waveIdx % 3), ...cats.slice(0, waveIdx % 3)];

    // Ensure top source from each active category runs in rotated order
    for (const cat of rotatedCats) {
      if (selected.length >= maxConcurrent) break;
      const match = ranked.find((s) => s.category === cat && !usedIds.has(s.id));
      if (match) {
        selected.push(match);
        usedIds.add(match.id);
      }
    }

    // Fill remaining concurrent slots by highest overall priority score
    for (const s of ranked) {
      if (selected.length >= maxConcurrent) break;
      if (!usedIds.has(s.id)) {
        selected.push(s);
        usedIds.add(s.id);
      }
    }

    for (const s of selected) {
      const t = this.telemetry.get(s.id);
      if (t) t.lastWavePicked = this.wave;
    }
    return selected;
  }

  recordOutcome(params: {
    sourceId: string;
    found: number;
    saved: number;
    duplicates: number;
    elapsedMs: number;
    exhausted: boolean;
    hadError: boolean;
  }): void {
    const t = this.telemetry.get(params.sourceId);
    if (!t) return;
    t.calls += 1;
    t.totalFound += params.found;
    t.totalSaved += params.saved;
    t.totalDuplicates += params.duplicates;
    t.totalElapsedMs += params.elapsedMs;
    if (params.hadError) t.totalErrors += 1;
    if (params.exhausted) t.hasNextPage = false;
  }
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
  maxWorkers?: number;
  getControlSignal: () => ControlSignal;
  onProgress: (job: CollectionJob, checkpoint: CollectionCheckpoint, log?: BatchEventLog) => void;
  onActivityUpdate?: (snapshot: ActivitySnapshot) => void;
}): Promise<CollectionJob> {
  const { uid, sources, settings, baseKeywordInput, getControlSignal, onProgress, onActivityUpdate } = params;
  const maxWorkers = Math.max(1, Math.min(params.maxWorkers ?? 4, 5));
  let currentJob = { ...params.job };
  let currentCp = { ...params.checkpoint };

  const activeSources = interleaveSourcesByCategory(
    sources.filter((s) => s.isActive && currentJob.categories.includes(s.category)),
  );
  const keywordLabel = currentJob.keywords.slice(0, 3).join(', ') || 'world';

  const runStartMs = performance.now();
  const baselineSaved = currentJob.savedCount;
  let requestCount = 0;
  let cumulativeSourceMs = 0;
  let completedFetches = 0;
  let lastDbSaveMs = 0;

  const buildPerfMetrics = (runningSources: number): PerformanceMetrics => {
    const elapsedSeconds = Math.max(0.05, (performance.now() - runStartMs) / 1000);
    const sessionSaved = Math.max(0, currentJob.savedCount - baselineSaved);
    return {
      activeSources: activeSources.length,
      runningSources,
      requestCount,
      requestsPerMin: Number(((requestCount / elapsedSeconds) * 60).toFixed(1)),
      totalFound: currentJob.foundCount,
      totalSaved: currentJob.savedCount,
      totalDuplicate: currentJob.duplicateCount,
      totalInvalid: currentJob.invalidCount,
      totalError: currentJob.errorCount,
      recordsPerMin: Number(((sessionSaved / elapsedSeconds) * 60).toFixed(1)),
      avgSourceMs: completedFetches > 0 ? Math.round(cumulativeSourceMs / completedFetches) : 0,
      dbSaveMs: lastDbSaveMs,
      elapsedSeconds: Number(elapsedSeconds.toFixed(1)),
    };
  };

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
    sourceName: `Menyiapkan ${Math.min(maxWorkers, activeSources.length)} worker paralel...`,
    batchNumber: currentCp.lastBatchNumber + 1,
    keywordLabel,
    found: currentJob.foundCount,
    saved: currentJob.savedCount,
    duplicate: currentJob.duplicateCount,
    invalid: currentJob.invalidCount,
    error: currentJob.errorCount,
    errorMessage: '',
    totalSaved: currentJob.savedCount,
    targetCount: currentJob.targetCount,
    percentage: calcPct(currentJob.savedCount, currentJob.targetCount),
    perfMetrics: buildPerfMetrics(0),
  });

  const recentTitles = await listRecentTitlesForSimilarity(uid);
  const sessionCache = {
    seenKeys: new Set<string>(),
    recentTitles,
  };

  const sourceList = activeSources.map((s) => ({ ...s }));
  const sourceIndexById = new Map<string, number>(sourceList.map((s, idx) => [s.id, idx]));
  const sourceCursors = new Map<string, string>(sourceList.map((s) => [s.id, s.lastCursor || '']));
  const exhaustedIds = new Set<string>();
  const scheduler = new SmartSourceScheduler(sourceList);
  const failedNewsSources: Array<{ name: string; error: string }> = [];
  let succeededNewsCount = 0;
  let batchNum = currentCp.lastBatchNumber;

  interface WaveFetchOutcome {
    source: SourceEntry;
    rawItems: RawScrapedItem[];
    filteredOutCount: number;
    nextCursor: string;
    exhausted: boolean;
    elapsedMs: number;
    errorMessage: string | null;
    statusCode: number;
  }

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
      let msg = `Seluruh sumber tersedia telah diperiksa (${succeededNewsCount} sumber berita merespons, ${failedNewsSources.length} sumber berita gagal). Terkumpul ${currentJob.savedCount} dari target ${currentJob.targetCount}.`;
      if (currentJob.categories.includes('NEWS') && succeededNewsCount === 0 && failedNewsSources.length > 0) {
        const causes = failedNewsSources
          .slice(0, 4)
          .map((f) => `${f.name}: ${f.error}`)
          .join('; ');
        msg = `${msg} Penyebab kegagalan sumber berita: ${causes}.`;
      }
      await updateJobStatus(uid, currentJob.id, 'STOPPED', msg);
      currentJob = { ...currentJob, status: 'STOPPED', lastMessage: msg };
      onProgress(currentJob, currentCp);
      return currentJob;
    }

    const waveSources = scheduler.pickNextWave(maxWorkers, exhaustedIds);
    if (waveSources.length === 0) {
      exhaustedIds.clear();
      sourceList.forEach((s) => exhaustedIds.add(s.id));
      continue;
    }

    const remainingTarget = Math.max(0, currentJob.targetCount - currentJob.savedCount);
    const waveCats = Array.from(new Set(waveSources.map((s) => s.category))).join(', ');
    const waveNames = waveSources.map((s) => s.name).join(' · ');

    onActivityUpdate?.({
      statusLabel: waveSources.length === 1 ? getCategoryActivityStatus(waveSources[0].category) : 'SEDANG MENGAMBIL PARALEL',
      category: waveCats,
      sourceName: waveNames,
      batchNumber: batchNum + 1,
      keywordLabel,
      found: currentJob.foundCount,
      saved: currentJob.savedCount,
      duplicate: currentJob.duplicateCount,
      invalid: currentJob.invalidCount,
      error: currentJob.errorCount,
      errorMessage: '',
      totalSaved: currentJob.savedCount,
      targetCount: currentJob.targetCount,
      percentage: calcPct(currentJob.savedCount, currentJob.targetCount),
      perfMetrics: buildPerfMetrics(waveSources.length),
    });

    // 1. Parallel fetch wave across 1..5 independent sources
    const waveOutcomes: WaveFetchOutcome[] = await Promise.all(
      waveSources.map(async (src): Promise<WaveFetchOutcome> => {
        const fetchLimit = computeAdaptiveSourceLimit(
          Math.min(currentJob.batchSize, Math.max(waveSources.length * 15, remainingTarget)),
          src,
          waveSources.length,
        );
        const cursor = sourceCursors.get(src.id) || '';
        const t0 = performance.now();
        requestCount += 1;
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
            filteredOutCount?: number;
            elapsedMs?: number;
            sourceError?: { message: string; statusCode: number };
          };
          const elapsedMs = data.elapsedMs ?? Math.round(performance.now() - t0);
          cumulativeSourceMs += elapsedMs;
          completedFetches += 1;

          if (data.sourceError) {
            return {
              source: src,
              rawItems: [],
              filteredOutCount: 0,
              nextCursor: 'error',
              exhausted: true,
              elapsedMs,
              errorMessage: data.sourceError.message,
              statusCode: data.sourceError.statusCode || 502,
            };
          }
          const rawItems = data.items || [];
          return {
            source: src,
            rawItems,
            filteredOutCount: Number(data.filteredOutCount || 0),
            nextCursor: data.nextCursor || '',
            exhausted: data.exhausted === true || (rawItems.length === 0 && data.exhausted !== false),
            elapsedMs,
            errorMessage: null,
            statusCode: resp.status,
          };
        } catch (err) {
          const elapsedMs = Math.round(performance.now() - t0);
          cumulativeSourceMs += elapsedMs;
          completedFetches += 1;
          return {
            source: src,
            rawItems: [],
            filteredOutCount: 0,
            nextCursor: 'error',
            exhausted: true,
            elapsedMs,
            errorMessage: err instanceof Error ? err.message : 'Kesalahan jaringan sumber.',
            statusCode: 0,
          };
        }
      }),
    );

    // 2. Validate & enrich all raw items across the wave in parallel
    const validatedAll: Array<{ sourceId: string; payload: ValidatedRecordPayload }> = [];
    const invalidBySource = new Map<string, number>();

    await Promise.all(
      waveOutcomes.map(async (outcome) => {
        if (outcome.errorMessage) return;
        let invalidCount = 0;
        const validations = await Promise.all(outcome.rawItems.map((raw) => validateAndEnrichItem(raw)));
        for (const v of validations) {
          if (v.valid) {
            validatedAll.push({ sourceId: outcome.source.id, payload: v.payload });
          } else {
            invalidCount += 1;
          }
        }
        invalidBySource.set(outcome.source.id, invalidCount);
      }),
    );

    // 3. Bulk deduplicate + bulk atomic Firestore writeBatch across the entire wave
    const bulkPersist = await bulkCheckAndPersistWave(
      uid,
      currentJob.id,
      validatedAll,
      sessionCache,
      settings.similarityThreshold,
      Math.max(0, currentJob.targetCount - currentJob.savedCount),
    );
    lastDbSaveMs = bulkPersist.dbSaveMs;

    // 4. Persist per-source stats, error logs, and checkpoints cleanly
    for (const outcome of waveOutcomes) {
      const src = outcome.source;
      const nextIdx = ((sourceIndexById.get(src.id) ?? 0) + 1) % sourceList.length;
      batchNum += 1;

      if (outcome.errorMessage) {
        exhaustedIds.add(src.id);
        if (src.category === 'NEWS') {
          failedNewsSources.push({ name: src.name, error: outcome.errorMessage });
        }
        scheduler.recordOutcome({
          sourceId: src.id,
          found: 0,
          saved: 0,
          duplicates: 0,
          elapsedMs: outcome.elapsedMs,
          exhausted: true,
          hadError: true,
        });

        await Promise.all([
          logScrapingError(uid, {
            jobId: currentJob.id,
            sourceId: src.id,
            sourceName: src.name,
            url: src.url,
            errorMessage: outcome.errorMessage,
            statusCode: outcome.statusCode,
          }),
          updateSourceStats(uid, src, {
            found: 0,
            saved: 0,
            duplicate: 0,
            error: 1,
            lastError: outcome.errorMessage,
          }),
        ]);
        src.errorCount += 1;
        src.lastError = outcome.errorMessage;

        const errMsg = `Sumber ${src.name} (${src.category}) gagal (${outcome.elapsedMs} ms): ${outcome.errorMessage}`;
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
          errorMessage: outcome.errorMessage,
          totalSaved: currentJob.savedCount,
          targetCount: currentJob.targetCount,
          percentage: calcPct(currentJob.savedCount, currentJob.targetCount),
          perfMetrics: buildPerfMetrics(0),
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
        continue;
      }

      if (src.category === 'NEWS') {
        succeededNewsCount += 1;
      }

      if (outcome.nextCursor) {
        sourceCursors.set(src.id, outcome.nextCursor);
      }
      if (outcome.exhausted) {
        exhaustedIds.add(src.id);
      }

      const summary = bulkPersist.perSource.get(src.id) || {
        saved: 0,
        articleSaved: 0,
        journalSaved: 0,
        newsSaved: 0,
        duplicate: 0,
      };
      const invalidCount = invalidBySource.get(src.id) ?? 0;

      scheduler.recordOutcome({
        sourceId: src.id,
        found: outcome.rawItems.length,
        saved: summary.saved,
        duplicates: summary.duplicate,
        elapsedMs: outcome.elapsedMs,
        exhausted: outcome.exhausted,
        hadError: false,
      });

      await updateSourceStats(uid, src, {
        found: outcome.rawItems.length,
        saved: summary.saved,
        duplicate: summary.duplicate,
        filtered: outcome.filteredOutCount,
        error: 0,
        lastCursor: outcome.nextCursor || src.lastCursor,
      });
      src.foundCount += outcome.rawItems.length;
      src.savedCount += summary.saved;
      src.duplicateCount += summary.duplicate;
      src.filteredCount = (src.filteredCount || 0) + outcome.filteredOutCount;
      src.lastCursor = outcome.nextCursor || src.lastCursor;

      const batchMessage = `Batch #${batchNum} [${src.name} - ${src.category} | ${outcome.elapsedMs} ms]: ditemukan ${outcome.rawItems.length}, baru ${summary.saved}, duplikat ${summary.duplicate}, difilter ${outcome.filteredOutCount}, tidak valid ${invalidCount}.`;
      const updated = await saveBatchAndUpdateCheckpoint(uid, currentJob, currentCp, {
        batchNumber: batchNum,
        sourceId: src.id,
        sourceName: src.name,
        foundCount: outcome.rawItems.length,
        savedCount: summary.saved,
        articleSaved: summary.articleSaved,
        journalSaved: summary.journalSaved,
        newsSaved: summary.newsSaved,
        duplicateCount: summary.duplicate,
        filteredCount: outcome.filteredOutCount,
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
        found: outcome.rawItems.length,
        saved: summary.saved,
        duplicate: summary.duplicate,
        invalid: invalidCount,
        error: 0,
        errorMessage: '',
        totalSaved: currentJob.savedCount,
        targetCount: currentJob.targetCount,
        percentage: calcPct(currentJob.savedCount, currentJob.targetCount),
        perfMetrics: buildPerfMetrics(0),
      });
      onProgress(currentJob, currentCp, {
        batchNumber: batchNum,
        sourceName: src.name,
        category: src.category,
        found: outcome.rawItems.length,
        saved: summary.saved,
        duplicate: summary.duplicate,
        invalid: invalidCount,
        error: 0,
        message: batchMessage,
      });
    }

    if (settings.rateLimitMs > 0 && currentJob.savedCount < currentJob.targetCount) {
      await new Promise((r) => setTimeout(r, Math.min(settings.rateLimitMs, 1500)));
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
