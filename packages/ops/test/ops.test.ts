import { describe, expect, it } from 'vitest';
import { fallbackRate, Logger, Metrics, RateLimiter, scrub } from '../src/index.ts';

describe('logs', () => {
  it('keep IDs, codes and counts; drop anything that could be personal or free text', () => {
    expect(scrub({ orgId: 'o-1', recId: 'r_2', attempts: 3, ok: true, at: new Date('2026-01-01T00:00:00Z'), ids: ['a', 'b'],
      tenantName: 'Priya Example', email: 'p@example.test', phone: '+447700900001', postalAddress: '1 High St', text: 'approve all', body: 'x', subject: 'y',
      reason: 'Contact priya@example.test now', nested: { name: 'x' }, errorName: 'WorkflowError', note: 'line one\nline two' }))
      .toEqual({ orgId: 'o-1', recId: 'r_2', attempts: 3, ok: true, at: '2026-01-01T00:00:00.000Z', ids: 2, reason: '[redacted]', errorName: 'WorkflowError', note: '[redacted]' });
  });
  it('write one JSON line per event, and errors log their name, not their message', () => {
    const lines: string[] = [];
    const log = new Logger(l => lines.push(l)).child({ orgId: 'o-1' });
    log.event('notice.sent', { noticeId: 'n-1', tenantName: 'Priya' });
    log.error('run.failed', Object.assign(new Error('Unit 214 for Priya Example broke'), { code: 'CONFLICT' }));
    const [a, b] = lines.map(l => JSON.parse(l) as Record<string, unknown>);
    expect(a).toMatchObject({ level: 'info', event: 'notice.sent', orgId: 'o-1', noticeId: 'n-1' });
    expect(a).not.toHaveProperty('tenantName');
    expect(b).toMatchObject({ level: 'error', event: 'run.failed', errorName: 'Error', errorCode: 'CONFLICT' });
    expect(lines.join()).not.toMatch(/Priya/);
  });
});

describe('metrics', () => {
  it('count alerting events with low-cardinality labels, and give the LLM fallback rate', () => {
    const m = new Metrics(), log = new Logger(() => undefined, m);
    expect(fallbackRate(m)).toBeNull();
    log.event('llm.ok', { where: 'intent' }); log.event('llm.ok', { where: 'intent' }); log.event('llm.ok', { where: 'explain' });
    log.event('llm.fallback', { where: 'intent', reason: 'API 529' });
    log.event('apply.failed', { orgId: 'o-1', recId: 'r-1' });
    expect(fallbackRate(m)).toBe(0.25);
    expect(fallbackRate(m, 'intent')).toBeCloseTo(1 / 3);
    expect(m.sum('stowly_apply_failed_total')).toBe(1);
    const text = m.render([{ name: 'stowly_apply_failed_now', help: 'Rent changes currently failed', value: 2 }]);
    expect(text).toContain('# TYPE stowly_llm_fallback_total counter');
    expect(text).toContain('stowly_llm_fallback_total{reason="API 529",where="intent"} 1');
    expect(text).toContain('stowly_apply_failed_total 1');
    expect(text).not.toContain('o-1'); // organization IDs are not labels
    expect(text).toContain('# TYPE stowly_apply_failed_now gauge\nstowly_apply_failed_now 2');
  });
});

describe('rate limits', () => {
  it('allow up to the limit per key and window, then refuse until the window passes', () => {
    let now = 0;
    const r = new RateLimiter(2, 1000, () => now);
    expect([r.take('a'), r.take('a'), r.take('a'), r.take('b')]).toEqual([true, true, false, true]);
    now = 1000;
    expect(r.take('a')).toBe(true);
  });
});
