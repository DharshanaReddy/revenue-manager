import { describe, expect, it } from 'vitest';
import { FakeLlm, noLlm, suggestValueWording } from '../src/index.ts';

describe('value point suggestions', () => {
  const facts = ['cctv 24/7', 'onsite manager weekdays', 'free parking'];
  it('keeps a rewording that only uses the owner\'s words, and drops any that adds a feature', async () => {
    const llm = new FakeLlm(() => ({ suggestions: ['24/7 CCTV', 'Onsite manager on weekdays, plus climate control', 'Free secure parking'] }));
    expect(await suggestValueWording(llm, facts)).toEqual([
      { fact: 'cctv 24/7', suggestion: '24/7 CCTV', source: 'llm' },
      { fact: 'onsite manager weekdays', suggestion: 'onsite manager weekdays', source: 'unchanged' },
      { fact: 'free parking', suggestion: 'free parking', source: 'unchanged' },
    ]);
  });
  it('a wrong count or no LLM gives the facts back unchanged', async () => {
    expect((await suggestValueWording(new FakeLlm(() => ({ suggestions: ['24/7 CCTV'] })), facts)).every(s => s.source === 'unchanged')).toBe(true);
    expect((await suggestValueWording(noLlm, facts)).map(s => s.suggestion)).toEqual(facts);
  });
});
