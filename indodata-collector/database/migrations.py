from database.connection import db_transaction
from database.schema import SCHEMA_SQL


DEFAULT_SOURCES = [
    # JOURNAL (preserved intact)
    ("Crossref Scientific Works", "JOURNAL", "API", "https://api.crossref.org/works"),
    ("OpenAlex Research Works", "JOURNAL", "API", "https://api.openalex.org/works"),
    ("DOAJ Open Access Journals", "JOURNAL", "API", "https://doaj.org/api/search/articles"),
    ("Semantic Scholar Papers", "JOURNAL", "API", "https://api.semanticscholar.org/graph/v1/paper/search"),
    ("arXiv Computer Science RSS", "JOURNAL", "RSS", "https://rss.arxiv.org/rss/cs"),

    # ARTICLE (preserved intact)
    ("Dev.to Public Articles API", "ARTICLE", "API", "https://dev.to/api/articles"),
    ("Wikipedia OpenSearch API", "ARTICLE", "API", "https://en.wikipedia.org/w/api.php"),
    ("Hacker News Algolia API", "ARTICLE", "API", "https://hn.algolia.com/api/v1/search"),
    ("The Conversation Global RSS", "ARTICLE", "RSS", "https://theconversation.com/global/articles.atom"),

    # NEWS — Verified Indonesia Nasional, Regional, Politik, Ekonomi, Bisnis, Teknologi, Pendidikan, Kesehatan, Olahraga, Hukum, Lingkungan, Internasional
    ("Antara News Terkini", "NEWS", "RSS", "https://www.antaranews.com/rss/terkini.xml"),
    ("Antara News Top News", "NEWS", "RSS", "https://www.antaranews.com/rss/top-news.xml"),
    ("Antara Politik", "NEWS", "RSS", "https://www.antaranews.com/rss/politik.xml"),
    ("Antara Hukum", "NEWS", "RSS", "https://www.antaranews.com/rss/hukum.xml"),
    ("Antara Ekonomi", "NEWS", "RSS", "https://www.antaranews.com/rss/ekonomi.xml"),
    ("Antara Metro Regional", "NEWS", "RSS", "https://www.antaranews.com/rss/metro.xml"),
    ("Antara Olahraga", "NEWS", "RSS", "https://www.antaranews.com/rss/olahraga.xml"),
    ("Antara Teknologi", "NEWS", "RSS", "https://www.antaranews.com/rss/tekno.xml"),
    ("Antara Humaniora Pendidikan", "NEWS", "RSS", "https://www.antaranews.com/rss/humaniora.xml"),
    ("Antara Gaya Hidup Kesehatan", "NEWS", "RSS", "https://www.antaranews.com/rss/lifestyle.xml"),
    ("Antara Warta Bumi Lingkungan", "NEWS", "RSS", "https://www.antaranews.com/rss/warta-bumi.xml"),
    ("Antara News Dunia", "NEWS", "RSS", "https://www.antaranews.com/rss/dunia.xml"),
    ("Antara Regional Jatim", "NEWS", "RSS", "https://jatim.antaranews.com/rss/terkini.xml"),
    ("Antara Regional Jabar", "NEWS", "RSS", "https://jabar.antaranews.com/rss/terkini.xml"),
    ("Antara Regional Jateng", "NEWS", "RSS", "https://jateng.antaranews.com/rss/terkini.xml"),
    ("Antara Regional Sumut", "NEWS", "RSS", "https://sumut.antaranews.com/rss/terkini.xml"),
    ("Antara Regional Sulsel", "NEWS", "RSS", "https://makassar.antaranews.com/rss/terkini.xml"),
    ("Antara Regional Bali", "NEWS", "RSS", "https://bali.antaranews.com/rss/terkini.xml"),
    ("Antara Regional Aceh", "NEWS", "RSS", "https://aceh.antaranews.com/rss/terkini.xml"),
    ("Antara Regional Riau", "NEWS", "RSS", "https://riau.antaranews.com/rss/terkini.xml"),
    ("Antara Regional Kalbar", "NEWS", "RSS", "https://kalbar.antaranews.com/rss/terkini.xml"),
    ("Antara Regional Kaltim", "NEWS", "RSS", "https://kaltim.antaranews.com/rss/terkini.xml"),
    ("Antara Regional Papua", "NEWS", "RSS", "https://papua.antaranews.com/rss/terkini.xml"),
    ("Antara Regional Yogya", "NEWS", "RSS", "https://jogja.antaranews.com/rss/terkini.xml"),
    ("CNN Indonesia Nasional", "NEWS", "RSS", "https://www.cnnindonesia.com/nasional/rss"),
    ("CNN Indonesia Ekonomi", "NEWS", "RSS", "https://www.cnnindonesia.com/ekonomi/rss"),
    ("CNN Indonesia Teknologi", "NEWS", "RSS", "https://www.cnnindonesia.com/teknologi/rss"),
    ("CNN Indonesia Olahraga", "NEWS", "RSS", "https://www.cnnindonesia.com/olahraga/rss"),
    ("CNN Indonesia Internasional", "NEWS", "RSS", "https://www.cnnindonesia.com/internasional/rss"),
    ("CNN Gaya Hidup Kesehatan", "NEWS", "RSS", "https://www.cnnindonesia.com/gaya-hidup/rss"),
    ("CNBC Indonesia News", "NEWS", "RSS", "https://www.cnbcindonesia.com/news/rss"),
    ("CNBC Indonesia Market", "NEWS", "RSS", "https://www.cnbcindonesia.com/market/rss"),
    ("CNBC Indonesia Tech", "NEWS", "RSS", "https://www.cnbcindonesia.com/tech/rss"),
    ("CNBC Indonesia Syariah", "NEWS", "RSS", "https://www.cnbcindonesia.com/syariah/rss"),
    ("CNBC Indonesia Entrepreneur", "NEWS", "RSS", "https://www.cnbcindonesia.com/entrepreneur/rss"),
    ("Detik News Nasional", "NEWS", "RSS", "https://news.detik.com/berita/rss"),
    ("Detik Finance Ekonomi", "NEWS", "RSS", "https://finance.detik.com/rss"),
    ("Detik Inet Teknologi", "NEWS", "RSS", "https://inet.detik.com/rss"),
    ("Detik Sport Olahraga", "NEWS", "RSS", "https://sport.detik.com/rss"),
    ("Detik Edu Pendidikan", "NEWS", "RSS", "https://www.detik.com/edu/rss"),
    ("Detik Health Kesehatan", "NEWS", "RSS", "https://health.detik.com/rss"),
    ("Detik Jabar Regional", "NEWS", "RSS", "https://www.detik.com/jabar/rss"),
    ("Detik Jateng Regional", "NEWS", "RSS", "https://www.detik.com/jateng/rss"),
    ("Detik Jatim Regional", "NEWS", "RSS", "https://www.detik.com/jatim/rss"),
    ("Detik Bali Regional", "NEWS", "RSS", "https://www.detik.com/bali/rss"),
    ("Detik Sumut Regional", "NEWS", "RSS", "https://www.detik.com/sumut/rss"),
    ("Detik Sulsel Regional", "NEWS", "RSS", "https://www.detik.com/sulsel/rss"),
    ("Tempo Nasional RSS", "NEWS", "RSS", "https://rss.tempo.co/nasional"),
    ("Tempo Bisnis Ekonomi RSS", "NEWS", "RSS", "https://rss.tempo.co/bisnis"),
    ("Republika Online RSS", "NEWS", "RSS", "https://www.republika.co.id/rss"),
    ("Republika Nasional RSS", "NEWS", "RSS", "https://www.republika.co.id/rss/nasional"),
    ("Republika Ekonomi RSS", "NEWS", "RSS", "https://www.republika.co.id/rss/ekonomi"),
    ("Republika Internasional RSS", "NEWS", "RSS", "https://www.republika.co.id/rss/internasional"),
    ("Republika Dunia RSS", "NEWS", "RSS", "https://www.republika.co.id/rss/dunia"),
    ("Republika Pendidikan RSS", "NEWS", "RSS", "https://www.republika.co.id/rss/pendidikan"),
    ("Republika Sepakbola RSS", "NEWS", "RSS", "https://www.republika.co.id/rss/sepakbola"),
    ("Sindonews Nasional RSS", "NEWS", "RSS", "https://nasional.sindonews.com/rss"),
    ("Sindonews Ekbis RSS", "NEWS", "RSS", "https://ekbis.sindonews.com/rss"),
    ("Sindonews Daerah Regional RSS", "NEWS", "RSS", "https://daerah.sindonews.com/rss"),
    ("Sindonews Tekno RSS", "NEWS", "RSS", "https://tekno.sindonews.com/rss"),
    ("Sindonews Edukasi RSS", "NEWS", "RSS", "https://edukasi.sindonews.com/rss"),
    ("Sindonews Sports RSS", "NEWS", "RSS", "https://sports.sindonews.com/rss"),
    ("Sindonews Lifestyle Kesehatan", "NEWS", "RSS", "https://lifestyle.sindonews.com/rss"),
    ("Sindonews International RSS", "NEWS", "RSS", "https://international.sindonews.com/rss"),
    ("Okezone News RSS", "NEWS", "RSS", "https://sindikasi.okezone.com/index.php/rss/1/RSS2.0"),
    ("Okezone Economy RSS", "NEWS", "RSS", "https://sindikasi.okezone.com/index.php/rss/11/RSS2.0"),
    ("Okezone Techno RSS", "NEWS", "RSS", "https://sindikasi.okezone.com/index.php/rss/16/RSS2.0"),
    ("Okezone Sports RSS", "NEWS", "RSS", "https://sindikasi.okezone.com/index.php/rss/14/RSS2.0"),
    ("Okezone Bola RSS", "NEWS", "RSS", "https://sindikasi.okezone.com/index.php/rss/15/RSS2.0"),
    ("VIVA.co.id Berita RSS", "NEWS", "RSS", "https://www.viva.co.id/get/all"),
    ("VIVA.co.id Bola RSS", "NEWS", "RSS", "https://www.viva.co.id/get/bola"),
    ("JPNN.com Nasional RSS", "NEWS", "RSS", "https://www.jpnn.com/index.php?mib=rss"),
    ("Liputan6 News RSS", "NEWS", "RSS", "https://feed.liputan6.com/rss/news"),
    ("RRI Berita Nasional RSS", "NEWS", "RSS", "https://www.rri.co.id/rss"),
    ("Kumparan News RSS", "NEWS", "RSS", "https://lapi.kumparan.com/v2.0/rss/"),
    ("Katadata Ekonomi RSS", "NEWS", "RSS", "https://katadata.co.id/rss"),
    ("BBC Indonesia RSS", "NEWS", "RSS", "https://feeds.bbci.co.uk/indonesia/rss.xml"),
    ("DW Indonesia RSS", "NEWS", "RSS", "https://rss.dw.com/xml/rss-ind-all"),
    ("Google News Indonesia Utama", "NEWS", "RSS", "https://news.google.com/rss?hl=id&gl=ID&ceid=ID:id"),
    ("Google News Indonesia Pencarian", "NEWS", "API", "https://news.google.com/rss/search"),
    ("Mongabay Indonesia WP API", "NEWS", "API", "https://www.mongabay.co.id/wp-json/wp/v2/posts"),
    ("CIFOR Forests News ID WP API", "NEWS", "API", "https://forestsnews.cifor.org/wp-json/wp/v2/posts"),
    ("BBC World News RSS", "NEWS", "RSS", "https://feeds.bbci.co.uk/news/world/rss.xml"),
    ("Al Jazeera English RSS", "NEWS", "RSS", "https://www.aljazeera.com/xml/rss/all.xml"),
    ("The Guardian World RSS", "NEWS", "RSS", "https://www.theguardian.com/world/rss"),
    ("GDELT Global News API", "NEWS", "API", "https://api.gdeltproject.org/api/v2/doc/doc"),
]


def run_migrations() -> None:
    with db_transaction() as conn:
        with conn.cursor() as cur:
            cur.execute(SCHEMA_SQL)
            cur.execute("ALTER TABLE sources ADD COLUMN IF NOT EXISTS filtered_count BIGINT NOT NULL DEFAULT 0;")
            cur.execute("ALTER TABLE collection_jobs ADD COLUMN IF NOT EXISTS filtered_count BIGINT NOT NULL DEFAULT 0;")
            cur.execute("ALTER TABLE collection_batches ADD COLUMN IF NOT EXISTS filtered_count INTEGER NOT NULL DEFAULT 0;")
            for name, category, source_type, url in DEFAULT_SOURCES:
                cur.execute(
                    """
                    INSERT INTO sources (name, category, source_type, url, is_active)
                    VALUES (%s, %s, %s, %s, TRUE)
                    ON CONFLICT (name) DO NOTHING;
                    """,
                    (name, category, source_type, url),
                )
