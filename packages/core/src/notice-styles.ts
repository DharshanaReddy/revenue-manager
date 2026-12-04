/**
 * Better notices (1B.4): value points, and the Plain vs Value-framed experiment (PLAN.md D36).
 */
import { createRng } from './rng.ts';

export type NoticeStyle = 'plain' | 'value';

/** Words that may appear in a reworded value point without coming from the owner's fact. */
const FUNCTION_WORDS = new Set(('a an and are as at be by for from has have in is it its of on or our ours that the their there these this those to us we with you your ' +
  'all also every each here which who while when where both plus just so very').split(' '));
const tokens = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[–—]/g, '-').match(/[\p{L}\p{N}]+(?:[:'][\p{L}\p{N}]+)*/gu) ?? [];
const stem = (w: string) => w.replace(/(ies|es|s|ed|ing)$/u, '');

/**
 * A suggested rewording may only use words from the owner's own fact (plus small connecting words),
 * and every number must be one the owner wrote. Anything else would be the model inventing a feature.
 */
export function onlyFromFact(fact: string, suggestion: string): boolean {
  const allowed = new Set(tokens(fact).flatMap(w => [w, stem(w)]));
  const words = tokens(suggestion);
  if (!words.length || suggestion.length > 160) return false;
  return words.every(w => FUNCTION_WORDS.has(w) || allowed.has(w) || allowed.has(stem(w)));
}

/** A value point must be short, plain text: no links, no contact details, no amounts (amounts belong to the locked parts). */
export function checkValuePoint(text: string): string | null {
  const t = text.trim();
  if (t.length < 3) return 'Write a short fact about your facility.';
  if (t.length > 120) return 'Keep it under 120 characters.';
  if (/https?:|www\.|@/.test(t)) return 'No links or email addresses.';
  if (/[£$€¥]\s?\d/.test(t)) return 'Leave prices out: the notice already shows the rents.';
  return null;
}

/**
 * Stratified, seeded assignment: within each stratum (site and risk band) the style with fewer notices so far
 * goes next, so the groups stay balanced; a tie is settled by a seeded coin, so the same inputs give the same answer.
 */
export function assignStyle(counts: { plain: number; value: number }, seed: string): NoticeStyle {
  if (counts.plain !== counts.value) return counts.plain < counts.value ? 'plain' : 'value';
  return createRng(`notice-style:${seed}`)() < 0.5 ? 'plain' : 'value';
}

export interface StyleOutcome { style: NoticeStyle; movedOut: boolean }
export interface StyleAnalysis {
  status: 'not_enough_data' | 'no_clear_difference' | 'value_better' | 'plain_better';
  plain: { n: number; rate: number }; value: { n: number; rate: number };
  /** value rate minus plain rate, in percentage points, with a 90% interval (Newcombe, from Wilson intervals). */
  diffPts: number; ci90: [number, number];
  /** (plain - value) / plain, as a share: 0.2 means value-framed had 20% fewer move-outs. Null when plain is 0. */
  relativeFewer: number | null;
}
export const MIN_PER_STYLE = 40;
const Z90 = 1.6448536269514722;

function wilson(k: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const p = k / n, z2 = Z90 * Z90, den = 1 + z2 / n;
  const mid = (p + z2 / (2 * n)) / den, half = (Z90 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / den;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}
/** Move-out rates at 90 days for each style, among randomly assigned notices only. */
export function analyzeNoticeStyles(rows: readonly StyleOutcome[], min = MIN_PER_STYLE): StyleAnalysis {
  const g = (s: NoticeStyle) => { const r = rows.filter(x => x.style === s); return { n: r.length, k: r.filter(x => x.movedOut).length }; };
  const P = g('plain'), V = g('value');
  const pr = P.n ? P.k / P.n : 0, vr = V.n ? V.k / V.n : 0;
  const [pl, pu] = wilson(P.k, P.n), [vl, vu] = wilson(V.k, V.n);
  const d = vr - pr;
  const lo = d - Math.sqrt((vr - vl) ** 2 + (pu - pr) ** 2), hi = d + Math.sqrt((vu - vr) ** 2 + (pr - pl) ** 2);
  const round = (x: number) => Math.round(x * 1000) / 10;
  const status = P.n < min || V.n < min ? 'not_enough_data' : hi < 0 ? 'value_better' : lo > 0 ? 'plain_better' : 'no_clear_difference';
  return { status, plain: { n: P.n, rate: pr }, value: { n: V.n, rate: vr }, diffPts: round(d), ci90: [round(lo), round(hi)], relativeFewer: pr > 0 ? (pr - vr) / pr : null };
}
