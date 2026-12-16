import Papa from 'papaparse';

/** Stops spreadsheet formula injection: =, +, -, @ at the start of a text cell. */
export function safeCell(value) {
  if (typeof value !== 'string') return value;
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function toCsv(rows, columns) {
  const data = rows.map((r) => {
    const o = {};
    for (const c of columns) o[c] = c === 'phone' ? r[c] : safeCell(r[c]);
    return o;
  });
  // BOM so Excel opens UTF-8 (Hindi/Marathi names) correctly
  return `﻿${Papa.unparse({ fields: columns, data: data.map((o) => columns.map((c) => o[c] ?? '')) })}`;
}
