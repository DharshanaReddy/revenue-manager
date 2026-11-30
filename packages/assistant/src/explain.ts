import { loadPrompt, LlmUnavailable, type Llm } from './llm.ts';

/** Facts are already formatted by code. No tenant names or contact details ever appear here. */
export interface ExplainFacts { unitLabel: string; currentRent: string; streetRate: string; increase: string; increasePct: string; occupancyPct: string; reasons: string[] }

/** Every number in the output must appear in the input, so the model cannot add or alter a figure. */
export function numbersIn(text: string): string[] {
  return (text.match(/\d+(?:[.,]\d+)*/g) ?? []).map(n => n.replace(/,(?=\d{3}\b)/g, ''));
}
export function onlyKnownNumbers(output: string, input: string): boolean {
  const allowed = new Set(numbersIn(input));
  return numbersIn(output).every(n => allowed.has(n));
}

export interface Explanation { text: string; source: 'llm' | 'template'; promptVersion: string | null }
const MAX_LEN = 320;

/** A recommendation never fails because of the LLM: any problem returns the template. */
export async function explainWithLlm(llm: Llm, facts: ExplainFacts, template: string): Promise<Explanation> {
  const p = loadPrompt('explain');
  const input = JSON.stringify(facts);
  try {
    const text = (await llm.text({ system: p.text, user: input, maxTokens: 300 })).trim();
    if (!text || text.length > MAX_LEN || text.includes('\n\n') || !onlyKnownNumbers(text, input + ' ' + facts.unitLabel)) return { text: template, source: 'template', promptVersion: null };
    return { text, source: 'llm', promptVersion: p.version };
  } catch (e) {
    if (e instanceof LlmUnavailable) return { text: template, source: 'template', promptVersion: null };
    throw e;
  }
}
