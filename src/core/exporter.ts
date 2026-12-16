import ExcelJS from 'exceljs';
import type { CollectedRecord } from './types.ts';

const HEADERS = [
  'ID',
  'Title',
  'Description',
  'Content',
  'Category',
  'Source Name',
  'Original URL',
  'Canonical URL',
  'DOI',
  'GUID',
  'Author',
  'Published At',
  'Language',
  'Keywords',
  'Content Hash',
];

function rowToTuple(row: CollectedRecord): string[] {
  return [
    row.id || '',
    row.title || '',
    row.description || '',
    row.content || '',
    row.category || '',
    row.sourceName || '',
    row.originalUrl || '',
    row.canonicalUrl || '',
    row.doi || '',
    row.guid || '',
    row.author || '',
    row.publishedAt || '',
    row.language || '',
    Array.isArray(row.keywords) ? row.keywords.join(', ') : '',
    row.contentHash || '',
  ];
}

function escapeCsvCell(val: string): string {
  const needsQuotes = /[",\r\n]/.test(val);
  const safe = val.replace(/"/g, '""');
  return needsQuotes ? `"${safe}"` : safe;
}

export async function exportStreamToCsvBlob(
  stream: AsyncGenerator<CollectedRecord[], void, unknown>,
  onChunkProgress?: (exportedCount: number) => void,
): Promise<Blob> {
  const parts: string[] = ['\uFEFF' + HEADERS.map(escapeCsvCell).join(',') + '\r\n'];
  let total = 0;

  for await (const chunk of stream) {
    const lines = chunk.map((row) => rowToTuple(row).map(escapeCsvCell).join(',')).join('\r\n');
    parts.push(lines + '\r\n');
    total += chunk.length;
    onChunkProgress?.(total);
  }

  return new Blob(parts, { type: 'text/csv;charset=utf-8;' });
}

export async function exportStreamToXlsxBlob(
  stream: AsyncGenerator<CollectedRecord[], void, unknown>,
  onChunkProgress?: (exportedCount: number) => void,
): Promise<Blob> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'INDODATA COLLECTOR';
  const sheet = workbook.addWorksheet('Collected Data');
  sheet.addRow(HEADERS);
  sheet.getRow(1).font = { bold: true };

  let total = 0;
  for await (const chunk of stream) {
    for (const row of chunk) {
      sheet.addRow(rowToTuple(row));
    }
    total += chunk.length;
    onChunkProgress?.(total);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
