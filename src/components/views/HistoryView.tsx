import type { CollectionJob, DuplicateLog } from '../../core/types.ts';

interface HistoryViewProps {
  jobs: CollectionJob[];
  duplicateLogs: DuplicateLog[];
}

function fmt(n: number): string {
  return new Intl.NumberFormat('id-ID').format(n);
}

export function HistoryView({ jobs, duplicateLogs }: HistoryViewProps) {
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Riwayat Pengambilan & Audit Duplikat</h1>
        <p className="mt-1 text-sm text-slate-600">
          Catatan lengkap setiap sesi pengambilan manual dan item duplikat yang ditolak oleh sistem anti-klon.
        </p>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">Daftar Sesi Pengambilan</h2>
        </div>
        {jobs.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                  <th className="py-2.5 px-4 font-medium">ID Pekerjaan</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Target</th>
                  <th className="py-2.5 px-4 font-medium text-right">Baru</th>
                  <th className="py-2.5 px-4 font-medium text-right">Duplikat</th>
                  <th className="py-2.5 px-4 font-medium text-right">Gagal / Invalid</th>
                  <th className="py-2.5 px-4 font-medium">Keterangan Terakhir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono-num text-xs text-slate-800">{job.id}</td>
                    <td className="py-2.5 px-4 text-xs font-semibold text-slate-900">{job.status}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num text-slate-700">{fmt(job.targetCount)}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num font-medium text-emerald-700">{fmt(job.savedCount)}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num text-amber-700">{fmt(job.duplicateCount)}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num text-red-700">
                      {fmt(job.invalidCount + job.errorCount)}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 max-w-xs truncate">{job.lastMessage}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-8 text-center text-sm text-slate-500">Belum ada riwayat pengambilan.</div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">Log Duplikat & Klon Terdeteksi</h2>
        </div>
        {duplicateLogs.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                  <th className="py-2.5 px-4 font-medium">Judul</th>
                  <th className="py-2.5 px-4 font-medium">Sumber / Kategori</th>
                  <th className="py-2.5 px-4 font-medium">Lapisan Deteksi</th>
                  <th className="py-2.5 px-4 font-medium text-right">Skor Kemiripan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {duplicateLogs.map((log, i) => (
                  <tr key={log.id || `${log.title}-${i}`} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 text-slate-900 max-w-md truncate">{log.title}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                      {log.sourceName} · {log.category}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-mono-num text-amber-800">{log.matchType}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num text-slate-700">
                      {(log.similarityScore * 100).toFixed(0)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-8 text-center text-sm text-slate-500">Belum ada duplikat tercatat.</div>
        )}
      </section>
    </div>
  );
}
