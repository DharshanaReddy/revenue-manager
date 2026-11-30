import { AnthropicLlm, loadPrompt, redact } from '@stowly/assistant';
import { IntentEnvelope, parseCommand } from '../src/actions.ts';
import { FIXTURES, sameAction } from './fixtures.ts';

/**
 * Intent eval. Without --live it scores only the exact-command parser (free, runs in CI).
 * With --live it also calls Claude for every other message: this costs money, so run it on purpose.
 */
const live = process.argv.includes('--live');
const llm = live ? new AnthropicLlm() : null;
let right = 0, det = 0, detRight = 0, llmCount = 0;
const rows: string[] = [];
for (const f of FIXTURES) {
  let got = parseCommand(f.text);
  if (f.det) { det++; if (got && sameAction(got, f.want)) detRight++; }
  if (!got && llm) {
    llmCount++;
    try { got = (await llm.json({ system: loadPrompt('intent').text, user: `Owner message:\n${redact(f.text, { names: [], emails: [] })}\n\nContext: Current plan: 38 increases waiting.`, schema: IntentEnvelope })).action; } catch { got = { type: 'unknown' }; }
  }
  const ok = !!got && sameAction(got, f.want);
  if (ok) right++;
  rows.push(`${ok ? 'PASS' : got ? 'FAIL' : 'SKIP'}  ${f.text}  ->  ${got ? JSON.stringify(got) : '(needs LLM)'}`);
}
console.log(rows.join('\n'));
console.log(`\nExact-command parser: ${detRight}/${det} of the messages it must handle.`);
console.log(live ? `Overall with Claude: ${right}/${FIXTURES.length} (${llmCount} sent to the LLM).` : `Overall without the LLM: ${right}/${FIXTURES.length}. Run with --live to score the rest (calls the API).`);
if (detRight !== det) process.exit(1);
