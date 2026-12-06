import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { WHATSAPP_TEMPLATES, type TemplateKey } from '@stowly/config';
import { chat, type OrgDb } from '@stowly/db';
import { handleMessage, normalizeAddress, type Deps, type Part } from '@stowly/conversation';

/** What we send. A real provider maps these to its own API; nothing here assumes a vendor's field names. */
export type WaOutbound =
  | { to: string; kind: 'text'; body: string }
  | { to: string; kind: 'buttons'; body: string; buttons: { id: string; title: string }[] }
  | { to: string; kind: 'template'; template: TemplateKey; name: string; language: string; params: string[] };
/** What we receive, after the provider has checked the signature and parsed its own payload. A voice note has `audio` and empty text. */
export interface WaInbound { id: string; from: string; text: string; at: Date; audio?: { mediaId: string; mimeType: string; seconds: number | null } }

export interface WhatsAppProvider {
  /** Checks the webhook signature over the exact raw body. Must be constant-time. */
  verify(rawBody: string, headers: Record<string, string | undefined>): boolean;
  parse(rawBody: string): WaInbound[];
  send(m: WaOutbound): Promise<{ providerMessageId: string }>;
  /** Downloads a voice note's audio. Optional: without it, voice notes get a "please type" reply. */
  media?(mediaId: string): Promise<Uint8Array>;
}

/**
 * Speech to text (D44). No provider is chosen yet; without one, nothing is transcribed. The text that comes back
 * goes through the same parser and confirmations as typed text, so a misheard word can't change anything unconfirmed.
 */
export interface Transcriber {
  transcribe(audio: Uint8Array, mimeType: string): Promise<{ text: string }>;
}
/** Longer voice notes are refused rather than transcribed, to bound cost. */
export const MAX_VOICE_SECONDS = 120;
const TYPE_IT = "I can't listen to voice notes yet. Please type your message.";

export const WINDOW_MS = 24 * 3_600_000;
/** Limits the platform documents for reply buttons; kept conservative. */
export const MAX_BUTTONS = 3, MAX_BUTTON_TITLE = 20, MAX_INTERACTIVE_BODY = 1024, MAX_TEXT = 4096;

const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + '…');

/**
 * Renders typed parts natively: activity chips become one status line, a card becomes a reply-button
 * message, results become a short confirmation. Links become plain URLs.
 */
export function renderWhatsApp(parts: Part[], to: string, baseUrl: string): WaOutbound[] {
  const out: WaOutbound[] = [];
  const chips = parts.filter(p => p.type === 'activity');
  let buf: string[] = chips.length ? [`${chips.map(c => `${c.label} (${c.scope})`).join(', ')} ✓`] : [];
  const flush = () => { if (buf.length) out.push({ to, kind: 'text', body: clip(buf.join('\n\n'), MAX_TEXT) }); buf = []; };
  for (const p of parts) {
    switch (p.type) {
      case 'activity': break;
      case 'text': case 'followup': buf.push(p.text); break;
      case 'label': buf.push(`_${p.text}_`); break;
      case 'result': buf.push(`✓ ${p.label}`); break;
      case 'link': buf.push(`${p.label}: ${baseUrl}${p.path}`); break;
      case 'card': {
        const body = [...buf, `*${p.title}*`, ...p.lines.map(l => `• ${l}`)].join('\n');
        buf = [];
        if (p.state === 'open' && p.buttons.length) out.push({ to, kind: 'buttons', body: clip(body, MAX_INTERACTIVE_BODY), buttons: p.buttons.slice(0, MAX_BUTTONS).map(b => ({ id: b.payload, title: clip(b.label, MAX_BUTTON_TITLE) })) });
        else out.push({ to, kind: 'text', body: clip(body, MAX_TEXT) });
      }
    }
  }
  // Text after the last button message (such as "Reply YES to confirm") belongs in it, so the buttons come last.
  const last = out.at(-1);
  if (last?.kind === 'buttons' && buf.length) { last.body = clip([last.body, ...buf].join('\n\n'), MAX_INTERACTIVE_BODY); buf = []; }
  flush();
  return out;
}

/** True if the owner wrote to us on WhatsApp in the last 24 hours, so free-form messages are allowed. */
export async function inWindow(o: OrgDb, userId: string, now: Date): Promise<boolean> {
  const [conv] = await o.tx.select().from(chat.conversation).where(eq(chat.conversation.userId, userId));
  if (!conv) return false;
  const [last] = await o.tx.select().from(chat.chatMessage).where(and(eq(chat.chatMessage.conversationId, conv.id), eq(chat.chatMessage.role, 'owner'), eq(chat.chatMessage.channel, 'whatsapp'))).orderBy(desc(chat.chatMessage.createdAt)).limit(1);
  return !!last && now.getTime() - last.createdAt.getTime() < WINDOW_MS;
}
export function template(key: TemplateKey, to: string, params: string[]): WaOutbound {
  const t = WHATSAPP_TEMPLATES[key];
  const need = (t.body.match(/\{\{\d+\}\}/g) ?? []).length;
  if (params.length !== need) throw new Error(`Template ${key} needs ${need} values, got ${params.length}`);
  return { to, kind: 'template', template: key, name: t.name, language: t.language, params: params.map(p => clip(p, 200)) };
}

export class WhatsAppChannel {
  constructor(private readonly p: WhatsAppProvider, private readonly baseUrl: string, private readonly transcriber: Transcriber | null = null) {}

