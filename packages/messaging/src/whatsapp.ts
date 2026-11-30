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
/** What we receive, after the provider has checked the signature and parsed its own payload. */
export interface WaInbound { id: string; from: string; text: string; at: Date }

export interface WhatsAppProvider {
  /** Checks the webhook signature over the exact raw body. Must be constant-time. */
  verify(rawBody: string, headers: Record<string, string | undefined>): boolean;
  parse(rawBody: string): WaInbound[];
  send(m: WaOutbound): Promise<{ providerMessageId: string }>;
}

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
  constructor(private readonly p: WhatsAppProvider, private readonly baseUrl: string) {}

  /** Webhook entry point. Returns the HTTP status to answer with. Replies go out inside the 24-hour window the owner just opened. */
  async receive(d: Deps, rawBody: string, headers: Record<string, string | undefined>): Promise<{ status: number; handled: number }> {
    if (!this.p.verify(rawBody, headers)) { d.log?.('whatsapp.bad_signature', {}); return { status: 401, handled: 0 }; }
    let msgs: WaInbound[];
    try { msgs = this.p.parse(rawBody); } catch { return { status: 400, handled: 0 }; }
    let handled = 0;
    for (const m of msgs) {
      const address = normalizeAddress('whatsapp', m.from);
      const r = await handleMessage(d, { channel: 'whatsapp', sender: { kind: 'address', channel: 'whatsapp', address }, text: m.text, providerMessageId: m.id });
      if (r.status === 'duplicate') continue;
      handled++;
      for (const out of renderWhatsApp(r.parts, address, this.baseUrl)) await this.p.send(out);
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

/**
 * Local stand-in for a WhatsApp provider. Signs and verifies with HMAC-SHA256 over the raw body,
 * in a `sha256=<hex>` header; confirm the real provider's header name and scheme from its docs before going live.
 * The inbound JSON shape here is our own, not any vendor's.
 */
export class FakeWhatsApp implements WhatsAppProvider {
  readonly sent: WaOutbound[] = [];
  failNext = 0;
  constructor(private readonly secret = 'test-secret') {}
  static readonly HEADER = 'x-signature-256';
  sign(raw: string): string { return 'sha256=' + createHmac('sha256', this.secret).update(raw).digest('hex'); }
  verify(raw: string, h: Record<string, string | undefined>): boolean {
    const got = h[FakeWhatsApp.HEADER] ?? '';
    const want = this.sign(raw);
    return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
  }
  parse(raw: string): WaInbound[] {
    const j = JSON.parse(raw) as { messages?: { id: string; from: string; text?: string; button?: string; at: string }[] };
    return (j.messages ?? []).map(m => ({ id: m.id, from: m.from, text: m.button ?? m.text ?? '', at: new Date(m.at) }));
  }
  async send(m: WaOutbound): Promise<{ providerMessageId: string }> {
    if (this.failNext > 0) { this.failNext--; throw new Error('provider unavailable'); }
    this.sent.push(m);
    return { providerMessageId: randomUUID() };
  }
  /** Builds a signed webhook delivery, as the platform would. */
  inbound(msgs: { id?: string; from: string; text?: string; button?: string; at?: Date }[]): { raw: string; headers: Record<string, string> } {
    const raw = JSON.stringify({ messages: msgs.map(m => ({ id: m.id ?? randomUUID(), from: m.from, text: m.text, button: m.button, at: (m.at ?? new Date()).toISOString() })) });
    return { raw, headers: { [FakeWhatsApp.HEADER]: this.sign(raw) } };
  }
}
