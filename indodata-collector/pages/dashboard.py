import streamlit as st
from core.progress import TargetProgress
from utils.helpers import format_int


def render(repo) -> None:
    st.title("Dashboard")
    metrics = repo.get_dashboard_metrics()
    latest_job = repo.get_latest_resumable_job() or (repo.list_jobs(limit=1)[0] if repo.list_jobs(limit=1) else None)

    c1, c2, c3, c4 = st.columns(4)
    c1.metric("TOTAL DATA TERSIMPAN", format_int(metrics["total_saved"]))
    c2.metric("TOTAL ARTIKEL", format_int(metrics["total_articles"]))
    c3.metric("TOTAL JURNAL", format_int(metrics["total_journals"]))
    c4.metric("TOTAL BERITA", format_int(metrics["total_news"]))

    c5, c6, c7, _ = st.columns(4)
    c5.metric("TOTAL DATA DUPLIKAT", format_int(metrics["total_duplicates"]))
    c6.metric("TOTAL SUMBER AKTIF", format_int(metrics["active_sources"]))
    c7.metric("TOTAL SUMBER ERROR", format_int(metrics["error_sources"]))

    st.divider()
    st.subheader("Progress Target Pengambilan Terbaru")

    if latest_job:
        prog = TargetProgress(
            target=int(latest_job["target_count"]),
            saved_total=int(latest_job["saved_count"]),
            article_saved=int(latest_job["article_count"]),
            journal_saved=int(latest_job["journal_count"]),
            news_saved=int(latest_job["news_count"]),
            duplicate_total=int(latest_job["duplicate_count"]),
            invalid_total=int(latest_job["invalid_count"]),
            error_total=int(latest_job["error_count"]),
        )
        st.progress(prog.percentage / 100.0)
        st.markdown(
            f"**TARGET:** {format_int(prog.target)} &nbsp;|&nbsp; "
            f"**TERKUMPUL:** {format_int(prog.saved_total)} &nbsp;|&nbsp; "
            f"**PROGRESS:** {prog.percentage:.1f}% &nbsp;|&nbsp; "
            f"**Sisa target:** {format_int(prog.remaining)}"
        )

        s1, s2, s3, s4, s5 = st.columns(5)
        s1.metric("Artikel", format_int(prog.article_saved))
        s2.metric("Jurnal", format_int(prog.journal_saved))
        s3.metric("Berita", format_int(prog.news_saved))
        s4.metric("Data Duplikat", format_int(prog.duplicate_total))
        s5.metric("Data Gagal", format_int(prog.invalid_total + prog.error_total))
    else:
        st.info("Belum ada riwayat pengambilan. Buka halaman Collector untuk memulai pengambilan data secara manual.")
