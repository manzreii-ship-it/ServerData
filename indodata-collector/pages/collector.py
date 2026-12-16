import uuid
import streamlit as st
from collectors.source_manager import SourceManager
from config.settings import ADAPTIVE_BATCH_PRESETS, TARGET_PRESETS
from core.batch_manager import BatchManager
from core.checkpoint import CheckpointState
from core.keyword_engine import expand_keywords
from utils.helpers import format_int


def render(repo) -> None:
    st.title("Collector Manual — Fast Collection Engine")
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
        batch_labels = [f"{format_int(b)} data (Adaptive)" for b in ADAPTIVE_BATCH_PRESETS]
        default_b = int(cfg.get("batch_size", 250))
        default_idx = ADAPTIVE_BATCH_PRESETS.index(default_b) if default_b in ADAPTIVE_BATCH_PRESETS else 1
        batch_choice = st.selectbox("Ukuran Adaptive Batch", batch_labels, index=default_idx)
        batch_size = ADAPTIVE_BATCH_PRESETS[batch_labels.index(batch_choice)]

    raw_kw = st.text_input(
        "Keyword Pencarian (pisahkan koma; gunakan 'Berita, Indonesia' untuk semua berita terkini)",
        value="Berita, Indonesia, Ekonomi, Politik, Teknologi, Konflik",
    )
    categories = st.multiselect("Kategori Sumber", ["ARTICLE", "JOURNAL", "NEWS"], default=["ARTICLE", "JOURNAL", "NEWS"])

    parsed_keywords = [k.strip() for k in raw_kw.split(",") if k.strip()]
    expanded = expand_keywords(parsed_keywords) if parsed_keywords else []
    if expanded:
        st.caption(f"Variasi Smart Keyword ({len(expanded)}): " + ", ".join(expanded[:15]))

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

    perf_panel = st.empty()
    status_panel = st.empty()
    progress_placeholder = st.empty()
    log_placeholder = st.empty()

    def _render_live_monitors(
        status_label: str,
        category: str,
        source_name: str,
        batch_num: int,
        keyword_summary: str,
        found: int,
        saved: int,
        dup: int,
        invalid: int,
        err: int,
        total_saved: int,
        tgt: int,
        pct: float,
        active_sources: int = 0,
        running_sources: int = 0,
        request_count: int = 0,
        requests_per_min: float = 0.0,
        total_found: int = 0,
        total_dup: int = 0,
        total_invalid: int = 0,
        records_per_min: float = 0.0,
        avg_source_ms: float = 0.0,
        db_save_ms: float = 0.0,
        elapsed_seconds: float = 0.0,
    ) -> None:
        with perf_panel.container(border=True):
            st.markdown("**FAST COLLECTION ENGINE — LIVE PERFORMANCE MONITOR**")
            p1, p2, p3, p4, p5 = st.columns(5)
            p1.metric("Sumber Aktif", format_int(active_sources))
            p2.metric("Berjalan Paralel", format_int(running_sources))
            p3.metric("Request (Req/mnt)", f"{format_int(request_count)} ({requests_per_min:.1f}/m)")
            p4.metric("Kecepatan Data Baru", f"{records_per_min:.1f} / mnt")
            p5.metric("Rata-rata / Sumber", f"{avg_source_ms:.0f} ms")

            q1, q2, q3, q4, q5 = st.columns(5)
            q1.metric("Total Ditemukan", format_int(total_found))
            q2.metric("Total Data Baru", format_int(total_saved))
            q3.metric("Total Duplikat", format_int(total_dup))
            q4.metric("Total Tidak Valid", format_int(total_invalid))
            q5.metric("Simpan Neon / Durasi", f"{db_save_ms:.0f} ms | {elapsed_seconds:.1f} dtk")

        with status_panel.container(border=True):
            st.markdown(f"**STATUS: {status_label}**")
            r1, r2, r3, r4 = st.columns(4)
            r1.metric("Kategori", category)
            r2.metric("Sumber", source_name)
            r3.metric("Batch", f"#{batch_num}")
            r4.metric("Keyword", keyword_summary[:24])

            m1, m2, m3, m4, m5 = st.columns(5)
            m1.metric("Ditemukan Batch", format_int(found))
            m2.metric("Baru Batch", format_int(saved))
            m3.metric("Duplikat Batch", format_int(dup))
            m4.metric("Tidak Valid Batch", format_int(invalid))
            m5.metric("Error Total", format_int(err))

            st.markdown(
                f"**Total tersimpan:** {format_int(total_saved)} / {format_int(tgt)} &nbsp;|&nbsp; "
                f"**Target:** {format_int(tgt)} &nbsp;|&nbsp; "
                f"**Persentase:** {pct:.1f}%"
            )

    def _run_job(job_id: str, tgt: int, bsize: int, kws: list[str], cats: list[str], cp: CheckpointState):
        st.session_state["collector_control"] = "RUN"
        st.session_state["active_job_id"] = job_id

        _render_live_monitors(
            status_label="SEDANG MENGAMBIL DATA",
            category=", ".join(cats),
            source_name="Menyiapkan rotasi & parallel engine...",
            batch_num=cp.last_batch_number + 1,
            keyword_summary=", ".join(kws[:3]),
            found=0,
            saved=0,
            dup=0,
            invalid=0,
            err=cp.error_total,
            total_saved=cp.saved_total,
            tgt=tgt,
            pct=min(100.0, (cp.saved_total / tgt) * 100.0) if tgt else 0.0,
        )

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
            max_workers=int(cfg.get("max_workers", 4)),
        )
        batch_logs: list[str] = []
        kw_label = ", ".join(kws[:3]) if kws else "world"

        def on_before(src, batch_num):
            cat_label = "BERITA" if src["category"] == "NEWS" else ("JURNAL" if src["category"] == "JOURNAL" else "ARTIKEL")
            _render_live_monitors(
                status_label=f"SEDANG MENGAMBIL {cat_label}",
                category=src["category"],
                source_name=src["name"],
                batch_num=batch_num,
                keyword_summary=kw_label,
                found=0,
                saved=0,
                dup=0,
                invalid=0,
                err=cp.error_total,
                total_saved=cp.saved_total,
                tgt=tgt,
                pct=min(100.0, (cp.saved_total / tgt) * 100.0) if tgt else 0.0,
                active_sources=int(src.get("active_sources", 0)),
                running_sources=int(src.get("running_sources", 1)),
            )

        def on_update(prog, info):
            progress_placeholder.progress(prog.percentage / 100.0)
            cat_label = "BERITA" if info.get("category") == "NEWS" else ("JURNAL" if info.get("category") == "JOURNAL" else "ARTIKEL")
            _render_live_monitors(
                status_label=f"SEDANG MENGAMBIL {cat_label}",
                category=info.get("category", "-"),
                source_name=info["source"],
                batch_num=info["batch_number"],
                keyword_summary=kw_label,
                found=info["found"],
                saved=info["saved"],
                dup=info["duplicate"],
                invalid=info["invalid"],
                err=prog.error_total,
                total_saved=prog.saved_total,
                tgt=prog.target,
                pct=prog.percentage,
                active_sources=int(info.get("active_sources", 0)),
                running_sources=int(info.get("running_sources", 0)),
                request_count=int(info.get("request_count", 0)),
                requests_per_min=float(info.get("requests_per_min", 0.0)),
                total_found=int(info.get("total_found", 0)),
                total_dup=prog.duplicate_total,
                total_invalid=prog.invalid_total,
                records_per_min=float(info.get("records_per_min", 0.0)),
                avg_source_ms=float(info.get("avg_source_ms", 0.0)),
                db_save_ms=float(info.get("db_save_ms", 0.0)),
                elapsed_seconds=float(info.get("elapsed_seconds", 0.0)),
            )
            if info.get("error"):
                batch_logs.append(f"Batch #{info['batch_number']} [{info['source']} - {info.get('category')}]: ERROR - {info.get('error_message')}")
            else:
                batch_logs.append(
                    f"Batch #{info['batch_number']} [{info['source']} - {info.get('category')}]: ditemukan {info['found']}, "
                    f"baru {info['saved']}, duplikat {info['duplicate']}, tidak valid {info['invalid']} "
                    f"(Neon {info.get('db_save_ms', 0):.0f} ms | {format_int(prog.saved_total)}/{format_int(prog.target)} | {prog.percentage:.1f}%)"
                )
            log_placeholder.code("\n".join(batch_logs[-18:]))

        final_status = bm.run_manual_loop(
            job_id=job_id,
            target_count=tgt,
            batch_size=bsize,
            keywords=kws,
            categories=cats,
            checkpoint=cp,
            should_continue=lambda: "PAUSE" if st.session_state.get("collector_control") == "PAUSE" else ("STOP" if st.session_state.get("collector_control") == "STOP" else "RUN"),
            on_batch_update=on_update,
            on_before_source=on_before,
        )
        if parsed_keywords:
            repo.record_search_history(parsed_keywords[0], kws, cp.saved_total + cp.duplicate_total, cp.saved_total)
        st.success(f"Proses selesai dengan status: {final_status}. Total data baru tersimpan: {format_int(cp.saved_total)}")

    if start_clicked:
        if not categories:
            st.error("Pilih minimal satu kategori.")
            return
        job_id = f"job_${uuid.uuid4().hex[:12]}".replace("$", "")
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
