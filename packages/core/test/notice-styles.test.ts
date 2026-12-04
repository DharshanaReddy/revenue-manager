import { describe, expect, it } from 'vitest';
import { analyzeNoticeStyles, assignStyle, checkValuePoint, createRng, onlyFromFact, type StyleOutcome } from '../src/index.ts';

describe('value points', () => {
  it('a suggestion may only reuse the fact\'s own words and numbers', () => {
    expect(onlyFromFact('cctv 24/7', '24/7 CCTV')).toBe(true);
    expect(onlyFromFact('onsite manager weekdays', 'Onsite manager on weekdays')).toBe(true);
    expect(onlyFromFact('gated access 6am-10pm', 'Gated access from 6am-10pm')).toBe(true); // a connecting word adds no claim
    expect(onlyFromFact('gated access 6am-10pm', 'Gated access 24 hours a day')).toBe(false);
    expect(onlyFromFact('cctv 24/7', '24/7 CCTV and climate-controlled units')).toBe(false);
    expect(onlyFromFact('free parking', 'Free, secure parking')).toBe(false);
    expect(onlyFromFact('free parking', '')).toBe(false);
  });
  it('rejects links, contact details and prices', () => {
    expect(checkValuePoint('24/7 CCTV')).toBeNull();
    expect(checkValuePoint('see www.example.com')).toMatch(/links/);
    expect(checkValuePoint('email us at a@b.test')).toMatch(/links/);
    expect(checkValuePoint('Parking only £5')).toMatch(/prices/);
    expect(checkValuePoint('x')).toMatch(/short fact/);
  });
});

describe('style assignment', () => {
  it('stays balanced within a stratum and gives the same answer for the same inputs', () => {
    const counts = { plain: 0, value: 0 };
    for (let i = 0; i < 101; i++) counts[assignStyle(counts, `seed:${i}`)]++;
    expect(Math.abs(counts.plain - counts.value)).toBeLessThanOrEqual(1);
    expect(assignStyle({ plain: 3, value: 3 }, 'x')).toBe(assignStyle({ plain: 3, value: 3 }, 'x'));
    expect(assignStyle({ plain: 2, value: 3 }, 'x')).toBe('plain');
    const coins = Array.from({ length: 400 }, (_, i) => assignStyle({ plain: 0, value: 0 }, `t${i}`));
    expect(coins.filter(c => c === 'value').length).toBeGreaterThan(160);
    expect(coins.filter(c => c === 'value').length).toBeLessThan(240);
  });
});

describe('analysis', () => {
  const sample = (style: 'plain' | 'value', n: number, rate: number, seed: string): StyleOutcome[] => {
    const rng = createRng(seed);
    return Array.from({ length: n }, () => ({ style, movedOut: rng() < rate }));
  };
  it('needs enough letters in each style', () => {
    expect(analyzeNoticeStyles([...sample('plain', 39, 0.1, 'a'), ...sample('value', 200, 0.05, 'b')]).status).toBe('not_enough_data');
  });
  it('finds a real difference on synthetic data, with the right direction and a sensible interval', () => {
    const a = analyzeNoticeStyles([...sample('plain', 2000, 0.12, 'p'), ...sample('value', 2000, 0.06, 'v')]);
    expect(a.status).toBe('value_better');
    expect(a.diffPts).toBeCloseTo((a.value.rate - a.plain.rate) * 100, 1);
    expect(a.ci90[0]).toBeLessThan(a.diffPts);
    expect(a.ci90[1]).toBeGreaterThan(a.diffPts);
    expect(a.ci90[1]).toBeLessThan(0);
    expect(a.relativeFewer!).toBeGreaterThan(0.3);
    expect(a.relativeFewer!).toBeLessThan(0.7);
  });
  it('says there is no clear difference when there isn\'t one', () => {
    const a = analyzeNoticeStyles([...sample('plain', 300, 0.1, 'p'), ...sample('value', 300, 0.1, 'v')]);
    expect(a.status).toBe('no_clear_difference');
    expect(a.ci90[0]).toBeLessThan(0);
    expect(a.ci90[1]).toBeGreaterThan(0);
  });
  it('matches a known textbook interval (Newcombe method 10)', () => {
    // 56/70 vs 48/80 (Newcombe 1998, example (a)): difference 0.20, 95% CI 0.0524 to 0.3339. At 90% it is narrower.
    const rows: StyleOutcome[] = [...Array.from({ length: 70 }, (_, i) => ({ style: 'value' as const, movedOut: i < 56 })), ...Array.from({ length: 80 }, (_, i) => ({ style: 'plain' as const, movedOut: i < 48 }))];
    const a = analyzeNoticeStyles(rows);
    expect(a.diffPts).toBe(20);
    expect(a.ci90[0]).toBeGreaterThan(5.2);
    expect(a.ci90[1]).toBeLessThan(33.4);
    expect(a.status).toBe('plain_better');
  });
});
