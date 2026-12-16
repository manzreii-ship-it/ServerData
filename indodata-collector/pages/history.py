import streamlit as st
import pandas as pd


def render(repo) -> None:
    st.title("Riwayat Pengambilan")
    jobs = repo.list_jobs(limit=100)
    if jobs:
        st.dataframe(pd.DataFrame(jobs), use_container_width=True, hide_index=True)
    else:
        st.info("Belum ada riwayat pekerjaan pengambilan.")

    st.subheader("Log Duplikat Terdeteksi")
    dups = repo.list_duplicate_logs(limit=100)
    if dups:
        st.dataframe(pd.DataFrame(dups), use_container_width=True, hide_index=True)
    else:
        st.caption("Belum ada data duplikat tercatat.")
