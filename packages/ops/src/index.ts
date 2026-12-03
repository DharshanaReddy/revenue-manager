/**
 * Structured logs and metrics. Logs carry IDs, codes and counts only: any field that could hold
 * personal details or message text is dropped before writing, whatever the caller passes.
 */
export type Fields = Record<string, unknown>;
type Writer = (line: string) => void;

/** Field names that are always removed. Matching is case-insensitive and by substring. */
const BLOCKED = ['name', 'email', 'phone', 'address', 'text', 'body', 'subject', 'message', 'password', 'secret', 'token', 'code', 'cookie', 'prompt'];
/** Allowed despite a blocked substring: these are codes, not content. */
const ALLOWED = new Set(['errorName', 'errorCode', 'reasonCode', 'statusCode']);
const SAFE_VALUE = /^[\w.:\-/@+ ]{0,120}$/;

export function scrub(f: Fields): Fields {
  const out: Fields = {};
  for (const [k, v] of Object.entries(f)) {
    if (!ALLOWED.has(k) && BLOCKED.some(b => k.toLowerCase().includes(b))) continue;
    if (v === null || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string') out[k] = SAFE_VALUE.test(v) && !v.includes('@') ? v : '[redacted]';
    else if (v instanceof Date) out[k] = v.toISOString();
    else if (Array.isArray(v)) out[k] = v.length;
    // Nested objects are dropped: they are where free text tends to hide.
  }
  return out;
}

type Labels = Record<string, string>;
const key = (name: string, l: Labels) => `${name}${Object.keys(l).length ? `{${Object.entries(l).sort().map(([a, b]) => `${a}="${b.replace(/["\\\n]/g, '_')}"`).join(',')}}` : ''}`;

export class Metrics {
  private counters = new Map<string, { name: string; labels: Labels; value: number }>();
  private help = new Map<string, string>();
  inc(name: string, labels: Labels = {}, by = 1): void {
    const k = key(name, labels), c = this.counters.get(k);
    if (c) c.value += by; else this.counters.set(k, { name, labels, value: by });
  }
  describe(name: string, text: string): void { this.help.set(name, text); }
  /** Sum of a counter across every label set that includes `match`. */
  sum(name: string, match: Labels = {}): number {
    let n = 0;
    for (const c of this.counters.values()) if (c.name === name && Object.entries(match).every(([k, v]) => c.labels[k] === v)) n += c.value;
    return n;
  }
  /** Prometheus text format. Gauges computed elsewhere are passed in and written after the counters. */
  render(gauges: { name: string; help: string; value: number; labels?: Labels }[] = []): string {
    const lines: string[] = [];
    const names = [...new Set([...this.counters.values()].map(c => c.name))].sort();
    for (const n of names) {
      if (this.help.has(n)) lines.push(`# HELP ${n} ${this.help.get(n)}`);
      lines.push(`# TYPE ${n} counter`);
      for (const [k, c] of [...this.counters].filter(([, c]) => c.name === n).sort(([a], [b]) => (a < b ? -1 : 1))) lines.push(`${k} ${c.value}`);
    }
    for (const n of [...new Set(gauges.map(g => g.name))]) {
      const g0 = gauges.find(g => g.name === n)!;
      lines.push(`# HELP ${n} ${g0.help}`, `# TYPE ${n} gauge`);
      for (const g of gauges.filter(x => x.name === n)) lines.push(`${key(n, g.labels ?? {})} ${g.value}`);
    }
    return lines.join('\n') + '\n';
  }
}

/**
 * Events that also count as metrics. `llm.ok` and `llm.fallback` give the fallback rate;
 * the others are the failures we alert on.
 */
const COUNTED: Record<string, string> = {
  'llm.ok': 'LLM calls that returned a valid answer',
  'llm.fallback': 'LLM calls that failed or were invalid, so code answered instead',
  'apply.failed': 'Rent changes that failed in the storage system',
  'notice.failed': 'Tenant notices that failed or bounced',
  'data.stale': 'Sites found with out-of-date data',
  'engine.invariant': 'Pricing invariant errors (a run stopped rather than propose a bad rent)',
  'inbound.refused': 'Messages refused from unverified senders',
  'whatsapp.bad_signature': 'Webhook calls with a bad signature',
  'proactive.failed': 'Messages to owners that could not be sent',
  'run.failed': 'Plans that failed to run',
};

export class Logger {
  constructor(private readonly write: Writer = l => console.log(l), private readonly metrics?: Metrics, private readonly base: Fields = {}) {
    if (metrics) for (const [k, v] of Object.entries(COUNTED)) metrics.describe(metricName(k), v);
  }
  child(f: Fields): Logger { return new Logger(this.write, this.metrics, { ...this.base, ...f }); }
  event(event: string, f: Fields = {}): void { this.emit('info', event, f); }
  warn(event: string, f: Fields = {}): void { this.emit('warn', event, f); }
  error(event: string, e: unknown, f: Fields = {}): void {
    this.emit('error', event, { ...f, errorName: e instanceof Error ? e.name : typeof e, errorCode: (e as { code?: unknown })?.code ?? null });
  }
  /** The `(event, data)` shape the conversation and messaging packages accept. */
  readonly asSink = (event: string, data: Record<string, unknown>) => this.event(event, data);
  private emit(level: string, event: string, f: Fields) {
    if (COUNTED[event]) this.metrics?.inc(metricName(event), labelsOf(f));
    this.metrics?.inc('stowly_events_total', { level });
    this.write(JSON.stringify({ at: new Date().toISOString(), level, event, ...scrub({ ...this.base, ...f }) }));
  }
}
const metricName = (event: string) => `stowly_${event.replace(/[^a-z0-9]+/g, '_')}_total`;
/** Only low-cardinality fields become labels. */
function labelsOf(f: Fields): Labels {
  const out: Labels = {};
  for (const k of ['where', 'channel', 'kind', 'reason'] as const) if (typeof f[k] === 'string' && SAFE_VALUE.test(f[k] as string)) out[k] = (f[k] as string).slice(0, 40);
  return out;
}

/** LLM fallback rate from the two counters, or null before any call. */
export function fallbackRate(m: Metrics, where?: string): number | null {
  const match: Labels = where ? { where } : {};
  const ok = m.sum('stowly_llm_ok_total', match), bad = m.sum('stowly_llm_fallback_total', match);
  return ok + bad ? bad / (ok + bad) : null;
}

/**
 * Fixed-window limiter kept in memory. Good for one instance; with several, each instance counts on its own,
 * so the effective limit multiplies by the number of instances (see the runbook).
 */
export class RateLimiter {
  private hits = new Map<string, { start: number; n: number }>();
  constructor(private readonly max: number, private readonly windowMs: number, private readonly now: () => number = Date.now) {}
  /** True if allowed. */
  take(key: string): boolean {
    const t = this.now(), h = this.hits.get(key);
    if (!h || t - h.start >= this.windowMs) {
      if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (t - v.start >= this.windowMs) this.hits.delete(k);
      this.hits.set(key, { start: t, n: 1 });
      return true;
    }
    h.n++;
    return h.n <= this.max;
  }
}
