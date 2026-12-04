export * from './llm.ts';
export * from './explain.ts';

/** D10: replace known personal details with tokens before any text reaches the LLM. */
export function redact(text: string, known: { names: string[]; emails: string[] }): string {
  let out = text
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/\+?\d[\d\s().-]{8,}\d/g, '[phone]');
  const parts = new Set<string>();
  for (const n of known.names) for (const p of [n, ...n.split(/\s+/)]) if (p.trim().length >= 3) parts.add(p.trim());
  for (const p of [...parts].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu'), '[name]');
  }
  for (const e of known.emails) out = out.split(e).join('[email]');
  return out;
}
export * from './value-points.ts';
