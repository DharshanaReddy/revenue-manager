import { z } from 'zod';
import { onlyFromFact } from '@stowly/core';
import { isLlmUnavailable, loadPrompt, type Llm } from './llm.ts';

export interface Suggestion { fact: string; suggestion: string; source: 'llm' | 'unchanged' }
const Out = z.strictObject({ suggestions: z.array(z.string().max(160)).max(4) });

/**
 * Suggests tidier wording for the owner's own facts. A suggestion is kept only if it uses nothing but the words
 * and numbers of its fact; otherwise the fact comes back unchanged. The owner still approves the final text.
 */
export async function suggestValueWording(llm: Llm, facts: string[]): Promise<Suggestion[]> {
  const same = facts.map(fact => ({ fact, suggestion: fact, source: 'unchanged' as const }));
  if (!facts.length) return same;
  try {
    const p = loadPrompt('value-points');
    const r = await llm.json({ system: p.text, user: JSON.stringify({ facts }), schema: Out });
    if (r.suggestions.length !== facts.length) return same;
    return facts.map((fact, i) => {
      const sug = r.suggestions[i]!.trim();
      return sug && sug !== fact && onlyFromFact(fact, sug) ? { fact, suggestion: sug, source: 'llm' as const } : { fact, suggestion: fact, source: 'unchanged' as const };
    });
  } catch (e) {
    if (isLlmUnavailable(e)) return same;
    throw e;
  }
}
