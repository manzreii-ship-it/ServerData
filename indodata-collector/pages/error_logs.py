import streamlit as st
import pandas as pd


def render(repo) -> None:
    st.title("Error Logs")
    errors = repo.list_error_logs(limit=150)
    if errors:
        st.dataframe(pd.DataFrame(errors), use_container_width=True, hide_index=True)
    else:
        st.success("Tidak ada error pengambilan yang tercatat.")
