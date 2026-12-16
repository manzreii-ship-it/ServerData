import { useCallback, useEffect, useState } from 'react';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import { Download, ExternalLink, Search } from 'lucide-react';
import { exportStreamToCsvBlob, exportStreamToXlsxBlob, triggerBlobDownload } from '../../core/exporter.ts';
import { fetchCollectedDataPage, streamCollectedDataInChunks } from '../../core/firestoreService.ts';
import type { CollectedRecord, SourceEntry } from '../../core/types.ts';

interface DatabaseViewProps {
  uid: string;
  sources: SourceEntry[];
}

export function DatabaseView({ uid, sources }: DatabaseViewProps) {
  const [searchTitle, setSearchTitle] = useState('');
  const [searchKeyword, setSearchKeyword] = useState('');
  const [category, setCategory] = useState('ALL');
  const [sourceName, setSourceName] = useState('ALL');
  const [language, setLanguage] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [pageSize, setPageSize] = useState(25);

  const [rows, setRows] = useState<CollectedRecord[]>([]);
  const [cursorStack, setCursorStack] = useState<Array<QueryDocumentSnapshot | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [nextCursor, setNextCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<CollectedRecord | null>(null);
  const [exportStatus, setExportStatus] = useState('');

  const loadPage = useCallback(
    async (cursor: QueryDocumentSnapshot | null) => {
      setLoading(true);
      try {
        const res = await fetchCollectedDataPage(
          uid,
          { category, sourceName, language },
          pageSize,
          cursor,
        );
        setRows(res.rows);
        setNextCursor(res.lastDoc);
        setHasMore(res.hasMore);
      } finally {
        setLoading(false);
      }
    },
    [uid, category, sourceName, language, pageSize],
  );

  useEffect(() => {
    setCursorStack([null]);
    setPageIndex(0);
    void loadPage(null);
  }, [loadPage]);

  const handleNext = () => {
    if (!hasMore || !nextCursor) return;
    const nextIdx = pageIndex + 1;
    setCursorStack((prev) => {
      const copy = [...prev];
      copy[nextIdx] = nextCursor;
      return copy;
    });
    setPageIndex(nextIdx);
    void loadPage(nextCursor);
  };

  const handlePrevious = () => {
    if (pageIndex === 0) return;
    const prevIdx = pageIndex - 1;
    const prevCursor = cursorStack[prevIdx] || null;
    setPageIndex(prevIdx);
    void loadPage(prevCursor);
  };

  const visibleRows = rows.filter((r) => {
    if (searchTitle.trim() && !r.title.toLowerCase().includes(searchTitle.trim().toLowerCase())) {
      return false;
    }
    if (searchKeyword.trim()) {
      const q = searchKeyword.trim().toLowerCase();
      const hay = `${r.title} ${r.description} ${(r.keywords || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (dateFrom && r.publishedAt && r.publishedAt < dateFrom) return false;
    if (dateTo && r.publishedAt && r.publishedAt > dateTo) return false;
    return true;
  });

  const handleExportCsv = async () => {
    setExportStatus('Menyiapkan ekspor CSV bertahap...');
    try {
      const stream = streamCollectedDataInChunks(uid, { category, sourceName, dateFrom, dateTo }, 200);
      const blob = await exportStreamToCsvBlob(stream, (count) => {
        setExportStatus(`Mengekspor CSV (${count} baris)...`);
      });
      triggerBlobDownload(blob, `indodata_${category.toLowerCase()}_${new Date().toISOString().slice(0, 10)}.csv`);
      setExportStatus('File CSV berhasil diunduh.');
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Gagal mengekspor CSV.');
    }
  };

  const handleExportXlsx = async () => {
    setExportStatus('Menyiapkan ekspor Excel (.xlsx) bertahap...');
    try {
      const stream = streamCollectedDataInChunks(uid, { category, sourceName, dateFrom, dateTo }, 200);
      const blob = await exportStreamToXlsxBlob(stream, (count) => {
        setExportStatus(`Mengekspor Excel (${count} baris)...`);
      });
      triggerBlobDownload(blob, `indodata_${category.toLowerCase()}_${new Date().toISOString().slice(0, 10)}.xlsx`);
      setExportStatus('File Excel (.xlsx) berhasil diunduh.');
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Gagal mengekspor Excel.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Database Viewer & Ekspor</h1>
          <p className="mt-1 text-sm text-slate-600">
            Paginasi langsung dari basis data menggunakan cursor halaman tanpa memuat seluruh isi ke RAM.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            Download CSV
          </button>
          <button
            type="button"
            onClick={handleExportXlsx}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            Download Excel (.xlsx)
          </button>
        </div>
      </div>

      {exportStatus && (
        <div className="px-4 py-2.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-md">
          {exportStatus}
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Cari Judul</label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchTitle}
                onChange={(e) => setSearchTitle(e.target.value)}
                placeholder="Filter judul..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Cari Keyword</label>
            <input
              type="text"
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              placeholder="Misal: konflik, climate..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Kategori</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
            >
              <option value="ALL">Semua Data</option>
              <option value="ARTICLE">Artikel Saja</option>
              <option value="JOURNAL">Jurnal Saja</option>
              <option value="NEWS">Berita Saja</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Sumber</label>
            <select
              value={sourceName}
              onChange={(e) => setSourceName(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
            >
              <option value="ALL">Semua Sumber</option>
              {sources.map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Bahasa</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
            >
              <option value="ALL">Semua Bahasa</option>
              <option value="id">Indonesia (id)</option>
              <option value="en">English (en)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Tanggal Mulai</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Tanggal Akhir</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Baris per Halaman</label>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
            >
              <option value={25}>25 baris</option>
              <option value={50}>50 baris</option>
              <option value={100}>100 baris</option>
            </select>
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-9 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : visibleRows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                  <th className="py-3 px-4 font-medium">Judul</th>
                  <th className="py-3 px-4 font-medium">Kategori / Sumber</th>
                  <th className="py-3 px-4 font-medium">Bahasa</th>
                  <th className="py-3 px-4 font-medium">Tanggal Terbit</th>
                  <th className="py-3 px-4 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {visibleRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 max-w-md">
                      <button
                        type="button"
                        onClick={() => setSelectedRecord(row)}
                        className="text-left font-medium text-slate-900 hover:text-sky-700 transition-colors line-clamp-2"
                      >
                        {row.title}
                      </button>
                      {row.doi && (
                        <div className="mt-0.5 text-xs text-slate-500 font-mono-num">DOI: {row.doi}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                      <span className="font-semibold text-slate-800">{row.category}</span> · {row.sourceName}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono-num text-slate-700 uppercase">{row.language}</td>
                    <td className="py-3 px-4 text-xs font-mono-num text-slate-600 whitespace-nowrap">
                      {row.publishedAt || '-'}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {row.originalUrl && /^https?:\/\//i.test(row.originalUrl) && (
                        <a
                          href={row.originalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline"
                        >
                          Buka <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-10 text-center text-sm text-slate-500">
            Tidak ada data yang sesuai dengan filter pada halaman ini.
          </div>
        )}

        <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="text-xs text-slate-600 font-mono-num">
            Halaman {pageIndex + 1} · Menampilkan {visibleRows.length} baris
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pageIndex === 0 || loading}
              onClick={handlePrevious}
              className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={!hasMore || loading}
              onClick={handleNext}
              className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
            >
              Next
            </button>
          </div>
        </div>
      </section>

      {selectedRecord && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-4">
          <div className="max-w-2xl w-full bg-white border border-slate-200 rounded-lg p-6 max-h-[85vh] overflow-y-auto space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-xs text-slate-500">
                  {selectedRecord.category} · {selectedRecord.sourceName} · {selectedRecord.publishedAt || 'Tanpa tanggal'}
                </div>
                <h3 className="mt-1 text-lg font-semibold text-slate-900">{selectedRecord.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                className="px-3 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 shrink-0"
              >
                Tutup
              </button>
            </div>
            <div className="text-xs text-slate-600 space-y-1 font-mono-num border-y border-slate-200 py-3">
              <div>Penulis: {selectedRecord.author || '-'}</div>
              <div>DOI: {selectedRecord.doi || '-'}</div>
              <div className="break-all">URL Asli: {selectedRecord.originalUrl || '-'}</div>
              <div className="break-all">Hash Konten: {selectedRecord.contentHash}</div>
            </div>
            <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
              {selectedRecord.content || selectedRecord.description}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
