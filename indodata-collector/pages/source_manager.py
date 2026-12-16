import streamlit as st
import pandas as pd


def render(repo) -> None:
    st.title("Source Manager")

    with st.form("add_source_form"):
        st.subheader("Tambah / Perbarui Sumber")
        c1, c2 = st.columns(2)
        name = c1.text_input("Nama Sumber")
        category = c2.selectbox("Kategori", ["ARTICLE", "JOURNAL", "NEWS"])
        c3, c4 = st.columns(2)
        source_type = c3.selectbox("Jenis Sumber", ["API", "RSS", "SITEMAP", "ARCHIVE"])
        url = c4.text_input("URL Sumber")
        submitted = st.form_submit_button("Simpan Sumber")
        if submitted and name.strip() and url.strip():
            repo.upsert_source(name.strip(), category, source_type, url.strip(), True)
            st.success(f"Sumber '{name}' berhasil disimpan.")
            st.rerun()

    sources = repo.list_sources(active_only=False)
    if sources:
        df = pd.DataFrame(sources)
        cols = ["id", "name", "category", "source_type", "is_active", "found_count", "saved_count", "duplicate_count", "error_count", "last_cursor", "last_checked_at"]
        st.dataframe(df[[c for c in cols if c in df.columns]], use_container_width=True, hide_index=True)

        st.subheader("Aktifkan / Nonaktifkan Sumber")
        sel = st.selectbox("Pilih Sumber", sources, format_func=lambda s: f"{s['name']} ({'Aktif' if s['is_active'] else 'Nonaktif'})")
        if st.button("Toggle Status Aktif"):
            repo.toggle_source(int(sel["id"]), not bool(sel["is_active"]))
            st.rerun()
