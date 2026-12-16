import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  AlertTriangle,
  Database,
  Globe,
  History,
  LayoutDashboard,
  Menu,
  PlayCircle,
  Settings,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { CollectorView } from './components/views/CollectorView.tsx';
import { DashboardView } from './components/views/DashboardView.tsx';
import { DatabaseView } from './components/views/DatabaseView.tsx';
import { ErrorLogsView } from './components/views/ErrorLogsView.tsx';
import { HistoryView } from './components/views/HistoryView.tsx';
import { SettingsView } from './components/views/SettingsView.tsx';
import { SourceManagerView } from './components/views/SourceManagerView.tsx';
import {
  createCollectionJob,
  deleteErrorLog,
  ensureUserWorkspace,
  fetchDashboardMetrics,
  type DashboardMetricsData,
  getCheckpointForJob,
  getSettings,
  listDuplicateLogs,
  listJobs,
  listScrapingErrors,
  listSearchHistory,
  listSources,
  saveNewSource,
  toggleSourceActive,
  updateJobStatus,
  updateSettings,
} from './core/firestoreService.ts';
import {
  runManualCollectionLoop,
  type ActivitySnapshot,
  type BatchEventLog,
  type ControlSignal,
} from './core/manualCollectorRunner.ts';
import type {
  CollectionCheckpoint,
  CollectionJob,
  CollectorSettings,
  DataCategory,
  DuplicateLog,
  ScrapingError,
  SearchHistoryEntry,
  SourceEntry,
  SourceType,
} from './core/types.ts';
import { auth, googleProvider } from './firebase.ts';

type PageId =
  | 'dashboard'
  | 'collector'
  | 'database'
  | 'sources'
  | 'history'
  | 'errors'
  | 'settings';

const NAV_ITEMS: Array<{ id: PageId; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'collector', label: 'Collector', icon: PlayCircle },
  { id: 'database', label: 'Database', icon: Database },
  { id: 'sources', label: 'Source Manager', icon: Globe },
  { id: 'history', label: 'Riwayat Pengambilan', icon: History },
  { id: 'errors', label: 'Error Logs', icon: AlertTriangle },
  { id: 'settings', label: 'Pengaturan', icon: Settings },
];

function WorkspaceShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState('');
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [metrics, setMetrics] = useState<DashboardMetricsData>({
    totalSaved: 0,
    totalArticles: 0,
    totalJournals: 0,
    totalNews: 0,
    totalDuplicates: 0,
    activeSources: 0,
    errorSources: 0,
    newsMetrics: {
      newsFound: 0,
      newsSaved: 0,
      sessionNewsSaved: 0,
      newsDuplicates: 0,
      newsFilteredOut: 0,
      newsFailed: 0,
      newsFeedsSucceeded: 0,
      newsFeedsFailed: 0,
      newsActiveSources: 0,
      newsErrorSources: 0,
      newsPagesProcessed: 0,
      newsPerSource: [],
    },
  });
  const [sources, setSources] = useState<SourceEntry[]>([]);
  const [jobs, setJobs] = useState<CollectionJob[]>([]);
  const [duplicateLogs, setDuplicateLogs] = useState<DuplicateLog[]>([]);
  const [errors, setErrors] = useState<ScrapingError[]>([]);
  const [searchHistory, setSearchHistory] = useState<SearchHistoryEntry[]>([]);
  const [settings, setSettings] = useState<CollectorSettings>({
    ownerId: '',
    defaultTarget: 1000,
    defaultBatchSize: 250,
    rateLimitMs: 800,
    similarityThreshold: 0.64,
    respectRobotsTxt: true,
  });

  const [isRunning, setIsRunning] = useState(false);
  const [activeJob, setActiveJob] = useState<CollectionJob | null>(null);
  const [resumableCheckpoint, setResumableCheckpoint] = useState<CollectionCheckpoint | null>(null);
  const [batchLogs, setBatchLogs] = useState<BatchEventLog[]>([]);
  const [activitySnapshot, setActivitySnapshot] = useState<ActivitySnapshot | null>(null);
  const controlSignalRef = useRef<ControlSignal>('RUN');

  const refreshWorkspace = useCallback(async (uid: string) => {
    const [m, srcs, jobList, dups, errs, hist, cfg] = await Promise.all([
      fetchDashboardMetrics(uid),
      listSources(uid),
      listJobs(uid),
      listDuplicateLogs(uid),
      listScrapingErrors(uid),
      listSearchHistory(uid),
      getSettings(uid),
    ]);
    setMetrics(m);
    setSources(srcs);
    setJobs(jobList);
    setDuplicateLogs(dups);
    setErrors(errs);
    setSearchHistory(hist);
    setSettings(cfg);

    const resumable = jobList.find((j) => j.status === 'PAUSED' || j.status === 'FAILED');
    if (resumable) {
      const cp = await getCheckpointForJob(uid, resumable.id);
      setResumableCheckpoint(cp);
    } else {
      setResumableCheckpoint(null);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthReady(true);
      if (u) {
        setAuthError('');
        setLoadingWorkspace(true);
        try {
          await ensureUserWorkspace(u.uid, u.displayName || u.email || 'Collector');
          await refreshWorkspace(u.uid);
        } catch (err) {
          setAuthError(err instanceof Error ? err.message : 'Gagal memuat workspace.');
        } finally {
          setLoadingWorkspace(false);
        }
      }
    });
    return unsub;
  }, [refreshWorkspace]);

  const handleSignIn = async () => {
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Gagal masuk dengan Google.');
    }
  };

  const handleSignOut = async () => {
    controlSignalRef.current = 'PAUSE';
    await signOut(auth);
  };

  const handleStartCollection = async (params: {
    targetCount: number;
    batchSize: number;
    keywords: string[];
    baseKeywordInput: string;
    categories: DataCategory[];
    maxWorkers?: number;
  }) => {
    if (!user || isRunning) return;
    setIsRunning(true);
    controlSignalRef.current = 'RUN';
    setBatchLogs([]);
    setActivitySnapshot({
      statusLabel: 'SEDANG MENGAMBIL DATA',
      category: params.categories.join(', '),
      sourceName: 'Menginisialisasi sesi...',
      batchNumber: 1,
      keywordLabel: params.keywords.slice(0, 3).join(', ') || 'world',
      found: 0,
      saved: 0,
      duplicate: 0,
      invalid: 0,
      error: 0,
      errorMessage: '',
      totalSaved: 0,
      targetCount: params.targetCount,
      percentage: 0,
    });

    try {
      const { job, checkpoint } = await createCollectionJob(user.uid, {
        targetCount: params.targetCount,
        batchSize: params.batchSize,
        keywords: params.keywords,
        categories: params.categories,
      });
      setActiveJob(job);
      setResumableCheckpoint(checkpoint);

      const finalJob = await runManualCollectionLoop({
        uid: user.uid,
        job,
        checkpoint,
        sources,
        settings,
        baseKeywordInput: params.baseKeywordInput,
        maxWorkers: params.maxWorkers ?? 4,
        getControlSignal: () => controlSignalRef.current,
        onActivityUpdate: (snapshot) => {
          setActivitySnapshot(snapshot);
        },
        onProgress: (updatedJob, updatedCp, log) => {
          setActiveJob(updatedJob);
          setResumableCheckpoint(updatedCp);
          if (log) {
            setBatchLogs((prev) => [log, ...prev].slice(0, 50));
          }
        },
      });
      setActiveJob(finalJob);
      await refreshWorkspace(user.uid);
    } finally {
      setIsRunning(false);
    }
  };

  const handleResumeCollection = async () => {
    if (!user || isRunning) return;
    const resumableJob = jobs.find((j) => j.status === 'PAUSED' || j.status === 'FAILED');
    if (!resumableJob) return;
    const cp = await getCheckpointForJob(user.uid, resumableJob.id);
    if (!cp) return;

    setIsRunning(true);
    controlSignalRef.current = 'RUN';
    setActivitySnapshot({
      statusLabel: 'SEDANG MENGAMBIL DATA',
      category: resumableJob.categories.join(', '),
      sourceName: 'Melanjutkan dari checkpoint...',
      batchNumber: cp.lastBatchNumber + 1,
      keywordLabel: resumableJob.keywords.slice(0, 3).join(', ') || 'world',
      found: 0,
      saved: 0,
      duplicate: 0,
      invalid: 0,
      error: 0,
      errorMessage: '',
      totalSaved: resumableJob.savedCount,
      targetCount: resumableJob.targetCount,
      percentage:
        resumableJob.targetCount > 0
          ? Math.min(100, Number(((resumableJob.savedCount / resumableJob.targetCount) * 100).toFixed(1)))
          : 0,
    });
    await updateJobStatus(user.uid, resumableJob.id, 'RUNNING', 'Melanjutkan dari checkpoint terakhir...');
    const runningJob: CollectionJob = { ...resumableJob, status: 'RUNNING' };
    setActiveJob(runningJob);

    try {
      const finalJob = await runManualCollectionLoop({
        uid: user.uid,
        job: runningJob,
        checkpoint: cp,
        sources,
        settings,
        baseKeywordInput: resumableJob.keywords[0] || '',
        getControlSignal: () => controlSignalRef.current,
        onActivityUpdate: (snapshot) => {
          setActivitySnapshot(snapshot);
        },
        onProgress: (updatedJob, updatedCp, log) => {
          setActiveJob(updatedJob);
          setResumableCheckpoint(updatedCp);
          if (log) {
            setBatchLogs((prev) => [log, ...prev].slice(0, 50));
          }
        },
      });
      setActiveJob(finalJob);
      await refreshWorkspace(user.uid);
    } finally {
      setIsRunning(false);
    }
  };

  const handlePauseCollection = () => {
    controlSignalRef.current = 'PAUSE';
  };

  const handleStopCollection = () => {
    controlSignalRef.current = 'STOP';
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm text-slate-600">Memeriksa sesi pengguna...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-8 space-y-5">
          <div>
            <div className="text-xs font-medium text-sky-700">Universal Data Collector</div>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">INDODATA COLLECTOR</h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Masuk untuk membuka workspace pengumpulan Artikel, Jurnal Ilmiah, dan Berita dengan penyimpanan permanen,
              deduplikasi berlapis, rotasi sumber, serta checkpoint otomatis per batch.
            </p>
          </div>
          {authError && (
            <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">{authError}</div>
          )}
          <button
            type="button"
            onClick={handleSignIn}
            className="w-full px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors"
          >
            Masuk dengan Google
          </button>
        </div>
      </div>
    );
  }

  const resumableJob = jobs.find((j) => j.status === 'PAUSED' || j.status === 'FAILED') || null;
  const latestJob = activeJob || jobs[0] || null;
  const currentNav = NAV_ITEMS.find((n) => n.id === activePage);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200">
        <div className="px-6 py-5 border-b border-slate-200">
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            INDODATA COLLECTOR
          </span>
        </div>
        <nav className="flex-1 px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="p-4 border-t border-slate-200 space-y-2">
          <div className="text-xs text-slate-600 truncate">{user.email}</div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
          >
            Keluar
          </button>
        </div>
      </aside>

      <div className="lg:pl-64 flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-8 h-14 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden p-2 text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
              aria-label="Toggle Menu"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            <div className="text-sm font-medium text-slate-800 truncate whitespace-nowrap">
              INDODATA COLLECTOR / {currentNav?.label}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActivePage('collector')}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-sky-700 rounded-md hover:bg-sky-800 transition-colors whitespace-nowrap shrink-0"
            >
              {isRunning ? 'Proses Berjalan' : 'Collector Manual'}
            </button>
          </div>
        </header>

        {mobileMenuOpen && (
          <div className="lg:hidden bg-white border-b border-slate-200 px-4 py-3 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActivePage(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-md ${
                    active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
            <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
              <span className="text-xs text-slate-500 truncate">{user.email}</span>
              <button
                type="button"
                onClick={handleSignOut}
                className="px-3 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded"
              >
                Keluar
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">
          {authError && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="text-xs text-red-800 break-all">{authError}</div>
              <button
                type="button"
                onClick={async () => {
                  if (!user) return;
                  setAuthError('');
                  setLoadingWorkspace(true);
                  try {
                    await ensureUserWorkspace(user.uid, user.displayName || user.email || 'Collector');
                    await refreshWorkspace(user.uid);
                  } catch (err) {
                    setAuthError(err instanceof Error ? err.message : 'Gagal memuat workspace.');
                  } finally {
                    setLoadingWorkspace(false);
                  }
                }}
                className="px-3 py-1.5 text-xs font-medium text-red-800 bg-white border border-red-300 rounded-md hover:bg-red-100 whitespace-nowrap shrink-0 self-start sm:self-auto"
              >
                Coba Lagi
              </button>
            </div>
          )}
          {loadingWorkspace ? (
            <div className="space-y-4">
              <div className="h-8 w-64 bg-slate-200 rounded animate-pulse" />
              <div className="h-40 bg-white border border-slate-200 rounded-lg animate-pulse" />
            </div>
          ) : (
            <>
              {activePage === 'dashboard' && (
                <DashboardView
                  metrics={metrics}
                  latestJob={latestJob}
                  searchHistory={searchHistory}
                  onNavigateToCollector={() => setActivePage('collector')}
                />
              )}
              {activePage === 'collector' && (
                <CollectorView
                  activeJob={activeJob}
                  resumableJob={resumableJob}
                  resumableCheckpoint={resumableCheckpoint}
                  isRunning={isRunning}
                  batchLogs={batchLogs}
                  activitySnapshot={activitySnapshot}
                  defaultBatchSize={settings.defaultBatchSize}
                  onStartCollection={(p) => void handleStartCollection(p)}
                  onPauseCollection={handlePauseCollection}
                  onResumeCollection={() => void handleResumeCollection()}
                  onStopCollection={handleStopCollection}
                />
              )}
              {activePage === 'database' && <DatabaseView uid={user.uid} sources={sources} />}
              {activePage === 'sources' && (
                <SourceManagerView
                  sources={sources}
                  onAddSource={async (input: { name: string; category: DataCategory; sourceType: SourceType; url: string }) => {
                    await saveNewSource(user.uid, input);
                    await refreshWorkspace(user.uid);
                  }}
                  onToggleSource={async (sourceId, nextActive) => {
                    await toggleSourceActive(user.uid, sourceId, nextActive);
                    await refreshWorkspace(user.uid);
                  }}
                />
              )}
              {activePage === 'history' && <HistoryView jobs={jobs} duplicateLogs={duplicateLogs} />}
              {activePage === 'errors' && (
                <ErrorLogsView
                  errors={errors}
                  onDeleteError={async (errorId) => {
                    await deleteErrorLog(user.uid, errorId);
                    await refreshWorkspace(user.uid);
                  }}
                />
              )}
              {activePage === 'settings' && (
                <SettingsView
                  settings={settings}
                  onSaveSettings={async (next) => {
                    await updateSettings(user.uid, next);
                    await refreshWorkspace(user.uid);
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceShell />
    </ErrorBoundary>
  );
}
