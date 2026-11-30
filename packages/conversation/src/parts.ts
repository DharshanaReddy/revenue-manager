/** Typed message parts. The web, WhatsApp and email renderers all draw from these; none is LLM markup. */
export type Part =
  | { type: 'activity'; label: string; scope: string; status: 'done' }
  | { type: 'text'; text: string }
  | { type: 'card'; title: string; lines: string[]; buttons: { label: string; payload: string }[]; state: 'open' | 'approved' | 'skipped' | 'expired' | 'confirmed' | 'cancelled'; confirmationId?: string }
  | { type: 'result'; label: string }
  | { type: 'followup'; text: string }
  | { type: 'link'; label: string; path: string }
  | { type: 'label'; text: string };

export interface Reply { parts: Part[] }

/** Plain text for channels without rich parts and for storing a readable copy. */
export function toPlainText(parts: Part[]): string {
  return parts.flatMap(p => {
    switch (p.type) {
      case 'activity': return [];
      case 'text': case 'followup': case 'label': return [p.text];
      case 'card': return [[p.title, ...p.lines.map(l => `• ${l}`), p.buttons.length ? `Reply ${p.buttons.map(b => b.payload).join(' / ')}` : ''].filter(Boolean).join('\n')];
      case 'result': return [`✓ ${p.label}`];
      case 'link': return [`${p.label}: ${p.path}`];
    }
  }).join('\n');
}

/** Records a chip only after the real tool call has finished, with its real scope. */
export class Activity {
  readonly parts: Part[] = [];
  async run<T>(label: string, fn: () => Promise<T>, scope: (r: T) => string): Promise<T> {
    const r = await fn();
    this.parts.push({ type: 'activity', label, scope: scope(r), status: 'done' });
    return r;
  }
}
