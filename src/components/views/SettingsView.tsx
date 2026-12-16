import { useState, type FormEvent } from 'react';
import type { CollectorSettings } from '../../core/types.ts';

interface SettingsViewProps {
  settings: CollectorSettings;
  onSaveSettings: (next: Pick<CollectorSettings, 'defaultTarget' | 'defaultBatchSize' | 'rateLimitMs' | 'similarityThreshold' | 'respectRobotsTxt'>) => Promise<void>;
}

export function SettingsView({ settings, onSaveSettings }: SettingsViewProps) {
  const [defaultTarget, setDefaultTarget] = useState(settings.defaultTarget);
  const [defaultBatchSize, setDefaultBatchSize] = useState(settings.defaultBatchSize);
  const [rateLimitMs, setRateLimitMs] = useState(settings.rateLimitMs);
  const [similarityThreshold, setSimilarityThreshold] = useState(settings.similarityThreshold);
  const [respectRobotsTxt, setRespectRobotsTxt] = useState(settings.respectRobotsTxt);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMessage('');
    try {
      await onSaveSettings({
        defaultTarget,
        defaultBatchSize,
        rateLimitMs,
        similarityThreshold,
        respectRobotsTxt,
      });
      setStatusMessage('Pengaturan berhasil disimpan.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Pengaturan</h1>
        <p className="mt-1 text-sm text-slate-600">
          Konfigurasi parameter deduplikasi, rate limit sumber, serta panduan deployment Python Streamlit & Neon PostgreSQL.
        </p>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <h2 className="text-base font-semibold text-slate-900">Parameter Pengambilan & Deduplikasi</h2>
        <form onSubmit={handleSubmit} className="mt-5 space-y-5 max-w-2xl">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target Default</label>
              <input
                type="number"
                min={1}
                max={10000000}
                value={defaultTarget}
                onChange={(e) => setDefaultTarget(Number(e.target.value) || 1000)}
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
              />
            </div>
            <div>
              <label htmlFor="settings-adaptive-batch" className="block text-xs font-medium text-slate-700 mb-1">
                Adaptive Batch Default
              </label>
              <select
                id="settings-adaptive-batch"
                value={[100, 250, 500, 1000].includes(defaultBatchSize) ? defaultBatchSize : 250}
                onChange={(e) => setDefaultBatchSize(Number(e.target.value) || 250)}
                className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
              >
                <option value={100}>100 data</option>
                <option value={250}>250 data</option>
                <option value={500}>500 data</option>
                <option value={1000}>1.000 data</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Jeda Rate Limit Antar Gelombang (ms)</label>
              <input
                type="number"
                min={100}
                max={30000}
                step={100}
                value={rateLimitMs}
                onChange={(e) => setRateLimitMs(Number(e.target.value) || 800)}
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-700"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Ambang Kemiripan Judul ({(similarityThreshold * 100).toFixed(0)}%)
              </label>
              <input
                type="range"
                min={0.5}
                max={0.95}
                step={0.01}
                value={similarityThreshold}
                onChange={(e) => setSimilarityThreshold(Number(e.target.value))}
                className="w-full mt-2 accent-sky-700"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={respectRobotsTxt}
              onChange={(e) => setRespectRobotsTxt(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-sky-700 focus:ring-sky-700"
            />
            Patuhi aturan robots.txt pada setiap host sumber sebelum mengambil data
          </label>

          <div className="flex items-center gap-4 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
            </button>
            {statusMessage && <span className="text-xs font-medium text-slate-700">{statusMessage}</span>}
          </div>
        </form>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Paket Proyek Python Streamlit & Neon PostgreSQL (Fast Engine)</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          Seluruh struktur kode Python Streamlit siap deploy ke Streamlit Community Cloud tersedia di direktori{' '}
          <span className="font-mono-num font-medium text-slate-900">indodata-collector/</span> dengan ThreadPoolExecutor paralel (3–5 worker),{' '}
          Connection Pool Neon PostgreSQL, bulk deduplikasi, dan{' '}
          <span className="font-mono-num">bulk_insert_collected_records()</span> berbasis{' '}
          <span className="font-mono-num">ON CONFLICT DO NOTHING RETURNING</span>.
        </p>
        <pre className="p-4 text-xs font-mono-num bg-slate-900 text-slate-100 rounded-md overflow-x-auto">
{`# Streamlit Community Cloud Secrets (.streamlit/secrets.toml)
DATABASE_URL = "postgresql://<user>:<password>@<host>.neon.tech/neondb?sslmode=require"

# Jalankan secara lokal atau dari GitHub
cd indodata-collector
pip install -r requirements.txt
streamlit run app.py`}
        </pre>
      </section>
    </div>
  );
}
