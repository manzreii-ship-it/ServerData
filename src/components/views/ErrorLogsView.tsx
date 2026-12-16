import { Trash2 } from 'lucide-react';
import type { ScrapingError } from '../../core/types.ts';

interface ErrorLogsViewProps {
  errors: ScrapingError[];
  onDeleteError: (errorId: string) => Promise<void>;
}

export function ErrorLogsView({ errors, onDeleteError }: ErrorLogsViewProps) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Error Logs</h1>
        <p className="mt-1 text-sm text-slate-600">
          Pelaporan jujur untuk setiap sumber yang gagal diakses, dibatasi rate limit, atau ditolak oleh robots.txt.
        </p>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {errors.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                  <th className="py-3 px-4 font-medium">Sumber</th>
                  <th className="py-3 px-4 font-medium">Kode</th>
                  <th className="py-3 px-4 font-medium">Pesan Error</th>
                  <th className="py-3 px-4 font-medium">URL</th>
                  <th className="py-3 px-4 font-medium text-right">Hapus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {errors.map((err, i) => (
                  <tr key={err.id || `${err.sourceName}-${i}`} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">{err.sourceName}</td>
                    <td className="py-3 px-4 font-mono-num text-xs text-red-700">{err.statusCode || '-'}</td>
                    <td className="py-3 px-4 text-xs text-slate-700 max-w-sm">{err.errorMessage}</td>
                    <td className="py-3 px-4 text-xs font-mono-num text-slate-500 max-w-xs truncate">{err.url}</td>
                    <td className="py-3 px-4 text-right">
                      {err.id && (
                        <button
                          type="button"
                          onClick={() => void onDeleteError(err.id!)}
                          aria-label="Hapus log error"
                          className="p-1.5 text-slate-500 hover:text-red-700 rounded hover:bg-red-50 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-10 text-center text-sm text-slate-600">
            Tidak ada error pengambilan yang tercatat saat ini.
          </div>
        )}
      </section>
    </div>
  );
}
