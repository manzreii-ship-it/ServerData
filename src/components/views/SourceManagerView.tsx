import { useState, type FormEvent } from 'react';
import type { DataCategory, SourceEntry, SourceType } from '../../core/types.ts';

interface SourceManagerViewProps {
  sources: SourceEntry[];
  onAddSource: (input: { name: string; category: DataCategory; sourceType: SourceType; url: string }) => Promise<void>;
  onToggleSource: (sourceId: string, nextActive: boolean) => Promise<void>;
}

function fmt(n: number): string {
  return new Intl.NumberFormat('id-ID').format(n);
}

export function SourceManagerView({ sources, onAddSource, onToggleSource }: SourceManagerViewProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<DataCategory>('NEWS');
  const [sourceType, setSourceType] = useState<SourceType>('RSS');
  const [url, setUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim() || !url.trim()) {
      setError('Nama sumber dan URL wajib diisi.');
      return;
    }
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setError('URL harus menggunakan protokol http atau https.');
        return;
      }
    } catch {
      setError('Format URL tidak valid.');
      return;
    }

    setSaving(true);
    try {
      await onAddSource({ name: name.trim(), category, sourceType, url: url.trim() });
      setName('');
      setUrl('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan sumber.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Source Manager</h1>
        <p className="mt-1 text-sm text-slate-600">
          Kelola daftar sumber Artikel, Jurnal Ilmiah, dan Berita yang dirotasi otomatis selama pengambilan manual.
        </p>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <h2 className="text-base font-semibold text-slate-900">Tambah Sumber Baru</h2>
        <form onSubmit={handleSubmit} className="mt-4 grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Nama Sumber</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Contoh: Kompas RSS"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Kategori</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as DataCategory)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
            >
              <option value="ARTICLE">ARTICLE</option>
              <option value="JOURNAL">JOURNAL</option>
              <option value="NEWS">NEWS</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Jenis Sumber</label>
            <select
              value={sourceType}
              onChange={(e) => setSourceType(e.target.value as SourceType)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
            >
              <option value="RSS">RSS / Atom</option>
              <option value="SITEMAP">XML Sitemap</option>
              <option value="API">REST API</option>
              <option value="ARCHIVE">Archive</option>
            </select>
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-600 mb-1">URL Sumber</label>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/rss.xml"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
            />
          </div>
          <div>
            <button
              type="submit"
              disabled={saving}
              className="w-full px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {saving ? 'Menyimpan...' : 'Tambah Sumber'}
            </button>
          </div>
        </form>
        {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
      </section>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                <th className="py-3 px-4 font-medium">Sumber</th>
                <th className="py-3 px-4 font-medium">Kategori / Tipe</th>
                <th className="py-3 px-4 font-medium text-right">Ditemukan</th>
                <th className="py-3 px-4 font-medium text-right">Baru</th>
                <th className="py-3 px-4 font-medium text-right">Duplikat</th>
                <th className="py-3 px-4 font-medium text-right">Error</th>
                <th className="py-3 px-4 font-medium">Cursor Terakhir</th>
                <th className="py-3 px-4 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {sources.map((src) => (
                <tr key={src.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-900">{src.name}</div>
                    <div className="text-xs text-slate-500 max-w-xs truncate">{src.url}</div>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                    {src.category} · {src.sourceType}
                  </td>
                  <td className="py-3 px-4 text-right font-mono-num text-slate-700">{fmt(src.foundCount)}</td>
                  <td className="py-3 px-4 text-right font-mono-num font-medium text-emerald-700">{fmt(src.savedCount)}</td>
                  <td className="py-3 px-4 text-right font-mono-num text-amber-700">{fmt(src.duplicateCount)}</td>
                  <td className="py-3 px-4 text-right font-mono-num text-red-700">{fmt(src.errorCount)}</td>
                  <td className="py-3 px-4 text-xs font-mono-num text-slate-600 max-w-[140px] truncate">
                    {src.lastCursor || '-'}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => void onToggleSource(src.id, !src.isActive)}
                      className={`px-3 py-1 text-xs font-medium rounded border transition-colors ${
                        src.isActive
                          ? 'text-emerald-800 border-emerald-300 bg-emerald-50 hover:bg-emerald-100'
                          : 'text-slate-600 border-slate-300 bg-slate-100 hover:bg-slate-200'
                      }`}
                    >
                      {src.isActive ? 'Aktif' : 'Nonaktif'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
