export type CsvColumn<T> = { header: string; value: (row: T) => unknown };

function escape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  // Excel would read 012345678 as a number and drop the 0; as ="012345678" it stays as it is.
  if (/^0\d+$/.test(s)) return `"=""${s}"""`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180 CSV with a UTF-8 BOM so Excel shows Khmer text correctly. */
export function toCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
  const lines = [columns.map((c) => escape(c.header)).join(",")];
  for (const row of rows) lines.push(columns.map((c) => escape(c.value(row))).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}
