import streamlit as st
from config.settings import ADAPTIVE_BATCH_PRESETS, get_database_url
from database.connection import check_connection


def render(repo) -> None:
    st.title("Pengaturan")
    cfg = st.session_state["app_settings"]

    st.subheader("Status Koneksi Neon PostgreSQL")
    has_url = bool(get_database_url())
    if has_url:
        ok, msg = check_connection()
        if ok:
            st.success(msg)
        else:
            st.error(msg)
    else:
        st.warning("Environment variable DATABASE_URL belum diatur. Atur pada Streamlit Secrets atau environment server.")

    st.subheader("Parameter Fast Collection Engine")
    current_bs = int(cfg["batch_size"])
    default_bs_idx = ADAPTIVE_BATCH_PRESETS.index(current_bs) if current_bs in ADAPTIVE_BATCH_PRESETS else 1
    batch_size = st.selectbox("Adaptive Batch Default", ADAPTIVE_BATCH_PRESETS, index=default_bs_idx)
    max_workers = st.slider("Maksimal Sumber Paralel (ThreadPool)", min_value=1, max_value=5, value=int(cfg.get("max_workers", 4)), step=1)
    rate_limit = st.number_input("Jeda Rate Limit per Host (detik)", min_value=0.2, max_value=30.0, value=float(cfg["rate_limit_seconds"]), step=0.2)
    sim_threshold = st.slider("Ambang Batas Similarity Judul", min_value=0.50, max_value=0.95, value=float(cfg["similarity_threshold"]), step=0.01)
    respect_robots = st.checkbox("Patuhi robots.txt", value=bool(cfg["respect_robots_txt"]))

    if st.button("Simpan Pengaturan"):
        st.session_state["app_settings"].update({
            "batch_size": int(batch_size),
            "max_workers": int(max_workers),
            "rate_limit_seconds": float(rate_limit),
            "similarity_threshold": float(sim_threshold),
            "respect_robots_txt": bool(respect_robots),
        })
        st.success("Pengaturan sesi berhasil diperbarui.")
