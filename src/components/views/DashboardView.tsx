import type { DashboardMetricsData } from '../../core/firestoreService.ts';
import type { CollectionJob, SearchHistoryEntry } from '../../core/types.ts';

interface DashboardViewProps {
  metrics: DashboardMetricsData;
  latestJob: CollectionJob | null;
  searchHistory: SearchHistoryEntry[];
  onNavigateToCollector: () => void;
}

function fmt(n: number): string {
  return new Intl.NumberFormat('id-ID').format(n);
}

export function DashboardView({
  metrics,
  latestJob,
  searchHistory,
  onNavigateToCollector,
}: DashboardViewProps) {
  const target = latestJob?.targetCount || 0;
  const collected = latestJob?.savedCount || 0;
  const pct = target > 0 ? Math.min(100, Number(((collected / target) * 100).toFixed(1))) : 0;
  const remaining = Math.max(0, target - collected);

  const metricRows = [
    { label: 'Total Data Tersimpan', value: metrics.totalSaved },
    { label: 'Total Artikel', value: metrics.totalArticles },
    { label: 'Total Jurnal', value: metrics.totalJournals },
    { label: 'Total Berita', value: metrics.totalNews },
    { label: 'Total Data Duplikat', value: metrics.totalDuplicates },
    { label: 'Total Sumber Aktif', value: metrics.activeSources },
    { label: 'Total Sumber Error', value: metrics.errorSources },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Ringkasan Koleksi Data</h1>
          <p className="mt-1 text-sm text-slate-600">
            Statistik data baru yang tervalidasi, bebas duplikat, dan tersimpan permanen.
          </p>
        </div>
        <button
          type="button"
          onClick={onNavigateToCollector}
          className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          Buka Collector Manual
        </button>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          {metricRows.slice(0, 4).map((m) => (
            <div key={m.label} className="p-5">
              <div className="text-xs font-medium text-slate-500">{m.label}</div>
              <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono-num">{fmt(m.value)}</div>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          {metricRows.slice(4).map((m) => (
            <div key={m.label} className="p-5">
              <div className="text-xs font-medium text-slate-500">{m.label}</div>
              <div
                className={`mt-2 text-xl font-semibold font-mono-num ${
                  m.label === 'Total Sumber Error' && m.value > 0 ? 'text-red-700' : 'text-slate-900'
                }`}
              >
                {fmt(m.value)}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Progress Target Pengambilan</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Hanya data baru yang lolos validasi dan deduplikasi yang dihitung menuju target.
            </p>
          </div>
          {latestJob && (
            <div className="text-xs text-slate-600 font-mono-num">
              Status: <span className="font-semibold text-slate-900">{latestJob.status}</span>
            </div>
          )}
        </div>

        {latestJob ? (
          <div className="mt-5 space-y-5">
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm mb-2">
                <span className="font-medium text-slate-800 font-mono-num">
                  Target: {fmt(target)} · Terkumpul: {fmt(collected)}
                </span>
                <span className="font-semibold text-sky-700 font-mono-num">
                  Progress: {pct}% · Sisa target: {fmt(remaining)}
                </span>
              </div>
              <div className="w-full h-3 bg-slate-100 rounded-sm overflow-hidden border border-slate-200">
                <div
                  className="h-full bg-sky-700 transition-all duration-200"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-5 gap-4">
              <div>
                <div className="text-xs text-slate-500">Artikel</div>
                <div className="mt-1 text-lg font-semibold text-slate-900 font-mono-num">{fmt(latestJob.articleCount)}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Jurnal</div>
                <div className="mt-1 text-lg font-semibold text-slate-900 font-mono-num">{fmt(latestJob.journalCount)}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Berita</div>
                <div className="mt-1 text-lg font-semibold text-slate-900 font-mono-num">{fmt(latestJob.newsCount)}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Data Duplikat</div>
                <div className="mt-1 text-lg font-semibold text-amber-700 font-mono-num">{fmt(latestJob.duplicateCount)}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Data Gagal</div>
                <div className="mt-1 text-lg font-semibold text-red-700 font-mono-num">
                  {fmt(latestJob.invalidCount + latestJob.errorCount)}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-4 py-8 border-t border-slate-200 text-center">
            <p className="text-sm text-slate-600">Belum ada sesi pengambilan manual yang dijalankan.</p>
            <button
              type="button"
              onClick={onNavigateToCollector}
              className="mt-3 px-4 py-2 text-sm font-medium text-sky-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
            >
              Mulai Sesi Pertama
            </button>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
        <div className="p-6">
          <h2 className="text-base font-semibold text-slate-900">Monitor Khusus Berita (NEWS Collector)</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Metrik real-time sumber berita nasional, regional, ekonomi, teknologi, pendidikan, olahraga, politik, dan internasional.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Total Berita Tersimpan</div>
            <div className="mt-2 text-2xl font-semibold text-emerald-700 font-mono-num">
              {fmt(metrics.newsMetrics.newsSaved)}
            </div>
          </div>
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Berita Baru per Sesi</div>
            <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono-num">
              {fmt(metrics.newsMetrics.sessionNewsSaved)}
            </div>
          </div>
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Item Ditemukan</div>
            <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono-num">
              {fmt(metrics.newsMetrics.newsFound)}
            </div>
          </div>
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Item Duplikat</div>
            <div className="mt-2 text-2xl font-semibold text-amber-700 font-mono-num">
              {fmt(metrics.newsMetrics.newsDuplicates)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Item Ditolak Filter</div>
            <div className="mt-2 text-xl font-semibold text-slate-900 font-mono-num">
              {fmt(metrics.newsMetrics.newsFilteredOut)}
            </div>
          </div>
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Item Gagal Disimpan</div>
            <div className="mt-2 text-xl font-semibold text-red-700 font-mono-num">
              {fmt(metrics.newsMetrics.newsFailed)}
            </div>
          </div>
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Feed Berhasil</div>
            <div className="mt-2 text-xl font-semibold text-emerald-700 font-mono-num">
              {fmt(metrics.newsMetrics.newsFeedsSucceeded)}
            </div>
          </div>
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Feed Gagal</div>
            <div
              className={`mt-2 text-xl font-semibold font-mono-num ${
                metrics.newsMetrics.newsFeedsFailed > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {fmt(metrics.newsMetrics.newsFeedsFailed)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Sumber Berita Aktif</div>
            <div className="mt-2 text-xl font-semibold text-slate-900 font-mono-num">
              {fmt(metrics.newsMetrics.newsActiveSources)}
            </div>
          </div>
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Sumber Berita Error</div>
            <div
              className={`mt-2 text-xl font-semibold font-mono-num ${
                metrics.newsMetrics.newsErrorSources > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {fmt(metrics.newsMetrics.newsErrorSources)}
            </div>
          </div>
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Pagination Diproses</div>
            <div className="mt-2 text-xl font-semibold text-slate-900 font-mono-num">
              {fmt(metrics.newsMetrics.newsPagesProcessed)}
            </div>
          </div>
        </div>

        <div className="p-6">
          <h3 className="text-sm font-semibold text-slate-900">Berita Baru per Sumber</h3>
          {metrics.newsMetrics.newsPerSource.length > 0 ? (
            <div className="mt-3 max-h-72 overflow-y-auto overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="py-2 pr-4 font-medium">Sumber Berita</th>
                    <th className="py-2 pr-4 font-medium">Status</th>
                    <th className="py-2 pr-4 font-medium text-right">Ditemukan</th>
                    <th className="py-2 pr-4 font-medium text-right">Baru Disimpan</th>
                    <th className="py-2 pr-4 font-medium text-right">Duplikat</th>
                    <th className="py-2 pr-4 font-medium text-right">Difilter</th>
                    <th className="py-2 font-medium text-right">Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {metrics.newsMetrics.newsPerSource.map((src) => (
                    <tr key={src.sourceName} className="hover:bg-slate-50">
                      <td className="py-2 pr-4 font-medium text-slate-900 whitespace-nowrap">{src.sourceName}</td>
                      <td className="py-2 pr-4 text-xs text-slate-600">{src.isActive ? 'Aktif' : 'Nonaktif'}</td>
                      <td className="py-2 pr-4 text-right font-mono-num text-slate-700">{fmt(src.foundCount)}</td>
                      <td className="py-2 pr-4 text-right font-mono-num font-semibold text-emerald-700">
                        {fmt(src.savedCount)}
                      </td>
                      <td className="py-2 pr-4 text-right font-mono-num text-amber-700">{fmt(src.duplicateCount)}</td>
                      <td className="py-2 pr-4 text-right font-mono-num text-slate-600">{fmt(src.filteredCount)}</td>
                      <td className="py-2 text-right font-mono-num text-red-700">{fmt(src.errorCount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-3 text-sm text-slate-500">Belum ada sumber berita terdata pada sesi ini.</p>
          )}
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <h2 className="text-base font-semibold text-slate-900">Riwayat Keyword Pencarian Cerdas</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Keyword yang telah dicari beserta ekspansi sinonim lintas bahasa agar tidak mengulang pencarian yang sama.
        </p>
        {searchHistory.length > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Keyword Utama</th>
                  <th className="py-2.5 pr-4 font-medium">Variasi & Sinonim</th>
                  <th className="py-2.5 pr-4 font-medium text-right">Ditemukan</th>
                  <th className="py-2.5 font-medium text-right">Baru Disimpan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {searchHistory.slice(0, 8).map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-4 font-medium text-slate-900 whitespace-nowrap">{item.baseKeyword}</td>
                    <td className="py-2.5 pr-4 text-xs text-slate-600 max-w-md truncate">
                      {item.expandedKeywords.join(' · ')}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono-num text-slate-700">{fmt(item.totalFound)}</td>
                    <td className="py-2.5 text-right font-mono-num font-medium text-slate-900">{fmt(item.totalSaved)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-4 text-sm text-slate-500">Belum ada kata kunci pencarian tercatat.</p>
        )}
      </section>
    </div>
  );
}
