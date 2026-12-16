import streamlit as st
import pandas as pd
from utils.exporter import export_batches_to_csv_bytes, export_batches_to_xlsx_bytes
from utils.helpers import format_int


def render(repo) -> None:
    st.title("Database Viewer & Ekspor")

    sources = [s["name"] for s in repo.list_sources(active_only=False)]
    f1, f2, f3, f4 = st.columns(4)
    search_title = f1.text_input("Cari Judul")
    search_keyword = f2.text_input("Cari Keyword")
    category = f3.selectbox("Kategori", ["ALL", "ARTICLE", "JOURNAL", "NEWS"])
    source_name = f4.selectbox("Sumber", ["ALL", *sources])

    d1, d2, d3, d4 = st.columns(4)
    language = d1.selectbox("Bahasa", ["ALL", "id", "en"])
    date_from = d2.text_input("Tanggal Mulai (YYYY-MM-DD)")
    date_to = d3.text_input("Tanggal Akhir (YYYY-MM-DD)")
    page_size = d4.selectbox("Data per Halaman", [25, 50, 100], index=0)

    if "db_page" not in st.session_state:
        st.session_state["db_page"] = 1

    offset = (st.session_state["db_page"] - 1) * page_size
    rows, total = repo.query_collected_data(
        search_title=search_title,
        search_keyword=search_keyword,
        category=category,
        source_name=source_name,
        language=language,
        date_from=date_from.strip(),
        date_to=date_to.strip(),
        limit=page_size,
        offset=offset,
    )

    total_pages = max(1, (total + page_size - 1) // page_size)
    st.caption(f"Menampilkan halaman {st.session_state['db_page']} dari {total_pages} (Total {format_int(total)} baris)")

    if rows:
        df = pd.DataFrame(rows)
        st.dataframe(df, use_container_width=True, hide_index=True)
    else:
        st.info("Tidak ada data yang sesuai filter.")

    p1, _, p3 = st.columns([1, 4, 1])
    if p1.button("Previous", disabled=st.session_state["db_page"] <= 1, use_container_width=True):
        st.session_state["db_page"] -= 1
        st.rerun()
    if p3.button("Next", disabled=st.session_state["db_page"] >= total_pages, use_container_width=True):
        st.session_state["db_page"] += 1
        st.rerun()

    st.divider()
    st.subheader("Ekspor Data Bertahap")
    ex1, ex2 = st.columns(2)
    if ex1.button("Siapkan Download CSV"):
        csv_bytes = export_batches_to_csv_bytes(
            repo.stream_collected_data_batches(category=category, source_name=source_name, date_from=date_from, date_to=date_to)
        )
        st.download_button("Download CSV", data=csv_bytes, file_name="indodata_export.csv", mime="text/csv")

    if ex2.button("Siapkan Download Excel (.xlsx)"):
        xlsx_bytes = export_batches_to_xlsx_bytes(
            repo.stream_collected_data_batches(category=category, source_name=source_name, date_from=date_from, date_to=date_to)
        )
        st.download_button(
            "Download Excel (.xlsx)",
            data=xlsx_bytes,
            file_name="indodata_export.xlsx",
            mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
