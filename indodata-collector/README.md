# INDODATA COLLECTOR

Universal Article, Journal & News Data Collector berbasis **Python Streamlit** dan **Neon PostgreSQL**.

## Fitur Utama
- **Pengambilan 100% Manual**: Tanpa cron job, scheduler, atau auto-run. Dikendalikan penuh lewat tombol `[ MULAI PENGAMBILAN ]`, `[ JEDA PENGAMBILAN ]`, `[ LANJUTKAN PENGAMBILAN ]`, dan `[ HENTIKAN PENGAMBILAN ]`.
- **Target Dinamis**: Pilihan target 1.000 hingga 1.000.000 atau Custom. Hanya data **baru** dan **valid** yang dihitung ke pencapaian target.
- **Deduplikasi Berlapis (8 Lapisan)**: DOI, URL asli, Canonical URL, GUID RSS, Normalized URL, kombinasi Judul + Tanggal, Title Similarity (deteksi klon lintas media), dan SHA-256 Content Hash, diperkuat `UNIQUE CONSTRAINT` + `INSERT ... ON CONFLICT DO NOTHING`.
- **Rotasi Sumber & Source Manager**: Berpindah otomatis antar sumber Artikel, Jurnal Ilmiah (Crossref, OpenAlex, DOAJ, Semantic Scholar), dan Berita (RSS Indonesia & Internasional, Sitemap) sambil mematuhi `robots.txt` dan rate limit.
- **Batch & Checkpoint Permanen**: Setiap batch menyimpan checkpoint ke Neon PostgreSQL sehingga aman saat Streamlit restart atau koneksi terputus.
- **Database Viewer & Ekspor Bertahap**: Pagination berbasis SQL `LIMIT`/`OFFSET` & keyset, serta ekspor CSV dan Excel (`.xlsx`) bertahap hemat RAM.

## Menjalankan di Streamlit Community Cloud / Lokal
1. Set environment variable atau `.streamlit/secrets.toml`:
   ```toml
   DATABASE_URL = "postgresql://user:password@ep-xxx.neon.tech/neondb?sslmode=require"
   ```
2. Install dependensi:
   ```bash
   pip install -r requirements.txt
   ```
3. Jalankan aplikasi:
   ```bash
   streamlit run app.py
   ```
4. Jalankan pengujian wajib (TEST 1–TEST 10):
   ```bash
   python -m unittest tests/test_suite.py -v
   ```
