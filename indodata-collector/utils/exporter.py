import csv
import io
import json
from typing import Iterable
from openpyxl import Workbook


EXPORT_HEADERS = [
    "id",
    "title",
    "description",
    "content",
    "category",
    "source_name",
    "original_url",
    "canonical_url",
    "doi",
    "guid",
    "author",
    "published_at",
    "collected_at",
    "language",
    "keywords",
    "content_hash",
]


def _normalize_row(row: dict) -> list[str]:
    keywords = row.get("keywords", [])
    if isinstance(keywords, list):
        kw_str = ", ".join(str(k) for k in keywords)
    elif isinstance(keywords, str):
        kw_str = keywords
    else:
        kw_str = json.dumps(keywords)

    return [
        str(row.get("id", "")),
        str(row.get("title", "")),
        str(row.get("description", "")),
        str(row.get("content", "")),
        str(row.get("category", "")),
        str(row.get("source_name", "")),
        str(row.get("original_url", "")),
        str(row.get("canonical_url", "")),
        str(row.get("doi", "")),
        str(row.get("guid", "")),
        str(row.get("author", "")),
        str(row.get("published_at", "")),
        str(row.get("collected_at", "")),
        str(row.get("language", "")),
        kw_str,
        str(row.get("content_hash", "")),
    ]


def export_batches_to_csv_bytes(batch_iterable: Iterable[list[dict]]) -> bytes:
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(EXPORT_HEADERS)
    for batch in batch_iterable:
        for row in batch:
            writer.writerow(_normalize_row(row))
    return output.getvalue().encode("utf-8-sig")


def export_batches_to_xlsx_bytes(batch_iterable: Iterable[list[dict]]) -> bytes:
    wb = Workbook(write_only=True)
    ws = wb.create_sheet(title="INDODATA_COLLECTED")
    ws.append(EXPORT_HEADERS)
    for batch in batch_iterable:
        for row in batch:
            ws.append(_normalize_row(row))
    buffer = io.BytesIO()
    wb.save(buffer)
    buffer.seek(0)
    return buffer.getvalue()
