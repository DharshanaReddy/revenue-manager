/// <reference lib="webworker" />
/**
 * Reads and checks the rent roll inside the browser, off the main thread. Nothing here makes a network
 * request: the file stays in this worker's memory and is dropped when the page closes.
 */
import Papa from 'papaparse';
import { readSheet } from 'read-excel-file/web-worker';
import { detectColumns, guessDateOrder, isPersonalColumn, keptRows, LIMITS, runRentCheck, sampleRentRoll, type Cell, type Currency, type DateOrder, type Mapping } from '@stowly/core';

export type ToWorker =
  | { kind: 'file'; name: string; bytes: ArrayBuffer }
  | { kind: 'sample'; today: string }
  | { kind: 'run'; mapping: Mapping; currency: Currency; dateOrder: DateOrder; today: string }
  | { kind: 'keep'; mapping: Mapping; currency: Currency; dateOrder: DateOrder };
export type FromWorker =
  | { kind: 'loaded'; rows: number; headers: string[]; personal: number[]; mapping: Mapping; dateOrder: DateOrder | null; currencyHint: Currency | null; elapsedMs: number }
  | { kind: 'result'; result: ReturnType<typeof runRentCheck>; elapsedMs: number }
  | { kind: 'kept'; rows: ReturnType<typeof keptRows> }
  | { kind: 'error'; message: string };

let table: { headers: string[]; rows: Cell[][] } | null = null;
const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

/** UTF-8 first; files saved by older spreadsheet programs are often Windows-1252. */
function decode(bytes: ArrayBuffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, ''); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}
function currencyHint(cells: Cell[]): Currency | null {
  const text = cells.filter(c => typeof c === 'string').join(' ');
  return /£|GBP/.test(text) ? 'GBP' : /€|EUR/.test(text) ? 'EUR' : /CA\$|CAD/.test(text) ? 'CAD' : /A\$|AUD/.test(text) ? 'AUD' : /\$|USD/.test(text) ? 'USD' : null;
}
function loaded(t: { headers: string[]; rows: Cell[][] }, started: number) {
  // Personal columns are blanked as soon as they are found: they are never read again.
  const personal = t.headers.map((h, i) => (isPersonalColumn(h) ? i : -1)).filter(i => i >= 0);
  table = { headers: t.headers, rows: t.rows.map(r => r.map((c, i) => (personal.includes(i) ? null : c))) };
  const d = detectColumns(t.headers);
  const sample = table.rows.slice(0, 500);
  post({
    kind: 'loaded', rows: table.rows.length, headers: table.headers, personal, mapping: d.mapping,
    dateOrder: guessDateOrder(sample.flatMap(r => [d.mapping.move_in_date, d.mapping.last_increase_date].flatMap(i => (i === undefined ? [] : [r[i] ?? null])))),
    currencyHint: currencyHint(sample.flatMap(r => [d.mapping.current_rent, d.mapping.street_rate].flatMap(i => (i === undefined ? [] : [r[i] ?? null])))),
    elapsedMs: Math.round(performance.now() - started),
  });
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data, started = performance.now();
  try {
    if (m.kind === 'sample') { loaded(sampleRentRoll(m.today), started); return; }
    if (m.kind === 'file') {
      if (m.bytes.byteLength > LIMITS.maxBytes) throw new Error('That file is over 10 MB. Try exporting just the rent roll.');
      let all: Cell[][];
      if (/\.xlsx$/i.test(m.name)) {
        try { all = (await readSheet(m.bytes)) as Cell[][]; } catch { throw new Error("That file couldn't be read. Is it a CSV or Excel (.xlsx) rent roll?"); }
      }
      else if (/\.(csv|txt)$/i.test(m.name)) {
        const p = Papa.parse<string[]>(decode(m.bytes), { skipEmptyLines: 'greedy' });
        all = p.data;
      } else throw new Error('Upload a .csv or .xlsx file.');
      const start = all.findIndex(r => r.filter(c => c !== null && String(c).trim() !== '').length >= 2);
      if (start < 0) throw new Error("I couldn't find a header row in that file.");
      const rows = all.slice(start + 1);
      if (rows.length > LIMITS.maxRows) throw new Error(`That file has ${rows.length.toLocaleString()} rows; the free check handles up to ${LIMITS.maxRows.toLocaleString()}.`);
      loaded({ headers: all[start]!.map(h => String(h ?? '').trim()), rows }, started);
      return;
    }
    if (!table) throw new Error('Load a file first.');
    if (m.kind === 'run') post({ kind: 'result', result: runRentCheck({ ...table, mapping: m.mapping, currency: m.currency, dateOrder: m.dateOrder, today: m.today }), elapsedMs: Math.round(performance.now() - started) });
    if (m.kind === 'keep') post({ kind: 'kept', rows: keptRows({ ...table, mapping: m.mapping, currency: m.currency, dateOrder: m.dateOrder }) });
  } catch (err) {
    post({ kind: 'error', message: err instanceof Error && !/^[A-Z]\w+Error$/.test(err.message) ? err.message : "That file couldn't be read. Is it a CSV or Excel (.xlsx) rent roll?" });
  }
};
