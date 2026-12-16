import { useMemo, useState } from 'react';
import { expandSmartKeywords } from '../../core/keywordEngine.ts';
import type { ActivitySnapshot, BatchEventLog } from '../../core/manualCollectorRunner.ts';
import type { CollectionCheckpoint, CollectionJob, DataCategory } from '../../core/types.ts';

const TARGET_PRESETS = [1000, 5000, 10000, 25000, 50000, 75000, 100000, 250000, 500000, 1000000];
const ADAPTIVE_BATCH_PRESETS = [100, 250, 500, 1000];

interface CollectorViewProps {
  activeJob: CollectionJob | null;
  resumableJob: CollectionJob | null;
  resumableCheckpoint: CollectionCheckpoint | null;
  isRunning: boolean;
  batchLogs: BatchEventLog[];
  activitySnapshot: ActivitySnapshot | null;
  defaultBatchSize: number;
  onStartCollection: (params: {
    targetCount: number;
    batchSize: number;
    keywords: string[];
    baseKeywordInput: string;
    categories: DataCategory[];
    maxWorkers: number;
  }) => void;
  onPauseCollection: () => void;
  onResumeCollection: () => void;
  onStopCollection: () => void;
}

function fmt(n: number): string {
  return new Intl.NumberFormat('id-ID').format(n);
}

function nearestAdaptiveBatch(val: number): number {
  if (ADAPTIVE_BATCH_PRESETS.includes(val)) return val;
  return ADAPTIVE_BATCH_PRESETS.reduce((prev, curr) =>
    Math.abs(curr - val) < Math.abs(prev - val) ? curr : prev,
  );
}