  /** The text a message stands for: typed text, or a voice note's transcript. Null with a reply when it can't be read. */
  private async textOf(d: Deps, m: WaInbound): Promise<{ text: string; heard: boolean } | { reply: string }> {
    if (!m.audio) return { text: m.text, heard: false };
    if (!this.transcriber || !this.p.media) return { reply: TYPE_IT };
    if (m.audio.seconds !== null && m.audio.seconds > MAX_VOICE_SECONDS) return { reply: `That voice note is over ${MAX_VOICE_SECONDS / 60} minutes. Please send a shorter one, or type your message.` };
    try {
      const t = (await this.transcriber.transcribe(await this.p.media(m.audio.mediaId), m.audio.mimeType)).text.trim();
      return t ? { text: t, heard: true } : { reply: "I couldn't make out that voice note. Please try again, or type your message." };
    } catch (e) {
      d.log?.('whatsapp.transcribe_failed', { error: e instanceof Error ? e.name : 'Error' });
      return { reply: "I couldn't make out that voice note. Please try again, or type your message." };
    }
  }

  /** Webhook entry point. Returns the HTTP status to answer with. Replies go out inside the 24-hour window the owner just opened. */
  async receive(d: Deps, rawBody: string, headers: Record<string, string | undefined>): Promise<{ status: number; handled: number }> {
    if (!this.p.verify(rawBody, headers)) { d.log?.('whatsapp.bad_signature', {}); return { status: 401, handled: 0 }; }
    let msgs: WaInbound[];
    try { msgs = this.p.parse(rawBody); } catch { return { status: 400, handled: 0 }; }
    let handled = 0;
    for (const m of msgs) {
      const address = normalizeAddress('whatsapp', m.from);
      const t = await this.textOf(d, m);
      if ('reply' in t) {
        // Only to a linked number: anyone else gets nothing from a voice note.
        if (await linked(d, address)) await this.p.send({ to: address, kind: 'text', body: t.reply });
        handled++;
        continue;
      }
      const r = await handleMessage(d, { channel: 'whatsapp', sender: { kind: 'address', channel: 'whatsapp', address }, text: t.text, providerMessageId: m.id });
      if (r.status === 'duplicate') continue;
      handled++;
      // Show what was heard first, so the owner can see a mistake before saying YES to anything.
      const parts: Part[] = t.heard && r.status === 'ok' ? [{ type: 'label', text: `I heard: "${t.text.slice(0, 300)}"` }, ...r.parts] : r.parts;
      for (const out of renderWhatsApp(parts, address, this.baseUrl)) await this.p.send(out);
    }
    return { status: 200, handled };
  }
  async sendParts(to: string, parts: Part[]): Promise<void> {
    for (const out of renderWhatsApp(parts, to, this.baseUrl)) await this.p.send(out);
  }
  async sendTemplate(to: string, key: TemplateKey, params: string[]): Promise<void> { await this.p.send(template(key, to, params)); }
  /** The one-time code for linking a number. A template, because the number has not written to us yet. */
  async sendLinkCode(to: string, code: string): Promise<void> { await this.sendTemplate(normalizeAddress('whatsapp', to), 'link_code', [code]); }
}

async function linked(d: Deps, address: string): Promise<boolean> {
  const rows = await d.db.select().from(chat.channelIdentity).where(and(eq(chat.channelIdentity.channel, 'whatsapp'), eq(chat.channelIdentity.address, address)));
  return rows.some(r => r.verifiedAt);
}

/**
 * Local stand-in for a WhatsApp provider. Signs and verifies with HMAC-SHA256 over the raw body,
 * in a `sha256=<hex>` header; confirm the real provider's header name and scheme from its docs before going live.
 * The inbound JSON shape here is our own, not any vendor's.
 */
export class FakeWhatsApp implements WhatsAppProvider {
  readonly sent: WaOutbound[] = [];
  /** Voice-note audio by media ID. */
  readonly audio = new Map<string, Uint8Array>();
  failNext = 0;
  constructor(private readonly secret = 'test-secret') {}
  static readonly HEADER = 'x-signature-256';
  async media(id: string): Promise<Uint8Array> { const a = this.audio.get(id); if (!a) throw new Error('no such media'); return a; }
  sign(raw: string): string { return 'sha256=' + createHmac('sha256', this.secret).update(raw).digest('hex'); }
  verify(raw: string, h: Record<string, string | undefined>): boolean {
    const got = h[FakeWhatsApp.HEADER] ?? '';
    const want = this.sign(raw);
    return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
  }
  parse(raw: string): WaInbound[] {
    const j = JSON.parse(raw) as { messages?: { id: string; from: string; text?: string; button?: string; audio?: WaInbound['audio']; at: string }[] };
    return (j.messages ?? []).map(m => ({ id: m.id, from: m.from, text: m.button ?? m.text ?? '', at: new Date(m.at), ...(m.audio ? { audio: m.audio } : {}) }));
  }
  async send(m: WaOutbound): Promise<{ providerMessageId: string }> {
    if (this.failNext > 0) { this.failNext--; throw new Error('provider unavailable'); }
    this.sent.push(m);
    return { providerMessageId: randomUUID() };
  }
  /** Builds a signed webhook delivery, as the platform would. */
  inbound(msgs: { id?: string; from: string; text?: string; button?: string; audio?: WaInbound['audio']; at?: Date }[]): { raw: string; headers: Record<string, string> } {
    const raw = JSON.stringify({ messages: msgs.map(m => ({ id: m.id ?? randomUUID(), from: m.from, text: m.text, button: m.button, audio: m.audio, at: (m.at ?? new Date()).toISOString() })) });
    return { raw, headers: { [FakeWhatsApp.HEADER]: this.sign(raw) } };
  }
}
