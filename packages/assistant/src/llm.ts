import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';

/** Versioned prompt files. The version is stored with every LLM-written output. */
/** Next to this file normally; found from the working directory when a bundler has moved the code. */
function promptsDir(): string {
  try { const p = join(dirname(fileURLToPath(import.meta.url)), '..', 'prompts'); if (existsSync(p)) return p; } catch { /* bundled */ }
  for (let d = process.cwd(), i = 0; i < 8; i++, d = dirname(d)) { const p = join(d, 'packages/assistant/prompts'); if (existsSync(p)) return p; }
  throw new Error('Cannot find the prompt files');
}
export function loadPrompt(name: string): { version: string; text: string } {
  const text = readFileSync(join(promptsDir(), `${name}.md`), 'utf8');
  const version = /^version: (.+)$/m.exec(text)?.[1]?.trim();
  if (!version) throw new Error(`Prompt ${name} has no version line`);
  return { version, text: text.replace(/^---[\s\S]*?---\n/, '') };
}

export class LlmUnavailable extends Error { override name = 'LlmUnavailable'; }
/** Checks by name, not class: bundlers (Next.js) can load two copies of this module, and instanceof fails across copies. */
export const isLlmUnavailable = (e: unknown): e is LlmUnavailable => e instanceof Error && e.name === 'LlmUnavailable';

/** Anything that can turn text into either free text or schema-checked JSON. Tests use a fake. */
export interface Llm {
  text(a: { system: string; user: string; maxTokens?: number }): Promise<string>;
  json<T>(a: { system: string; user: string; schema: z.ZodType<T> }): Promise<T>;
}

export const MODEL = 'claude-opus-5-5';
/**
 * Claude via the official SDK. Low effort: these are short classification and phrasing tasks.
 * The refusal fallback re-runs a declined request on Anthropic's recommended model.
 * Every failure (network, refusal, bad JSON, schema mismatch) becomes LlmUnavailable so callers fall back to code.
 */
export class AnthropicLlm implements Llm {
  private client: Anthropic;
  constructor(client = new Anthropic({ timeout: 20_000, maxRetries: 1 })) { this.client = client; }
  private async call(system: string, user: string, maxTokens: number, schema?: unknown): Promise<string> {
    let res;
    try {
      res = await this.client.beta.messages.create({
        model: MODEL, max_tokens: maxTokens, system, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        output_config: { effort: 'low', ...(schema ? { format: { type: 'json_schema', schema: schema as Record<string, unknown> } } : {}) },
        messages: [{ role: 'user', content: user }],
      });
    } catch (e) {
      throw new LlmUnavailable(e instanceof Anthropic.APIError ? `API ${e.status ?? 'connection'}` : 'request failed');
    }
    if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') throw new LlmUnavailable(res.stop_reason);
    const text = res.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('');
    if (!text) throw new LlmUnavailable('empty');
    return text;
  }
  async text(a: { system: string; user: string; maxTokens?: number }): Promise<string> {
    return this.call(a.system, a.user, a.maxTokens ?? 1024);
  }
  async json<T>(a: { system: string; user: string; schema: z.ZodType<T> }): Promise<T> {
    const raw = await this.call(a.system, a.user, 2048, z.toJSONSchema(a.schema, { target: 'draft-7', io: 'input' }));
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { throw new LlmUnavailable('invalid JSON'); }
    const r = a.schema.safeParse(parsed);
    if (!r.success) throw new LlmUnavailable('schema mismatch');
    return r.data;
  }
}

/** Deterministic stand-in for tests and for running with no API key. */
export class FakeLlm implements Llm {
  calls: { system: string; user: string }[] = [];
  private respond: (user: string, kind: 'text' | 'json') => unknown;
  constructor(respond: (user: string, kind: 'text' | 'json') => unknown) { this.respond = respond; }
  async text(a: { system: string; user: string }) {
    this.calls.push(a);
    const r = this.respond(a.user, 'text');
    if (r instanceof Error) throw r;
    return String(r);
  }
  async json<T>(a: { system: string; user: string; schema: z.ZodType<T> }) {
    this.calls.push(a);
    const r = this.respond(a.user, 'json');
    if (r instanceof Error) throw r;
    const p = a.schema.safeParse(r);
    if (!p.success) throw new LlmUnavailable('schema mismatch');
    return p.data;
  }
}
export const noLlm: Llm = new FakeLlm(() => new LlmUnavailable('disabled'));