export function CollectorView({
  activeJob,
  resumableJob,
  resumableCheckpoint,
  isRunning,
  batchLogs,
  activitySnapshot,
  defaultBatchSize,
  onStartCollection,
  onPauseCollection,
  onResumeCollection,
  onStopCollection,
}: CollectorViewProps) {
  const [selectedPreset, setSelectedPreset] = useState<string>('1000');
  const [customTarget, setCustomTarget] = useState<string>('2500');
  const [batchSize, setBatchSize] = useState<number>(() => nearestAdaptiveBatch(defaultBatchSize || 250));
  const [maxWorkers, setMaxWorkers] = useState<number>(4);
  const [keywordInput, setKeywordInput] = useState<string>('Berita, Indonesia, Ekonomi, Politik, Teknologi, Konflik');
  const [categories, setCategories] = useState<DataCategory[]>(['ARTICLE', 'JOURNAL', 'NEWS']);
  const [formError, setFormError] = useState<string>('');

  const effectiveTarget = useMemo(() => {
    if (selectedPreset === 'CUSTOM') {
      const parsed = Number(customTarget);
      return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
    }
    return Number(selectedPreset);
  }, [selectedPreset, customTarget]);

  const expandedKeywords = useMemo(() => expandSmartKeywords(keywordInput), [keywordInput]);

  const toggleCategory = (cat: DataCategory) => {
    setCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
    );
  };

  const handleStart = () => {
    setFormError('');
    if (effectiveTarget < 1) {
      setFormError('Target pengambilan harus minimal 1 data.');
      return;
    }
    if (categories.length === 0) {
      setFormError('Pilih minimal satu kategori (Artikel, Jurnal, atau Berita).');
      return;
    }
    const keywordsToUse = expandedKeywords.length > 0 ? expandedKeywords : ['world'];
    onStartCollection({
      targetCount: effectiveTarget,
      batchSize,
      keywords: keywordsToUse,
      baseKeywordInput: keywordInput,
      categories,
      maxWorkers,
    });
  };

  const displayJob = activeJob || resumableJob;
  const pct =
    displayJob && displayJob.targetCount > 0
      ? Math.min(100, Number(((displayJob.savedCount / displayJob.targetCount) * 100).toFixed(1)))
      : 0;
  const perf = activitySnapshot?.perfMetrics;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Pengambilan Data Manual</h1>
        <p className="mt-1 text-sm text-slate-600">
          Fast Collection Engine: parallel fetching 3–5 sumber adaptif, bulk deduplikasi, dan checkpoint permanen.
        </p>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label htmlFor="target-select" className="block text-sm font-medium text-slate-800 mb-2">
              Target Pengambilan Data Baru
            </label>
            <select
              id="target-select"
              disabled={isRunning}
              value={selectedPreset}
              onChange={(e) => setSelectedPreset(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700 disabled:bg-slate-100"
            >
              {TARGET_PRESETS.map((t) => (
                <option key={t} value={String(t)}>
                  {fmt(t)} data baru
                </option>
              ))}
              <option value="CUSTOM">Custom target</option>
            </select>

            {selectedPreset === 'CUSTOM' && (
              <div className="mt-3">
                <label htmlFor="custom-target" className="block text-xs font-medium text-slate-600 mb-1">
                  Masukkan Jumlah Target Custom
                </label>
                <input
                  id="custom-target"
                  type="number"
                  min={1}
                  max={10000000}
                  disabled={isRunning}
                  value={customTarget}
                  onChange={(e) => setCustomTarget(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
                />
              </div>
            )}
          </div>

          <div className="space-y-4">
            <div>
              <label htmlFor="adaptive-batch-select" className="block text-sm font-medium text-slate-800 mb-2">
                Adaptive Batch per Gelombang Sumber
              </label>
              <div id="adaptive-batch-select" className="grid grid-cols-4 gap-2">
                {ADAPTIVE_BATCH_PRESETS.map((preset) => {
                  const selected = batchSize === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      disabled={isRunning}
                      onClick={() => setBatchSize(preset)}
                      className={`px-3 py-2 text-sm font-mono-num font-medium rounded-md border transition-colors ${
                        selected
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      } disabled:opacity-60`}
                    >
                      {fmt(preset)}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Kuota gelombang dibagi adaptif ke beberapa sumber paralel sesuai kapasitas (RSS & API maks 100, Sitemap maks 15 per sumber).
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
                <span>Sumber Paralel Maksimal</span>
                <span className="font-mono-num text-slate-900">{maxWorkers} sumber bersamaan</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[3, 4, 5].map((w) => (
                  <button
                    key={w}
                    type="button"
                    disabled={isRunning}
                    onClick={() => setMaxWorkers(w)}
                    className={`px-3 py-1.5 text-xs font-mono-num font-medium rounded-md border transition-colors ${
                      maxWorkers === w
                        ? 'bg-sky-700 text-white border-sky-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    } disabled:opacity-60`}
                  >
                    {w} Worker
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div>
          <label htmlFor="keyword-input" className="block text-sm font-medium text-slate-800 mb-2">
            Keyword Pencarian Cerdas (pisahkan koma)
          </label>
          <input
            id="keyword-input"
            type="text"
            disabled={isRunning}
            value={keywordInput}
            onChange={(e) => setKeywordInput(e.target.value)}
            placeholder="Contoh: CONFLICT, Ekonomi, Climate"
            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700 disabled:bg-slate-100"
          />
          {expandedKeywords.length > 0 && (
            <div className="mt-2 text-xs text-slate-600 leading-relaxed">
              <span className="font-medium text-slate-800">Ekspansi sinonim ({expandedKeywords.length}): </span>
              {expandedKeywords.join(' · ')}
            </div>
          )}
        </div>

        <div>
          <span className="block text-sm font-medium text-slate-800 mb-2">Kategori Sumber Aktif (Fleksibel Tanpa Kunci Persentase)</span>
          <div className="flex flex-wrap gap-2">
            {(['ARTICLE', 'JOURNAL', 'NEWS'] as DataCategory[]).map((cat) => {
              const active = categories.includes(cat);
              const label = cat === 'ARTICLE' ? 'Artikel' : cat === 'JOURNAL' ? 'Jurnal Ilmiah' : 'Berita / News';
              return (
                <button
                  key={cat}
                  type="button"
                  disabled={isRunning}
                  onClick={() => toggleCategory(cat)}
                  className={`px-3.5 py-2 text-sm font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  } disabled:opacity-60`}
                >
                  {label}
                </button>
              );
            })}
            <button
              type="button"
              disabled={isRunning}
              onClick={() => setCategories(['NEWS'])}
              className="px-3.5 py-2 text-sm font-medium rounded-md border border-sky-300 text-sky-800 bg-sky-50 hover:bg-sky-100 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              Hanya Berita (NEWS)
            </button>
            <button
              type="button"
              disabled={isRunning}
              onClick={() => setCategories(['ARTICLE', 'JOURNAL', 'NEWS'])}
              className="px-3.5 py-2 text-sm font-medium rounded-md border border-slate-300 text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              Semua Kategori
            </button>
          </div>
        </div>

        {formError && (
          <div className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-md">
            {formError}
          </div>
        )}

        <div className="pt-4 border-t border-slate-200 flex flex-wrap gap-3">
          <button
            type="button"
            disabled={isRunning}
            onClick={handleStart}
            className="px-4 py-2.5 text-sm font-semibold text-white bg-sky-700 rounded-md hover:bg-sky-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            MULAI PENGAMBILAN
          </button>
          <button
            type="button"
            disabled={!isRunning}
            onClick={onPauseCollection}
            className="px-4 py-2.5 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            JEDA PENGAMBILAN
          </button>
          <button
            type="button"
            disabled={isRunning || !resumableJob}
            onClick={onResumeCollection}
            className="px-4 py-2.5 text-sm font-medium text-slate-900 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            LANJUTKAN PENGAMBILAN
          </button>
          <button
            type="button"
            disabled={!isRunning}
            onClick={onStopCollection}
            className="px-4 py-2.5 text-sm font-medium text-red-700 bg-white border border-red-300 rounded-md hover:bg-red-50 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            HENTIKAN PENGAMBILAN
          </button>
        </div>
      </section>

      {(isRunning || activitySnapshot || displayJob) && (
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-200 pb-4">
            <div>
              <div className="text-xs font-semibold tracking-wider uppercase text-sky-700">
                STATUS: {isRunning ? activitySnapshot?.statusLabel || 'SEDANG MENGAMBIL DATA' : displayJob?.status || 'SELESAI'}
              </div>
              <h2 className="mt-1 text-base font-semibold text-slate-900">
                Indikator Aktivitas & Live Performance Monitor
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {displayJob?.lastMessage || 'Menyiapkan pengambilan data manual...'}
              </p>
            </div>
            <div className="text-xs font-mono-num text-slate-700">
              Batch #{activitySnapshot?.batchNumber ?? resumableCheckpoint?.lastBatchNumber ?? 0}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
              <div className="text-xs text-slate-500">Kategori</div>
              <div className="mt-1 text-sm font-semibold text-slate-900">
                {activitySnapshot?.category || displayJob?.categories.join(', ') || '-'}
              </div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
              <div className="text-xs text-slate-500">Sumber Aktif / Gelombang</div>
              <div className="mt-1 text-sm font-semibold text-slate-900 truncate">
                {activitySnapshot?.sourceName || displayJob?.activeSourceName || '-'}
              </div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
              <div className="text-xs text-slate-500">Batch</div>
              <div className="mt-1 text-sm font-semibold font-mono-num text-slate-900">
                #{activitySnapshot?.batchNumber ?? resumableCheckpoint?.lastBatchNumber ?? 0}
              </div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
              <div className="text-xs text-slate-500">Keyword</div>
              <div className="mt-1 text-sm font-semibold text-slate-900 truncate">
                {activitySnapshot?.keywordLabel || displayJob?.keywords.slice(0, 3).join(', ') || '-'}
              </div>
            </div>
          </div>

          <div>
            <div className="flex flex-wrap justify-between gap-2 text-xs font-mono-num text-slate-700 mb-1.5">
              <span>
                Total tersimpan: {fmt(displayJob?.savedCount ?? activitySnapshot?.totalSaved ?? 0)} / Target: {fmt(displayJob?.targetCount ?? activitySnapshot?.targetCount ?? effectiveTarget)}
              </span>
              <span>Persentase: {activitySnapshot?.percentage ?? pct}%</span>
            </div>
            <div className="w-full h-2.5 bg-slate-100 rounded-sm overflow-hidden border border-slate-200">
              <div
                className="h-full bg-sky-700 transition-all duration-200"
                style={{ width: `${activitySnapshot?.percentage ?? pct}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-3 border-t border-slate-200">
            <div>
              <div className="text-xs text-slate-500">Ditemukan (Batch)</div>
              <div className="mt-1 text-base font-semibold font-mono-num text-slate-900">
                {fmt(activitySnapshot?.found ?? displayJob?.foundCount ?? 0)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Data Baru (Batch)</div>
              <div className="mt-1 text-base font-semibold font-mono-num text-emerald-700">
                {fmt(activitySnapshot?.saved ?? displayJob?.savedCount ?? 0)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Duplikat (Batch)</div>
              <div className="mt-1 text-base font-semibold font-mono-num text-amber-700">
                {fmt(activitySnapshot?.duplicate ?? displayJob?.duplicateCount ?? 0)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Tidak Valid</div>
              <div className="mt-1 text-base font-semibold font-mono-num text-slate-700">
                {fmt(activitySnapshot?.invalid ?? displayJob?.invalidCount ?? 0)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Total Error</div>
              <div className="mt-1 text-base font-semibold font-mono-num text-red-700">
                {fmt(displayJob?.errorCount ?? activitySnapshot?.error ?? 0)}
              </div>
            </div>
          </div>

          {perf && (
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Fast Collection Engine — Telemetri Real-Time
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <div className="text-xs text-slate-500">Sumber Aktif / Paralel</div>
                  <div className="mt-1 text-sm font-semibold font-mono-num text-slate-900">
                    {perf.activeSources} / {perf.runningSources}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <div className="text-xs text-slate-500">Kecepatan Request</div>
                  <div className="mt-1 text-sm font-semibold font-mono-num text-slate-900">
                    {perf.requestsPerMin} req/mnt ({perf.requestCount})
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <div className="text-xs text-slate-500">Kecepatan Data Baru</div>
                  <div className="mt-1 text-sm font-semibold font-mono-num text-emerald-700">
                    {perf.recordsPerMin} data/mnt
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <div className="text-xs text-slate-500">Latensi Sumber / Simpan DB</div>
                  <div className="mt-1 text-sm font-semibold font-mono-num text-slate-900">
                    {perf.avgSourceMs} ms / {perf.dbSaveMs} ms
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-6 text-xs text-slate-600 font-mono-num">
                <span>Total Ditemukan: {fmt(perf.totalFound)}</span>
                <span>Total Duplikat: {fmt(perf.totalDuplicate)}</span>
                <span>Total Tidak Valid: {fmt(perf.totalInvalid)}</span>
                <span>Durasi Sesi: {perf.elapsedSeconds} dtk</span>
              </div>
            </div>
          )}

          {displayJob && (
            <div className="grid grid-cols-3 gap-4 pt-3 border-t border-slate-200 text-xs">
              <div>
                <span className="text-slate-500">Artikel Baru: </span>
                <span className="font-mono-num font-semibold text-slate-900">{fmt(displayJob.articleCount)}</span>
              </div>
              <div>
                <span className="text-slate-500">Jurnal Baru: </span>
                <span className="font-mono-num font-semibold text-slate-900">{fmt(displayJob.journalCount)}</span>
              </div>
              <div>
                <span className="text-slate-500">Berita Baru: </span>
                <span className="font-mono-num font-semibold text-slate-900">{fmt(displayJob.newsCount)}</span>
              </div>
            </div>
          )}

          {activitySnapshot?.errorMessage && (
            <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md">
              Error sumber terakhir ({activitySnapshot.sourceName}): {activitySnapshot.errorMessage}
            </div>
          )}
        </section>
      )}

      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <h2 className="text-base font-semibold text-slate-900">Log Aktivitas Pengambilan per Sumber</h2>
        {batchLogs.length > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2 pr-3 font-medium">Batch</th>
                  <th className="py-2 pr-3 font-medium">Sumber</th>
                  <th className="py-2 pr-3 font-medium">Kategori</th>
                  <th className="py-2 pr-3 font-medium text-right">Ditemukan</th>
                  <th className="py-2 pr-3 font-medium text-right">Baru</th>
                  <th className="py-2 pr-3 font-medium text-right">Duplikat</th>
                  <th className="py-2 pr-3 font-medium text-right">Tidak Valid</th>
                  <th className="py-2 font-medium">Catatan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batchLogs.map((b) => (
                  <tr key={`${b.batchNumber}-${b.sourceName}`} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 font-mono-num text-slate-900">#{b.batchNumber}</td>
                    <td className="py-2 pr-3 text-slate-800">{b.sourceName}</td>
                    <td className="py-2 pr-3 text-xs text-slate-600">{b.category}</td>
                    <td className="py-2 pr-3 text-right font-mono-num text-slate-700">{b.found}</td>
                    <td className="py-2 pr-3 text-right font-mono-num font-medium text-emerald-700">{b.saved}</td>
                    <td className="py-2 pr-3 text-right font-mono-num text-amber-700">{b.duplicate}</td>
                    <td className="py-2 pr-3 text-right font-mono-num text-slate-600">{b.invalid}</td>
                    <td className={`py-2 text-xs max-w-xs truncate ${b.error > 0 ? 'text-red-700 font-medium' : 'text-slate-500'}`}>
                      {b.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-3 text-sm text-slate-500">Klik tombol MULAI PENGAMBILAN untuk menjalankan batch pertama secara manual.</p>
        )}
      </section>
    </div>
  );
}
