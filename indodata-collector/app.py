import streamlit as st
from config.settings import DEFAULT_SETTINGS
from database.connection import check_connection
from database.migrations import run_migrations
from database.repository import DataRepository
from pages import (
    collector,
    dashboard,
    database_viewer,
    error_logs,
    history,
    settings as settings_page,
    source_manager,
)

st.set_page_config(
    page_title="INDODATA COLLECTOR",
    page_icon="📊",
    layout="wide",
    initial_sidebar_state="expanded",
)


def init_session_defaults() -> None:
    if "collector_control" not in st.session_state:
        st.session_state["collector_control"] = "IDLE"
    if "active_job_id" not in st.session_state:
        st.session_state["active_job_id"] = None
    if "app_settings" not in st.session_state:
        st.session_state["app_settings"] = dict(DEFAULT_SETTINGS)


def main() -> None:
    init_session_defaults()

    st.sidebar.title("INDODATA COLLECTOR")
    st.sidebar.caption("Universal Article, Journal & News Data Collector")

    ok, msg = check_connection()
    if ok:
        if not st.session_state.get("migrations_applied"):
            run_migrations()
            st.session_state["migrations_applied"] = True
        repo = DataRepository()
    else:
        repo = None
        st.sidebar.error(msg)

    page = st.sidebar.radio(
        "Navigasi",
        [
            "Dashboard",
            "Collector",
            "Database",
            "Source Manager",
            "Riwayat Pengambilan",
            "Error Logs",
            "Pengaturan",
        ],
    )

    if repo is None and page != "Pengaturan":
        st.warning(
            "Koneksi Neon PostgreSQL belum tersedia. Atur environment variable DATABASE_URL "
            "atau Secrets pada Streamlit Community Cloud terlebih dahulu."
        )
        settings_page.render(None)
        return

    if page == "Dashboard":
        dashboard.render(repo)
    elif page == "Collector":
        collector.render(repo)
    elif page == "Database":
        database_viewer.render(repo)
    elif page == "Source Manager":
        source_manager.render(repo)
    elif page == "Riwayat Pengambilan":
        history.render(repo)
    elif page == "Error Logs":
        error_logs.render(repo)
    elif page == "Pengaturan":
        settings_page.render(repo)


if __name__ == "__main__":
    main()
