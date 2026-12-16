import uuid
import streamlit as st
from collectors.source_manager import SourceManager
from config.settings import TARGET_PRESETS
from core.batch_manager import BatchManager
from core.checkpoint import CheckpointState
from core.keyword_engine import expand_keywords
from utils.helpers import format_int


def render(repo) -> None:
    st.title("Collector Manual")
    st.caption("Semua proses pengambilan dijalankan secara manual melalui tombol di bawah ini. Tidak ada pengambilan otomatis.")

    cfg = st.session_state["app_settings"]
    resumable = repo.get_latest_resumable_job()

    col_target, col_batch = st.columns(2)
    with col_target:
        target_labels = [format_int(t) for t in TARGET_PRESETS] + ["Custom"]
        choice = st.selectbox("Target Pengambilan Data Baru", target_labels, index=0)
        if choice == "Custom":
            target_count = int(st.number_input("Masukkan Custom Target", min_value=1, max_value=10_000_000, value=2500, step=100))
        else:
            target_count = TARGET_PRESETS[target_labels.index(choice)]

    with col_batch:
        batch_size = int(st.number_input("Ukuran Batch", min_value=10, max_value=2000, value=int(cfg["batch_size"]), step=10))

    raw_kw = st.text_input("Keyword Pencarian (pisahkan koma, misal: CONFLICT, Ekonomi)", value="CONFLICT")
    categories = st.multiselect("Kategori Sumber", ["ARTICLE", "JOURNAL", "NEWS"], default=["ARTICLE", "JOURNAL", "NEWS"])

    parsed_keywords = [k.strip() for k in raw_kw.split(",") if k.strip()]
    expanded = expand_keywords(parsed_keywords) if parsed_keywords else []
    if expanded:
        st.caption(f"Variasi Smart Keyword ({len(expanded)}): " + ", ".join(expanded[:12]))

    b1, b2, b3, b4 = st.columns(4)
    start_clicked = b1.button("MULAI PENGAMBILAN", type="primary", use_container_width=True)
    pause_clicked = b2.button("JEDA PENGAMBILAN", use_container_width=True)
    resume_clicked = b3.button("LANJUTKAN PENGAMBILAN", use_container_width=True, disabled=resumable is None)
    stop_clicked = b4.button("HENTIKAN PENGAMBILAN", use_container_width=True)

    if pause_clicked:
        st.session_state["collector_control"] = "PAUSE"
        if st.session_state.get("active_job_id"):
            repo.update_job_status(st.session_state["active_job_id"], "PAUSED", last_message="Dijeda oleh pengguna.")
        st.info("Pengambilan dijeda. Checkpoint tersimpan di Neon PostgreSQL.")

    if stop_clicked:
        st.session_state["collector_control"] = "STOP"
        if st.session_state.get("active_job_id"):
            repo.update_job_status(st.session_state["active_job_id"], "STOPPED", last_message="Dihentikan oleh pengguna.")
        st.warning("Pengambilan dihentikan secara aman. Data yang tersimpan tetap aman.")

    progress_placeholder = st.empty()
    log_placeholder = st.empty()

    def _run_job(job_id: str, tgt: int, bsize: int, kws: list[str], cats: list[str], cp: CheckpointState):
        st.session_state["collector_control"] = "RUN"
        st.session_state["active_job_id"] = job_id
        src_mgr = SourceManager(
            rate_limit_seconds=float(cfg["rate_limit_seconds"]),
            respect_robots_txt=bool(cfg["respect_robots_txt"]),
            timeout=int(cfg["request_timeout"]),
        )
        bm = BatchManager(
            repo=repo,
            source_manager=src_mgr,
            similarity_threshold=float(cfg["similarity_threshold"]),
            max_execution_seconds=int(cfg["max_execution_seconds"]),
        )
        batch_logs: list[str] = []

        def on_update(prog, info):
            progress_placeholder.progress(prog.percentage / 100.0)
            batch_logs.append(
                f"Batch #{info['batch_number']} [{info['source']}]: ditemukan {info['found']}, "
                f"baru {info['saved']}, duplikat {info['duplicate']}, tidak valid {info['invalid']} "
                f"({format_int(prog.saved_total)}/{format_int(prog.target)})"
            )
            log_placeholder.code("\n".join(batch_logs[-12:]))

        final_status = bm.run_manual_loop(
            job_id=job_id,
            target_count=tgt,
            batch_size=bsize,
            keywords=kws,
            categories=cats,
            checkpoint=cp,
            should_continue=lambda: "PAUSE" if st.session_state.get("collector_control") == "PAUSE" else ("STOP" if st.session_state.get("collector_control") == "STOP" else "RUN"),
            on_batch_update=on_update,
        )
        if parsed_keywords:
            repo.record_search_history(parsed_keywords[0], kws, cp.saved_total + cp.duplicate_total, cp.saved_total)
        st.success(f"Proses selesai dengan status: {final_status}. Total data baru tersimpan: {format_int(cp.saved_total)}")

    if start_clicked:
        if not categories:
            st.error("Pilih minimal satu kategori.")
            return
        job_id = f"job-{uuid.uuid4().hex[:12]}"
        search_kws = expanded or ["world"]
        repo.create_job(job_id, target_count, batch_size, search_kws, categories)
        cp = CheckpointState(job_id=job_id, checked_keywords=search_kws)
        _run_job(job_id, target_count, batch_size, search_kws, categories, cp)

    elif resume_clicked and resumable:
        job_id = str(resumable["id"])
        repo.update_job_status(job_id, "RUNNING", last_message="Melanjutkan dari checkpoint terakhir.")
        cp = CheckpointState.from_db_row(resumable)
        _run_job(
            job_id,
            int(resumable["target_count"]),
            int(resumable["batch_size"]),
            list(resumable["keywords"]),
            list(resumable["categories"]),
            cp,
        )
