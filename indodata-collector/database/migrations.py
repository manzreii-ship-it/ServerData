from database.connection import db_transaction
from database.schema import SCHEMA_SQL


DEFAULT_SOURCES = [
    ("Crossref Scientific Works", "JOURNAL", "API", "https://api.crossref.org/works"),
    ("OpenAlex Research Works", "JOURNAL", "API", "https://api.openalex.org/works"),
    ("DOAJ Open Access Journals", "JOURNAL", "API", "https://doaj.org/api/search/articles"),
    ("Semantic Scholar Papers", "JOURNAL", "API", "https://api.semanticscholar.org/graph/v1/paper/search"),
    ("arXiv Computer Science RSS", "JOURNAL", "RSS", "https://rss.arxiv.org/rss/cs"),
    ("Antara News Terkini", "NEWS", "RSS", "https://www.antaranews.com/rss/terkini.xml"),
    ("Antara News Dunia", "NEWS", "RSS", "https://www.antaranews.com/rss/dunia.xml"),
    ("Tempo Nasional RSS", "NEWS", "RSS", "https://rss.tempo.co/nasional"),
    ("Republika Online RSS", "NEWS", "RSS", "https://www.republika.co.id/rss"),
    ("BBC World News RSS", "NEWS", "RSS", "https://feeds.bbci.co.uk/news/world/rss.xml"),
    ("Al Jazeera English RSS", "NEWS", "RSS", "https://www.aljazeera.com/xml/rss/all.xml"),
    ("The Guardian World RSS", "NEWS", "RSS", "https://www.theguardian.com/world/rss"),
    ("GDELT Global News API", "NEWS", "API", "https://api.gdeltproject.org/api/v2/doc/doc"),
    ("Dev.to Public Articles API", "ARTICLE", "API", "https://dev.to/api/articles"),
    ("Wikipedia OpenSearch API", "ARTICLE", "API", "https://en.wikipedia.org/w/api.php"),
    ("Hacker News Algolia API", "ARTICLE", "API", "https://hn.algolia.com/api/v1/search"),
    ("The Conversation Global RSS", "ARTICLE", "RSS", "https://theconversation.com/global/articles.atom"),
]


def run_migrations() -> None:
    with db_transaction() as conn:
        with conn.cursor() as cur:
            cur.execute(SCHEMA_SQL)
            for name, category, source_type, url in DEFAULT_SOURCES:
                cur.execute(
                    """
                    INSERT INTO sources (name, category, source_type, url, is_active)
                    VALUES (%s, %s, %s, %s, TRUE)
                    ON CONFLICT (name) DO NOTHING;
                    """,
                    (name, category, source_type, url),
                )
