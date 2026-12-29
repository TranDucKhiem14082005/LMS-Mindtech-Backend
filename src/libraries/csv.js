import { create as contentDisposition } from 'content-disposition';

// Excel chạy ô bắt đầu bằng các ký tự này như công thức.
const FORMULA_START = /^[=+\-@\t\r\n]/;

function toCell(value) {
  const text = String(value ?? '');
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export const toCsv = (rows) => `\uFEFF${rows.map((row) => `${row.map(toCell).join(',')}\r\n`).join('')}`;

export const sendCsv = (res, filename, rows) =>
  res
    .set('Content-Disposition', contentDisposition(filename, { type: 'attachment' }))
    .type('text/csv; charset=utf-8')
    .send(toCsv(rows));
