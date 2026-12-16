import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase.ts';
import { computeTitleSimilarity, sha256Hex, type ValidatedRecordPayload } from './dedupUtils.ts';
import type {
  CollectedRecord,
  CollectionCheckpoint,
  CollectionJob,
  CollectorSettings,
  DataCategory,
  DuplicateLog,
  MatchLayerType,
  ScrapingError,
  SearchHistoryEntry,
  SourceEntry,
  SourceType,
} from './types.ts';

export const DEFAULT_SOURCES: Array<{
  id: string;
  name: string;
  category: DataCategory;
  sourceType: SourceType;
  url: string;
}> = [
  // JOURNAL (preserved intact)
  { id: 'src_crossref', name: 'Crossref Scientific Works', category: 'JOURNAL', sourceType: 'API', url: 'https://api.crossref.org/works' },
  { id: 'src_openalex', name: 'OpenAlex Research Works', category: 'JOURNAL', sourceType: 'API', url: 'https://api.openalex.org/works' },
  { id: 'src_doaj', name: 'DOAJ Open Access Journals', category: 'JOURNAL', sourceType: 'API', url: 'https://doaj.org/api/search/articles' },
  { id: 'src_semantic', name: 'Semantic Scholar Papers', category: 'JOURNAL', sourceType: 'API', url: 'https://api.semanticscholar.org/graph/v1/paper/search' },
  { id: 'src_arxiv_cs', name: 'arXiv Computer Science RSS', category: 'JOURNAL', sourceType: 'RSS', url: 'https://rss.arxiv.org/rss/cs' },

  // ARTICLE (preserved intact)
  { id: 'src_devto', name: 'Dev.to Public Articles API', category: 'ARTICLE', sourceType: 'API', url: 'https://dev.to/api/articles' },
  { id: 'src_wikipedia', name: 'Wikipedia OpenSearch API', category: 'ARTICLE', sourceType: 'API', url: 'https://en.wikipedia.org/w/api.php' },
  { id: 'src_hn', name: 'Hacker News Algolia API', category: 'ARTICLE', sourceType: 'API', url: 'https://hn.algolia.com/api/v1/search' },
  { id: 'src_conversation', name: 'The Conversation Global RSS', category: 'ARTICLE', sourceType: 'RSS', url: 'https://theconversation.com/global/articles.atom' },

  // NEWS — Verified Indonesia Nasional, Regional, Politik, Ekonomi, Bisnis, Teknologi, Pendidikan, Kesehatan, Olahraga, Hukum, Lingkungan, Internasional
  { id: 'src_antara', name: 'Antara News Terkini', category: 'NEWS', sourceType: 'RSS', url: 'https://www.antaranews.com/rss/terkini.xml' },
  { id: 'src_antara_top', name: 'Antara News Top News', category: 'NEWS', sourceType: 'RSS', url: 'https://www.antaranews.com/rss/top-news.xml' },
  { id: 'src_antara_politik', name: 'Antara Politik', category: 'NEWS', sourceType: 'RSS', url: 'https://www.antaranews.com/rss/politik.xml' },
  { id: 'src_antara_hukum', name: 'Antara Hukum', category: 'NEWS', sourceType: 'RSS', url: 'https://www.antaranews.com/rss/hukum.xml' },
  { id: 'src_antara_ekonomi', name: 'Antara Ekonomi', category: 'NEWS', sourceType: 'RSS', url: 'https://www.antaranews.com/rss/ekonomi.xml' },
  { id: 'src_antara_metro', name: 'Antara Metro Regional', category: 'NEWS', sourceType: 'RSS', url: 'https://www.antaranews.com/rss/metro.xml' },
  { id: 'src_antara_olahraga', name: 'Antara Olahraga', category: 'NEWS', sourceType: 'RSS', url: 'https://www.antaranews.com/rss/olahraga.xml' },
  { id: 'src_antara_tekno', name: 'Antara Teknologi', category: 'NEWS', sourceType: 'RSS', url: 'https://www.antaranews.com/rss/tekno.xml' },
  { id: 'src_antara_humaniora', name: 'Antara Humaniora Pendidikan', category: 'NEWS', sourceType: 'RSS', url: 'https://www.antaranews.com/rss/humaniora.xml' },
  { id: 'src_antara_lifestyle', name: 'Antara Gaya Hidup Kesehatan', category: 'NEWS', sourceType: 'RSS', url: 'https://www.antaranews.com/rss/lifestyle.xml' },
  { id: 'src_antara_bumi', name: 'Antara Warta Bumi Lingkungan', category: 'NEWS', sourceType: 'RSS', url: 'https://www.antaranews.com/rss/warta-bumi.xml' },
  { id: 'src_antara_dunia', name: 'Antara News Dunia', category: 'NEWS', sourceType: 'RSS', url: 'https://www.antaranews.com/rss/dunia.xml' },
  { id: 'src_antara_jatim', name: 'Antara Regional Jatim', category: 'NEWS', sourceType: 'RSS', url: 'https://jatim.antaranews.com/rss/terkini.xml' },
  { id: 'src_antara_jabar', name: 'Antara Regional Jabar', category: 'NEWS', sourceType: 'RSS', url: 'https://jabar.antaranews.com/rss/terkini.xml' },
  { id: 'src_antara_jateng', name: 'Antara Regional Jateng', category: 'NEWS', sourceType: 'RSS', url: 'https://jateng.antaranews.com/rss/terkini.xml' },
  { id: 'src_antara_sumut', name: 'Antara Regional Sumut', category: 'NEWS', sourceType: 'RSS', url: 'https://sumut.antaranews.com/rss/terkini.xml' },
  { id: 'src_antara_sulsel', name: 'Antara Regional Sulsel', category: 'NEWS', sourceType: 'RSS', url: 'https://makassar.antaranews.com/rss/terkini.xml' },
  { id: 'src_antara_bali', name: 'Antara Regional Bali', category: 'NEWS', sourceType: 'RSS', url: 'https://bali.antaranews.com/rss/terkini.xml' },
  { id: 'src_antara_aceh', name: 'Antara Regional Aceh', category: 'NEWS', sourceType: 'RSS', url: 'https://aceh.antaranews.com/rss/terkini.xml' },
  { id: 'src_antara_riau', name: 'Antara Regional Riau', category: 'NEWS', sourceType: 'RSS', url: 'https://riau.antaranews.com/rss/terkini.xml' },
  { id: 'src_antara_kalbar', name: 'Antara Regional Kalbar', category: 'NEWS', sourceType: 'RSS', url: 'https://kalbar.antaranews.com/rss/terkini.xml' },
  { id: 'src_antara_kaltim', name: 'Antara Regional Kaltim', category: 'NEWS', sourceType: 'RSS', url: 'https://kaltim.antaranews.com/rss/terkini.xml' },
  { id: 'src_antara_papua', name: 'Antara Regional Papua', category: 'NEWS', sourceType: 'RSS', url: 'https://papua.antaranews.com/rss/terkini.xml' },
  { id: 'src_antara_yogya', name: 'Antara Regional Yogya', category: 'NEWS', sourceType: 'RSS', url: 'https://jogja.antaranews.com/rss/terkini.xml' },
  { id: 'src_cnn_nasional', name: 'CNN Indonesia Nasional', category: 'NEWS', sourceType: 'RSS', url: 'https://www.cnnindonesia.com/nasional/rss' },
  { id: 'src_cnn_ekonomi', name: 'CNN Indonesia Ekonomi', category: 'NEWS', sourceType: 'RSS', url: 'https://www.cnnindonesia.com/ekonomi/rss' },
  { id: 'src_cnn_tekno', name: 'CNN Indonesia Teknologi', category: 'NEWS', sourceType: 'RSS', url: 'https://www.cnnindonesia.com/teknologi/rss' },
  { id: 'src_cnn_olahraga', name: 'CNN Indonesia Olahraga', category: 'NEWS', sourceType: 'RSS', url: 'https://www.cnnindonesia.com/olahraga/rss' },
  { id: 'src_cnn_inter', name: 'CNN Indonesia Internasional', category: 'NEWS', sourceType: 'RSS', url: 'https://www.cnnindonesia.com/internasional/rss' },
  { id: 'src_cnn_kesehatan', name: 'CNN Gaya Hidup Kesehatan', category: 'NEWS', sourceType: 'RSS', url: 'https://www.cnnindonesia.com/gaya-hidup/rss' },
  { id: 'src_cnbc_news', name: 'CNBC Indonesia News', category: 'NEWS', sourceType: 'RSS', url: 'https://www.cnbcindonesia.com/news/rss' },
  { id: 'src_cnbc_market', name: 'CNBC Indonesia Market', category: 'NEWS', sourceType: 'RSS', url: 'https://www.cnbcindonesia.com/market/rss' },
  { id: 'src_cnbc_tech', name: 'CNBC Indonesia Tech', category: 'NEWS', sourceType: 'RSS', url: 'https://www.cnbcindonesia.com/tech/rss' },
  { id: 'src_cnbc_syariah', name: 'CNBC Indonesia Syariah', category: 'NEWS', sourceType: 'RSS', url: 'https://www.cnbcindonesia.com/syariah/rss' },
  { id: 'src_cnbc_entrepreneur', name: 'CNBC Indonesia Entrepreneur', category: 'NEWS', sourceType: 'RSS', url: 'https://www.cnbcindonesia.com/entrepreneur/rss' },
  { id: 'src_detik_news', name: 'Detik News Nasional', category: 'NEWS', sourceType: 'RSS', url: 'https://news.detik.com/berita/rss' },
  { id: 'src_detik_finance', name: 'Detik Finance Ekonomi', category: 'NEWS', sourceType: 'RSS', url: 'https://finance.detik.com/rss' },
  { id: 'src_detik_inet', name: 'Detik Inet Teknologi', category: 'NEWS', sourceType: 'RSS', url: 'https://inet.detik.com/rss' },
  { id: 'src_detik_sport', name: 'Detik Sport Olahraga', category: 'NEWS', sourceType: 'RSS', url: 'https://sport.detik.com/rss' },
  { id: 'src_detik_edu', name: 'Detik Edu Pendidikan', category: 'NEWS', sourceType: 'RSS', url: 'https://www.detik.com/edu/rss' },
  { id: 'src_detik_health', name: 'Detik Health Kesehatan', category: 'NEWS', sourceType: 'RSS', url: 'https://health.detik.com/rss' },
  { id: 'src_detik_jabar', name: 'Detik Jabar Regional', category: 'NEWS', sourceType: 'RSS', url: 'https://www.detik.com/jabar/rss' },
  { id: 'src_detik_jateng', name: 'Detik Jateng Regional', category: 'NEWS', sourceType: 'RSS', url: 'https://www.detik.com/jateng/rss' },
  { id: 'src_detik_jatim', name: 'Detik Jatim Regional', category: 'NEWS', sourceType: 'RSS', url: 'https://www.detik.com/jatim/rss' },
  { id: 'src_detik_bali', name: 'Detik Bali Regional', category: 'NEWS', sourceType: 'RSS', url: 'https://www.detik.com/bali/rss' },
  { id: 'src_detik_sumut', name: 'Detik Sumut Regional', category: 'NEWS', sourceType: 'RSS', url: 'https://www.detik.com/sumut/rss' },
  { id: 'src_detik_sulsel', name: 'Detik Sulsel Regional', category: 'NEWS', sourceType: 'RSS', url: 'https://www.detik.com/sulsel/rss' },
  { id: 'src_tempo', name: 'Tempo Nasional RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://rss.tempo.co/nasional' },
  { id: 'src_tempo_bisnis', name: 'Tempo Bisnis Ekonomi RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://rss.tempo.co/bisnis' },
  { id: 'src_republika', name: 'Republika Online RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://www.republika.co.id/rss' },
  { id: 'src_republika_nasional', name: 'Republika Nasional RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://www.republika.co.id/rss/nasional' },
  { id: 'src_republika_ekonomi', name: 'Republika Ekonomi RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://www.republika.co.id/rss/ekonomi' },
  { id: 'src_republika_inter', name: 'Republika Internasional RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://www.republika.co.id/rss/internasional' },
  { id: 'src_republika_dunia', name: 'Republika Dunia RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://www.republika.co.id/rss/dunia' },
  { id: 'src_republika_pend', name: 'Republika Pendidikan RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://www.republika.co.id/rss/pendidikan' },
  { id: 'src_republika_bola', name: 'Republika Sepakbola RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://www.republika.co.id/rss/sepakbola' },
  { id: 'src_sindo_nasional', name: 'Sindonews Nasional RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://nasional.sindonews.com/rss' },
  { id: 'src_sindo_ekbis', name: 'Sindonews Ekbis RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://ekbis.sindonews.com/rss' },
  { id: 'src_sindo_daerah', name: 'Sindonews Daerah Regional RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://daerah.sindonews.com/rss' },
  { id: 'src_sindo_tekno', name: 'Sindonews Tekno RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://tekno.sindonews.com/rss' },
  { id: 'src_sindo_edukasi', name: 'Sindonews Edukasi RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://edukasi.sindonews.com/rss' },
  { id: 'src_sindo_sports', name: 'Sindonews Sports RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://sports.sindonews.com/rss' },
  { id: 'src_sindo_lifestyle', name: 'Sindonews Lifestyle Kesehatan', category: 'NEWS', sourceType: 'RSS', url: 'https://lifestyle.sindonews.com/rss' },
  { id: 'src_sindo_inter', name: 'Sindonews International RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://international.sindonews.com/rss' },
  { id: 'src_okezone_news', name: 'Okezone News RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://sindikasi.okezone.com/index.php/rss/1/RSS2.0' },
  { id: 'src_okezone_econ', name: 'Okezone Economy RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://sindikasi.okezone.com/index.php/rss/11/RSS2.0' },
  { id: 'src_okezone_tech', name: 'Okezone Techno RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://sindikasi.okezone.com/index.php/rss/16/RSS2.0' },
  { id: 'src_okezone_sports', name: 'Okezone Sports RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://sindikasi.okezone.com/index.php/rss/14/RSS2.0' },
  { id: 'src_okezone_bola', name: 'Okezone Bola RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://sindikasi.okezone.com/index.php/rss/15/RSS2.0' },
  { id: 'src_viva', name: 'VIVA.co.id Berita RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://www.viva.co.id/get/all' },
  { id: 'src_viva_bola', name: 'VIVA.co.id Bola RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://www.viva.co.id/get/bola' },
  { id: 'src_jpnn', name: 'JPNN.com Nasional RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://www.jpnn.com/index.php?mib=rss' },
  { id: 'src_liputan6', name: 'Liputan6 News RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://feed.liputan6.com/rss/news' },
  { id: 'src_rri', name: 'RRI Berita Nasional RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://www.rri.co.id/rss' },
  { id: 'src_kumparan', name: 'Kumparan News RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://lapi.kumparan.com/v2.0/rss/' },
  { id: 'src_katadata', name: 'Katadata Ekonomi RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://katadata.co.id/rss' },
  { id: 'src_bbc_id', name: 'BBC Indonesia RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://feeds.bbci.co.uk/indonesia/rss.xml' },
  { id: 'src_dw_id', name: 'DW Indonesia RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://rss.dw.com/xml/rss-ind-all' },
  { id: 'src_gnews_id_top', name: 'Google News Indonesia Utama', category: 'NEWS', sourceType: 'RSS', url: 'https://news.google.com/rss?hl=id&gl=ID&ceid=ID:id' },
  { id: 'src_gnews_id_search', name: 'Google News Indonesia Pencarian', category: 'NEWS', sourceType: 'API', url: 'https://news.google.com/rss/search' },
  { id: 'src_mongabay_wp', name: 'Mongabay Indonesia WP API', category: 'NEWS', sourceType: 'API', url: 'https://www.mongabay.co.id/wp-json/wp/v2/posts' },
  { id: 'src_cifor_wp', name: 'CIFOR Forests News ID WP API', category: 'NEWS', sourceType: 'API', url: 'https://forestsnews.cifor.org/wp-json/wp/v2/posts' },
  { id: 'src_bbc', name: 'BBC World News RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
  { id: 'src_aljazeera', name: 'Al Jazeera English RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://www.aljazeera.com/xml/rss/all.xml' },
  { id: 'src_guardian', name: 'The Guardian World RSS', category: 'NEWS', sourceType: 'RSS', url: 'https://www.theguardian.com/world/rss' },
  { id: 'src_gdelt', name: 'GDELT Global News API', category: 'NEWS', sourceType: 'API', url: 'https://api.gdeltproject.org/api/v2/doc/doc' },
];

export async function ensureUserWorkspace(uid: string, displayName: string): Promise<void> {
  const userPath = `users/${uid}`;
  const safeDisplayName = (displayName || 'Collector').trim().slice(0, 120) || 'Collector';

  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName: safeDisplayName,
        role: 'collector',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }

  const sourcesPath = `users/${uid}/sources`;
  try {
    const sourcesCol = collection(db, 'users', uid, 'sources');
    const existingSources = await getDocs(query(sourcesCol, where('ownerId', '==', uid), limit(200)));
    const existingIds = new Set(existingSources.docs.map((d) => d.id));
    const missingSources = DEFAULT_SOURCES.filter((s) => !existingIds.has(s.id));

    // Firestore limits get()/exists() calls to 20 per writeBatch (each create evaluates hasParentUser)
    const SOURCE_BATCH_LIMIT = 15;
    for (let i = 0; i < missingSources.length; i += SOURCE_BATCH_LIMIT) {
      const chunk = missingSources.slice(i, i + SOURCE_BATCH_LIMIT);
      const batch = writeBatch(db);
      for (const s of chunk) {
        batch.set(doc(db, 'users', uid, 'sources', s.id), {
          ownerId: uid,
          name: s.name.slice(0, 200),
          category: s.category,
          sourceType: s.sourceType,
          url: s.url.slice(0, 2000),
          isActive: true,
          foundCount: 0,
          savedCount: 0,
          duplicateCount: 0,
          filteredCount: 0,
          errorCount: 0,
          lastCursor: '',
          lastError: '',
          lastCheckedAt: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, sourcesPath);
  }

  const settingsPath = `users/${uid}/settings/collector`;
  try {
    const settingsRef = doc(db, 'users', uid, 'settings', 'collector');
    const settingsSnap = await getDoc(settingsRef);
    if (!settingsSnap.exists()) {
      await setDoc(settingsRef, {
        ownerId: uid,
        defaultTarget: 1000,
        defaultBatchSize: 250,
        rateLimitMs: 800,
        similarityThreshold: 0.64,
        respectRobotsTxt: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, settingsPath);
  }
}

export interface NewsSourceBreakdown {
  sourceName: string;
  isActive: boolean;
  foundCount: number;
  savedCount: number;
  duplicateCount: number;
  filteredCount: number;
  errorCount: number;
}

export interface NewsDashboardMetrics {
  newsFound: number;
  newsSaved: number;
  sessionNewsSaved: number;
  newsDuplicates: number;
  newsFilteredOut: number;
  newsFailed: number;
  newsFeedsSucceeded: number;
  newsFeedsFailed: number;
  newsActiveSources: number;
  newsErrorSources: number;
  newsPagesProcessed: number;
  newsPerSource: NewsSourceBreakdown[];
}

export interface DashboardMetricsData {
  totalSaved: number;
  totalArticles: number;
  totalJournals: number;
  totalNews: number;
  totalDuplicates: number;
  activeSources: number;
  errorSources: number;
  newsMetrics: NewsDashboardMetrics;
}

export async function fetchDashboardMetrics(uid: string): Promise<DashboardMetricsData> {
  const basePath = `users/${uid}/collected_data`;
  try {
    const col = collection(db, 'users', uid, 'collected_data');
    const [allAgg, artAgg, jourAgg, newsAgg, dupAgg, sourcesSnap, batchesSnap, jobsSnap] = await Promise.all([
      getCountFromServer(query(col, where('ownerId', '==', uid))),
      getCountFromServer(query(col, where('ownerId', '==', uid), where('category', '==', 'ARTICLE'))),
      getCountFromServer(query(col, where('ownerId', '==', uid), where('category', '==', 'JOURNAL'))),
      getCountFromServer(query(col, where('ownerId', '==', uid), where('category', '==', 'NEWS'))),
      getCountFromServer(query(collection(db, 'users', uid, 'duplicate_logs'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'users', uid, 'sources'), where('ownerId', '==', uid), limit(200))),
      getDocs(query(collection(db, 'users', uid, 'collection_batches'), where('ownerId', '==', uid), limit(500))),
      getDocs(
        query(
          collection(db, 'users', uid, 'collection_jobs'),
          where('ownerId', '==', uid),
          orderBy('createdAt', 'desc'),
          limit(10),
        ),
      ),
    ]);

    let activeSources = 0;
    let errorSources = 0;
    let newsFound = 0;
    let newsDuplicates = 0;
    let newsFilteredOutFromSources = 0;
    let newsActiveSources = 0;
    let newsErrorSources = 0;
    const newsSourceIds = new Set<string>();
    const newsPerSource: NewsSourceBreakdown[] = [];

    sourcesSnap.forEach((d) => {
      const data = d.data();
      if (data.isActive) activeSources++;
      if ((data.errorCount || 0) > 0) errorSources++;

      if (data.category === 'NEWS') {
        newsSourceIds.add(d.id);
        const foundCount = Number(data.foundCount || 0);
        const savedCount = Number(data.savedCount || 0);
        const duplicateCount = Number(data.duplicateCount || 0);
        const filteredCount = Number(data.filteredCount || 0);
        const errCount = Number(data.errorCount || 0);
        newsFound += foundCount;
        newsDuplicates += duplicateCount;
        newsFilteredOutFromSources += filteredCount;
        if (data.isActive) newsActiveSources++;
        if (errCount > 0) newsErrorSources++;
        newsPerSource.push({
          sourceName: String(data.name || d.id),
          isActive: Boolean(data.isActive),
          foundCount,
          savedCount,
          duplicateCount,
          filteredCount,
          errorCount: errCount,
        });
      }
    });

    newsPerSource.sort((a, b) => b.savedCount - a.savedCount || b.foundCount - a.foundCount);

    let newsPagesProcessed = 0;
    let newsFeedsSucceeded = 0;
    let newsFeedsFailed = 0;
    let newsFailed = 0;
    let newsFilteredOutFromBatches = 0;
    batchesSnap.forEach((b) => {
      const data = b.data();
      if (newsSourceIds.has(String(data.sourceId || ''))) {
        newsPagesProcessed++;
        if (data.status === 'FAILED') {
          newsFeedsFailed++;
        } else {
          newsFeedsSucceeded++;
        }
        newsFailed += Number(data.invalidCount || 0) + Number(data.errorCount || 0);
        newsFilteredOutFromBatches += Number(data.filteredCount || 0);
      }
    });

    let sessionNewsSaved = 0;
    for (const jDoc of jobsSnap.docs) {
      const j = jDoc.data();
      const cats = Array.isArray(j.categories) ? j.categories : [];
      if (cats.includes('NEWS') || Number(j.newsCount || 0) > 0) {
        sessionNewsSaved = Number(j.newsCount || 0);
        break;
      }
    }

    return {
      totalSaved: allAgg.data().count,
      totalArticles: artAgg.data().count,
      totalJournals: jourAgg.data().count,
      totalNews: newsAgg.data().count,
      totalDuplicates: dupAgg.data().count,
      activeSources,
      errorSources,
      newsMetrics: {
        newsFound,
        newsSaved: newsAgg.data().count,
        sessionNewsSaved,
        newsDuplicates,
        newsFilteredOut: Math.max(newsFilteredOutFromSources, newsFilteredOutFromBatches),
        newsFailed,
        newsFeedsSucceeded,
        newsFeedsFailed,
        newsActiveSources,
        newsErrorSources,
        newsPagesProcessed,
        newsPerSource,
      },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, basePath);
  }
}

export async function listSources(uid: string): Promise<SourceEntry[]> {
  const path = `users/${uid}/sources`;
  try {
    const snap = await getDocs(query(collection(db, 'users', uid, 'sources'), where('ownerId', '==', uid), limit(200)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SourceEntry, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveNewSource(
  uid: string,
  input: { name: string; category: DataCategory; sourceType: SourceType; url: string },
): Promise<void> {
  const slug = (await sha256Hex(input.url)).slice(0, 16);
  const id = `src_${slug}`;
  const path = `users/${uid}/sources/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'sources', id), {
      ownerId: uid,
      name: input.name.slice(0, 200),
      category: input.category,
      sourceType: input.sourceType,
      url: input.url.slice(0, 2000),
      isActive: true,
      foundCount: 0,
      savedCount: 0,
      duplicateCount: 0,
      filteredCount: 0,
      errorCount: 0,
      lastCursor: '',
      lastError: '',
      lastCheckedAt: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function toggleSourceActive(uid: string, sourceId: string, nextActive: boolean): Promise<void> {
  const path = `users/${uid}/sources/${sourceId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'sources', sourceId), {
      isActive: nextActive,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateSourceStats(
  uid: string,
  source: SourceEntry,
  deltas: {
    found: number;
    saved: number;
    duplicate: number;
    filtered?: number;
    error: number;
    lastCursor?: string;
    lastError?: string;
  },
): Promise<void> {
  const path = `users/${uid}/sources/${source.id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'sources', source.id), {
      foundCount: source.foundCount + deltas.found,
      savedCount: source.savedCount + deltas.saved,
      duplicateCount: source.duplicateCount + deltas.duplicate,
      filteredCount: (source.filteredCount || 0) + (deltas.filtered || 0),
      errorCount: source.errorCount + deltas.error,
      lastCursor: (deltas.lastCursor ?? source.lastCursor).slice(0, 500),
      lastError: (deltas.lastError ?? source.lastError).slice(0, 1000),
      lastCheckedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function getSettings(uid: string): Promise<CollectorSettings> {
  const path = `users/${uid}/settings/collector`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'settings', 'collector'));
    if (snap.exists()) {
      return snap.data() as CollectorSettings;
    }
    return {
      ownerId: uid,
      defaultTarget: 1000,
      defaultBatchSize: 250,
      rateLimitMs: 800,
      similarityThreshold: 0.64,
      respectRobotsTxt: true,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function updateSettings(
  uid: string,
  settings: Pick<CollectorSettings, 'defaultTarget' | 'defaultBatchSize' | 'rateLimitMs' | 'similarityThreshold' | 'respectRobotsTxt'>,
): Promise<void> {
  const path = `users/${uid}/settings/collector`;
  try {
    await updateDoc(doc(db, 'users', uid, 'settings', 'collector'), {
      ...settings,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listRecentTitlesForSimilarity(uid: string): Promise<Array<{ id: string; title: string; publishedAt: string }>> {
  const path = `users/${uid}/collected_data`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users', uid, 'collected_data'),
        where('ownerId', '==', uid),
        orderBy('collectedAt', 'desc'),
        limit(120),
      ),
    );
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title || ''),
        publishedAt: String(data.publishedAt || ''),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

async function buildDedupKeyEntries(payload: ValidatedRecordPayload): Promise<Array<{ id: string; keyType: MatchLayerType; keyValue: string }>> {
  const candidates: Array<{ keyType: MatchLayerType; keyValue: string }> = [];
  if (payload.doi) candidates.push({ keyType: 'DOI', keyValue: payload.doi });
  if (payload.originalUrl) candidates.push({ keyType: 'ORIGINAL_URL', keyValue: payload.originalUrl });
  if (payload.canonicalUrl) candidates.push({ keyType: 'CANONICAL_URL', keyValue: payload.canonicalUrl });
  if (payload.normalizedUrl) candidates.push({ keyType: 'NORMALIZED_URL', keyValue: payload.normalizedUrl });
  if (payload.guid) candidates.push({ keyType: 'GUID', keyValue: payload.guid });
  if (payload.titleDateKey) candidates.push({ keyType: 'TITLE_DATE', keyValue: payload.titleDateKey });
  if (payload.contentHash) candidates.push({ keyType: 'CONTENT_HASH', keyValue: payload.contentHash });

  const results: Array<{ id: string; keyType: MatchLayerType; keyValue: string }> = [];
  for (const c of candidates) {
    const hash = await sha256Hex(`${c.keyType}:${c.keyValue}`);
    results.push({
      id: `${c.keyType}_${hash.slice(0, 24)}`,
      keyType: c.keyType,
      keyValue: c.keyValue.slice(0, 1000),
    });
  }
  return results;
}

export async function checkAndPersistRecord(
  uid: string,
  jobId: string,
  payload: ValidatedRecordPayload,
  sessionCache: {
    seenKeys: Set<string>;
    recentTitles: Array<{ id: string; title: string; publishedAt: string }>;
  },
  similarityThreshold: number,
): Promise<{ status: 'SAVED'; recordId: string } | { status: 'DUPLICATE'; matchType: MatchLayerType; matchedRecordId: string; similarityScore: number }> {
  const keyEntries = await buildDedupKeyEntries(payload);

  // 1. Session memory check
  for (const k of keyEntries) {
    if (sessionCache.seenKeys.has(k.id)) {
      return { status: 'DUPLICATE', matchType: k.keyType, matchedRecordId: '', similarityScore: 1 };
    }
  }

  // 2. Persistent Firestore dedup_keys check (survives browser/server restart)
  for (const k of keyEntries) {
    const keyRef = doc(db, 'users', uid, 'dedup_keys', k.id);
    const snap = await getDoc(keyRef);
    if (snap.exists()) {
      sessionCache.seenKeys.add(k.id);
      const data = snap.data();
      return {
        status: 'DUPLICATE',
        matchType: k.keyType,
        matchedRecordId: String(data.recordId || ''),
        similarityScore: 1,
      };
    }
  }

  // 3. Fuzzy Title Similarity check (detects cross-media paraphrased clones)
  for (const cand of sessionCache.recentTitles) {
    if (payload.publishedAt && cand.publishedAt && payload.publishedAt.slice(0, 7) !== cand.publishedAt.slice(0, 7)) {
      continue;
    }
    const sim = computeTitleSimilarity(payload.title, cand.title);
    if (sim >= similarityThreshold) {
      return {
        status: 'DUPLICATE',
        matchType: 'TITLE_SIMILARITY',
        matchedRecordId: cand.id,
        similarityScore: sim,
      };
    }
  }

  // 4. Deterministic recordId check so existing records are NEVER overwritten
  const recordId = `rec_${payload.contentHash.slice(0, 24)}`;
  const recRef = doc(db, 'users', uid, 'collected_data', recordId);
  const existingRec = await getDoc(recRef);
  if (existingRec.exists()) {
    return {
      status: 'DUPLICATE',
      matchType: 'CONTENT_HASH',
      matchedRecordId: recordId,
      similarityScore: 1,
    };
  }

  // 5. Atomic Firestore batch commit for new record + dedup keys
  const batch = writeBatch(db);
  batch.set(recRef, {
    ownerId: uid,
    jobId,
    ...payload,
    collectedAt: serverTimestamp(),
  });
  for (const k of keyEntries) {
    batch.set(doc(db, 'users', uid, 'dedup_keys', k.id), {
      ownerId: uid,
      keyType: k.keyType,
      keyValue: k.keyValue,
      recordId,
      title: payload.title.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  }
  await batch.commit();

  for (const k of keyEntries) sessionCache.seenKeys.add(k.id);
  sessionCache.recentTitles.unshift({ id: recordId, title: payload.title, publishedAt: payload.publishedAt });
  if (sessionCache.recentTitles.length > 250) sessionCache.recentTitles.pop();

  return { status: 'SAVED', recordId };
}

export interface BulkSourceSummary {
  saved: number;
  articleSaved: number;
  journalSaved: number;
  newsSaved: number;
  duplicate: number;
}

export async function bulkCheckAndPersistWave(
  uid: string,
  jobId: string,
  items: Array<{ sourceId: string; payload: ValidatedRecordPayload }>,
  sessionCache: {
    seenKeys: Set<string>;
    recentTitles: Array<{ id: string; title: string; publishedAt: string }>;
  },
  similarityThreshold: number,
  remainingBudget: number,
): Promise<{
  dbSaveMs: number;
  perSource: Map<string, BulkSourceSummary>;
}> {
  const t0 = performance.now();
  const perSource = new Map<string, BulkSourceSummary>();
  const ensureSummary = (sourceId: string): BulkSourceSummary => {
    let s = perSource.get(sourceId);
    if (!s) {
      s = { saved: 0, articleSaved: 0, journalSaved: 0, newsSaved: 0, duplicate: 0 };
      perSource.set(sourceId, s);
    }
    return s;
  };

  if (items.length === 0 || remainingBudget <= 0) {
    return { dbSaveMs: 0, perSource };
  }

  type DedupKeyEntry = { id: string; keyType: MatchLayerType; keyValue: string };
  interface PreparedCandidate {
    sourceId: string;
    payload: ValidatedRecordPayload;
    recordId: string;
    keyEntries: DedupKeyEntry[];
  }

  const keyEntriesList = await Promise.all(items.map((it) => buildDedupKeyEntries(it.payload)));
  const waveSeenKeys = new Set<string>();
  const waveTitles: Array<{ id: string; title: string; publishedAt: string }> = [];
  const candidates: PreparedCandidate[] = [];
  const dupLogQueue: Array<Omit<DuplicateLog, 'ownerId' | 'createdAt' | 'id'>> = [];

  for (let i = 0; i < items.length; i += 1) {
    const { sourceId, payload } = items[i];
    const keyEntries = keyEntriesList[i];
    const recordId = `rec_${payload.contentHash.slice(0, 24)}`;
    ensureSummary(sourceId);

    // 1. Session & intra-wave key check
    let keyHit: DedupKeyEntry | undefined;
    for (const k of keyEntries) {
      if (sessionCache.seenKeys.has(k.id) || waveSeenKeys.has(k.id)) {
        keyHit = k;
        break;
      }
    }
    if (keyHit) {
      ensureSummary(sourceId).duplicate += 1;
      dupLogQueue.push({
        jobId,
        title: payload.title,
        sourceName: payload.sourceName,
        category: payload.category,
        matchType: keyHit.keyType,
        matchedRecordId: '',
        similarityScore: 1,
        originalUrl: payload.originalUrl,
      });
      continue;
    }

    // 2. Fuzzy title similarity check across recent DB titles + intra-wave titles
    let simMatch: { id: string; score: number } | null = null;
    for (const cand of [...waveTitles, ...sessionCache.recentTitles]) {
      if (payload.publishedAt && cand.publishedAt && payload.publishedAt.slice(0, 7) !== cand.publishedAt.slice(0, 7)) {
        continue;
      }
      const sim = computeTitleSimilarity(payload.title, cand.title);
      if (sim >= similarityThreshold) {
        simMatch = { id: cand.id, score: sim };
        break;
      }
    }
    if (simMatch) {
      ensureSummary(sourceId).duplicate += 1;
      dupLogQueue.push({
        jobId,
        title: payload.title,
        sourceName: payload.sourceName,
        category: payload.category,
        matchType: 'TITLE_SIMILARITY',
        matchedRecordId: simMatch.id,
        similarityScore: simMatch.score,
        originalUrl: payload.originalUrl,
      });
      continue;
    }

    for (const k of keyEntries) waveSeenKeys.add(k.id);
    waveTitles.push({ id: recordId, title: payload.title, publishedAt: payload.publishedAt });
    candidates.push({ sourceId, payload, recordId, keyEntries });
  }

  // 3. Parallel chunked Firestore lookup on unique candidate dedup_keys & recordIds
  const uniqueKeyIds = Array.from(new Set(candidates.flatMap((c) => c.keyEntries.map((k) => k.id))));
  const uniqueRecIds = Array.from(new Set(candidates.map((c) => c.recordId)));

  const existingKeysMap = new Map<string, string>();
  const existingRecSet = new Set<string>();

  const READ_CHUNK = 40;
  for (let i = 0; i < uniqueKeyIds.length; i += READ_CHUNK) {
    const chunk = uniqueKeyIds.slice(i, i + READ_CHUNK);
    const snaps = await Promise.all(
      chunk.map((keyId) => getDoc(doc(db, 'users', uid, 'dedup_keys', keyId))),
    );
    snaps.forEach((snap, idx) => {
      if (snap.exists()) {
        const keyId = chunk[idx];
        sessionCache.seenKeys.add(keyId);
        existingKeysMap.set(keyId, String(snap.data().recordId || ''));
      }
    });
  }

  for (let i = 0; i < uniqueRecIds.length; i += READ_CHUNK) {
    const chunk = uniqueRecIds.slice(i, i + READ_CHUNK);
    const snaps = await Promise.all(
      chunk.map((recId) => getDoc(doc(db, 'users', uid, 'collected_data', recId))),
    );
    snaps.forEach((snap, idx) => {
      if (snap.exists()) {
        existingRecSet.add(chunk[idx]);
      }
    });
  }

  // 4. Filter down to truly new records up to remainingBudget
  const toPersist: PreparedCandidate[] = [];
  for (const cand of candidates) {
    let matchedKey: { keyType: MatchLayerType; recordId: string } | null = null;
    for (const k of cand.keyEntries) {
      if (existingKeysMap.has(k.id)) {
        matchedKey = { keyType: k.keyType, recordId: existingKeysMap.get(k.id) || '' };
        break;
      }
    }
    if (matchedKey) {
      ensureSummary(cand.sourceId).duplicate += 1;
      dupLogQueue.push({
        jobId,
        title: cand.payload.title,
        sourceName: cand.payload.sourceName,
        category: cand.payload.category,
        matchType: matchedKey.keyType,
        matchedRecordId: matchedKey.recordId,
        similarityScore: 1,
        originalUrl: cand.payload.originalUrl,
      });
      continue;
    }

    if (existingRecSet.has(cand.recordId)) {
      ensureSummary(cand.sourceId).duplicate += 1;
      dupLogQueue.push({
        jobId,
        title: cand.payload.title,
        sourceName: cand.payload.sourceName,
        category: cand.payload.category,
        matchType: 'CONTENT_HASH',
        matchedRecordId: cand.recordId,
        similarityScore: 1,
        originalUrl: cand.payload.originalUrl,
      });
      continue;
    }

    if (toPersist.length >= remainingBudget) {
      break;
    }
    toPersist.push(cand);
  }

  // 5. Bulk atomic writeBatch commits (max 15 ops per batch to respect Firestore 20 exists()/get() rule-eval limit)
  const MAX_OPS_PER_BATCH = 15;
  let currentBatch = writeBatch(db);
  let opCount = 0;
  const pendingBatches: Array<ReturnType<typeof writeBatch>> = [];

  const flushBatch = () => {
    if (opCount > 0) {
      pendingBatches.push(currentBatch);
      currentBatch = writeBatch(db);
      opCount = 0;
    }
  };

  for (const item of toPersist) {
    const neededOps = 1 + item.keyEntries.length;
    if (opCount + neededOps > MAX_OPS_PER_BATCH) {
      flushBatch();
    }
    currentBatch.set(doc(db, 'users', uid, 'collected_data', item.recordId), {
      ownerId: uid,
      jobId,
      ...item.payload,
      collectedAt: serverTimestamp(),
    });
    for (const k of item.keyEntries) {
      currentBatch.set(doc(db, 'users', uid, 'dedup_keys', k.id), {
        ownerId: uid,
        keyType: k.keyType,
        keyValue: k.keyValue,
        recordId: item.recordId,
        title: item.payload.title.slice(0, 500),
        createdAt: serverTimestamp(),
      });
    }
    opCount += neededOps;
  }

  // Also append duplicate logs into writeBatch chunks
  const dupCol = collection(db, 'users', uid, 'duplicate_logs');
  for (const entry of dupLogQueue) {
    if (opCount + 1 > MAX_OPS_PER_BATCH) {
      flushBatch();
    }
    currentBatch.set(doc(dupCol), {
      ownerId: uid,
      ...entry,
      title: entry.title.slice(0, 500),
      originalUrl: entry.originalUrl.slice(0, 2000),
      createdAt: serverTimestamp(),
    });
    opCount += 1;
  }
  flushBatch();

  const COMMIT_CONCURRENCY = 8;
  for (let i = 0; i < pendingBatches.length; i += COMMIT_CONCURRENCY) {
    await Promise.all(pendingBatches.slice(i, i + COMMIT_CONCURRENCY).map((b) => b.commit()));
  }

  // 6. Update session cache and per-source saved counters only after commit succeeds
  for (const item of toPersist) {
    for (const k of item.keyEntries) sessionCache.seenKeys.add(k.id);
    sessionCache.recentTitles.unshift({
      id: item.recordId,
      title: item.payload.title,
      publishedAt: item.payload.publishedAt,
    });
    if (sessionCache.recentTitles.length > 250) sessionCache.recentTitles.pop();

    const s = ensureSummary(item.sourceId);
    s.saved += 1;
    if (item.payload.category === 'ARTICLE') s.articleSaved += 1;
    else if (item.payload.category === 'JOURNAL') s.journalSaved += 1;
    else if (item.payload.category === 'NEWS') s.newsSaved += 1;
  }

  return {
    dbSaveMs: Math.round(performance.now() - t0),
    perSource,
  };
}

export async function logDuplicate(uid: string, entry: Omit<DuplicateLog, 'ownerId' | 'createdAt' | 'id'>): Promise<void> {
  const path = `users/${uid}/duplicate_logs`;
  try {
    await addDoc(collection(db, 'users', uid, 'duplicate_logs'), {
      ownerId: uid,
      ...entry,
      title: entry.title.slice(0, 500),
      originalUrl: entry.originalUrl.slice(0, 2000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function logScrapingError(uid: string, entry: Omit<ScrapingError, 'ownerId' | 'createdAt' | 'id'>): Promise<void> {
  const path = `users/${uid}/scraping_errors`;
  try {
    await addDoc(collection(db, 'users', uid, 'scraping_errors'), {
      ownerId: uid,
      ...entry,
      url: entry.url.slice(0, 2000),
      errorMessage: entry.errorMessage.slice(0, 2000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createCollectionJob(
  uid: string,
  params: { targetCount: number; batchSize: number; keywords: string[]; categories: DataCategory[] },
): Promise<{ job: CollectionJob; checkpoint: CollectionCheckpoint }> {
  const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const cpId = `cp_${jobId}`;
  const path = `users/${uid}/collection_jobs/${jobId}`;
  try {
    const batch = writeBatch(db);
    const jobPayload = {
      ownerId: uid,
      targetCount: params.targetCount,
      batchSize: params.batchSize,
      keywords: params.keywords.slice(0, 25),
      categories: params.categories.slice(0, 3),
      status: 'RUNNING' as const,
      foundCount: 0,
      savedCount: 0,
      articleCount: 0,
      journalCount: 0,
      newsCount: 0,
      duplicateCount: 0,
      filteredCount: 0,
      invalidCount: 0,
      errorCount: 0,
      activeSourceName: '',
      lastMessage: 'Memulai pengambilan manual...',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const cpPayload = {
      ownerId: uid,
      jobId,
      lastBatchNumber: 0,
      savedTotal: 0,
      articleTotal: 0,
      journalTotal: 0,
      newsTotal: 0,
      duplicateTotal: 0,
      invalidTotal: 0,
      errorTotal: 0,
      lastSourceIndex: 0,
      checkedKeywords: params.keywords.slice(0, 100),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    batch.set(doc(db, 'users', uid, 'collection_jobs', jobId), jobPayload);
    batch.set(doc(db, 'users', uid, 'collection_checkpoints', cpId), cpPayload);
    await batch.commit();

    return {
      job: { id: jobId, ...jobPayload },
      checkpoint: { id: cpId, ...cpPayload },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveBatchAndUpdateCheckpoint(
  uid: string,
  job: CollectionJob,
  checkpoint: CollectionCheckpoint,
  batchStats: {
    batchNumber: number;
    sourceId: string;
    sourceName: string;
    foundCount: number;
    savedCount: number;
    articleSaved: number;
    journalSaved: number;
    newsSaved: number;
    duplicateCount: number;
    filteredCount?: number;
    invalidCount: number;
    errorCount: number;
    status: 'COMPLETED' | 'FAILED' | 'PARTIAL';
    nextSourceIndex: number;
    lastMessage: string;
  },
): Promise<{ job: CollectionJob; checkpoint: CollectionCheckpoint }> {
  const batchId = `${job.id}_b${batchStats.batchNumber}`;
  const path = `users/${uid}/collection_checkpoints/${checkpoint.id}`;
  try {
    const safeSourceName = batchStats.sourceName.slice(0, 200);
    const safeLastMessage = batchStats.lastMessage.slice(0, 1000);
    const filteredDelta = batchStats.filteredCount || 0;
    const nextJob: CollectionJob = {
      ...job,
      foundCount: job.foundCount + batchStats.foundCount,
      savedCount: job.savedCount + batchStats.savedCount,
      articleCount: job.articleCount + batchStats.articleSaved,
      journalCount: job.journalCount + batchStats.journalSaved,
      newsCount: job.newsCount + batchStats.newsSaved,
      duplicateCount: job.duplicateCount + batchStats.duplicateCount,
      filteredCount: (job.filteredCount || 0) + filteredDelta,
      invalidCount: job.invalidCount + batchStats.invalidCount,
      errorCount: job.errorCount + batchStats.errorCount,
      activeSourceName: safeSourceName,
      lastMessage: safeLastMessage,
    };

    const nextCp: CollectionCheckpoint = {
      ...checkpoint,
      lastBatchNumber: batchStats.batchNumber,
      savedTotal: checkpoint.savedTotal + batchStats.savedCount,
      articleTotal: checkpoint.articleTotal + batchStats.articleSaved,
      journalTotal: checkpoint.journalTotal + batchStats.journalSaved,
      newsTotal: checkpoint.newsTotal + batchStats.newsSaved,
      duplicateTotal: checkpoint.duplicateTotal + batchStats.duplicateCount,
      invalidTotal: checkpoint.invalidTotal + batchStats.invalidCount,
      errorTotal: checkpoint.errorTotal + batchStats.errorCount,
      lastSourceIndex: batchStats.nextSourceIndex,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid, 'collection_batches', batchId), {
      ownerId: uid,
      jobId: job.id,
      batchNumber: batchStats.batchNumber,
      sourceId: batchStats.sourceId.slice(0, 128),
      sourceName: safeSourceName,
      foundCount: batchStats.foundCount,
      savedCount: batchStats.savedCount,
      duplicateCount: batchStats.duplicateCount,
      filteredCount: filteredDelta,
      invalidCount: batchStats.invalidCount,
      errorCount: batchStats.errorCount,
      status: batchStats.status,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', uid, 'collection_jobs', job.id), {
      foundCount: nextJob.foundCount,
      savedCount: nextJob.savedCount,
      articleCount: nextJob.articleCount,
      journalCount: nextJob.journalCount,
      newsCount: nextJob.newsCount,
      duplicateCount: nextJob.duplicateCount,
      filteredCount: nextJob.filteredCount || 0,
      invalidCount: nextJob.invalidCount,
      errorCount: nextJob.errorCount,
      activeSourceName: safeSourceName,
      lastMessage: safeLastMessage,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', uid, 'collection_checkpoints', checkpoint.id), {
      lastBatchNumber: nextCp.lastBatchNumber,
      savedTotal: nextCp.savedTotal,
      articleTotal: nextCp.articleTotal,
      journalTotal: nextCp.journalTotal,
      newsTotal: nextCp.newsTotal,
      duplicateTotal: nextCp.duplicateTotal,
      invalidTotal: nextCp.invalidTotal,
      errorTotal: nextCp.errorTotal,
      lastSourceIndex: nextCp.lastSourceIndex,
      checkedKeywords: nextCp.checkedKeywords.slice(0, 100),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    return { job: nextJob, checkpoint: nextCp };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateJobStatus(
  uid: string,
  jobId: string,
  status: CollectionJob['status'],
  lastMessage: string,
): Promise<void> {
  const path = `users/${uid}/collection_jobs/${jobId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'collection_jobs', jobId), {
      status,
      lastMessage: lastMessage.slice(0, 1000),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listJobs(uid: string): Promise<CollectionJob[]> {
  const path = `users/${uid}/collection_jobs`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users', uid, 'collection_jobs'),
        where('ownerId', '==', uid),
        orderBy('createdAt', 'desc'),
        limit(30),
      ),
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CollectionJob, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function getCheckpointForJob(uid: string, jobId: string): Promise<CollectionCheckpoint | null> {
  const cpId = `cp_${jobId}`;
  const path = `users/${uid}/collection_checkpoints/${cpId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'collection_checkpoints', cpId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<CollectionCheckpoint, 'id'>) };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function recordSearchHistory(
  uid: string,
  baseKeyword: string,
  expandedKeywords: string[],
  foundDelta: number,
  savedDelta: number,
): Promise<void> {
  const clean = baseKeyword.trim().toLowerCase();
  if (!clean) return;
  const hash = await sha256Hex(clean);
  const id = `kw_${hash.slice(0, 24)}`;
  const path = `users/${uid}/search_history/${id}`;
  try {
    const ref = doc(db, 'users', uid, 'search_history', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        baseKeyword: clean.slice(0, 200),
        expandedKeywords: expandedKeywords.slice(0, 40),
        totalFound: foundDelta,
        totalSaved: savedDelta,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const prev = snap.data();
      await updateDoc(ref, {
        expandedKeywords: expandedKeywords.slice(0, 40),
        totalFound: Number(prev.totalFound || 0) + foundDelta,
        totalSaved: Number(prev.totalSaved || 0) + savedDelta,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function listSearchHistory(uid: string): Promise<SearchHistoryEntry[]> {
  const path = `users/${uid}/search_history`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'search_history'), where('ownerId', '==', uid), orderBy('updatedAt', 'desc'), limit(50)),
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SearchHistoryEntry, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listDuplicateLogs(uid: string): Promise<DuplicateLog[]> {
  const path = `users/${uid}/duplicate_logs`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'duplicate_logs'), where('ownerId', '==', uid), orderBy('createdAt', 'desc'), limit(80)),
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DuplicateLog, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listScrapingErrors(uid: string): Promise<ScrapingError[]> {
  const path = `users/${uid}/scraping_errors`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'scraping_errors'), where('ownerId', '==', uid), orderBy('createdAt', 'desc'), limit(100)),
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ScrapingError, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function deleteErrorLog(uid: string, errorId: string): Promise<void> {
  const path = `users/${uid}/scraping_errors/${errorId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'scraping_errors', errorId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export interface PaginatedRecordsResult {
  rows: CollectedRecord[];
  lastDoc: QueryDocumentSnapshot | null;
  hasMore: boolean;
}

export async function fetchCollectedDataPage(
  uid: string,
  filters: {
    category: string;
    sourceName: string;
    language: string;
  },
  pageSize: number,
  cursorDoc: QueryDocumentSnapshot | null = null,
): Promise<PaginatedRecordsResult> {
  const path = `users/${uid}/collected_data`;
  try {
    const constraints: QueryConstraint[] = [where('ownerId', '==', uid)];
    if (filters.category && filters.category !== 'ALL') {
      constraints.push(where('category', '==', filters.category));
    }
    if (filters.sourceName && filters.sourceName !== 'ALL') {
      constraints.push(where('sourceName', '==', filters.sourceName));
    }
    if (filters.language && filters.language !== 'ALL') {
      constraints.push(where('language', '==', filters.language));
    }
    constraints.push(orderBy('collectedAt', 'desc'));
    if (cursorDoc) {
      constraints.push(startAfter(cursorDoc));
    }
    constraints.push(limit(pageSize + 1));

    const snap = await getDocs(query(collection(db, 'users', uid, 'collected_data'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const rows = docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CollectedRecord, 'id'>) }));
    const lastDoc = docs.length > 0 ? docs[docs.length - 1] : null;
    return { rows, lastDoc, hasMore };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function* streamCollectedDataInChunks(
  uid: string,
  filters: { category: string; sourceName: string; dateFrom: string; dateTo: string },
  chunkSize = 200,
): AsyncGenerator<CollectedRecord[], void, unknown> {
  let cursor: QueryDocumentSnapshot | null = null;
  while (true) {
    const page = await fetchCollectedDataPage(
      uid,
      { category: filters.category, sourceName: filters.sourceName, language: 'ALL' },
      chunkSize,
      cursor,
    );
    if (page.rows.length === 0) break;
    const filtered = page.rows.filter((r) => {
      if (filters.dateFrom && r.publishedAt && r.publishedAt < filters.dateFrom) return false;
      if (filters.dateTo && r.publishedAt && r.publishedAt > filters.dateTo) return false;
      return true;
    });
    if (filtered.length > 0) {
      yield filtered;
    }
    if (!page.hasMore || !page.lastDoc) break;
    cursor = page.lastDoc;
  }
}
