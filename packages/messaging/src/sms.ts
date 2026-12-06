import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { chat } from '@stowly/db';
import { handleMessage, normalizeAddress, type Deps, type Part } from '@stowly/conversation';

/** What we send and receive. A real provider maps these to its own API; nothing here assumes a vendor's field names. */
export interface SmsOutbound { to: string; body: string }
export interface SmsInbound { id: string; from: string; text: string; at: Date }
export interface SmsProvider {
  /** Checks the webhook signature over the exact raw body. Must be constant-time. */
  verify(rawBody: string, headers: Record<string, string | undefined>): boolean;
  parse(rawBody: string): SmsInbound[];
  send(m: SmsOutbound): Promise<{ providerMessageId: string }>;
}

/** Long texts are split into parts by the network and cost more; past this, the rest is a link to the app. */
export const MAX_SMS = 640;
/**
 * Words that mean "stop texting me" on SMS. Networks and providers treat these as an opt-out, so here they only
 * stop texts to that number. They never pause pricing: over SMS the owner texts PAUSE for that.
 */
export const OPT_OUT = /^(stop|stopall|unsubscribe|cancel|end|quit)$/i;

/**
 * Plain text only: activity becomes one status line, a card lists its lines and the words to reply with
 * (button labels are exact commands), and links become URLs. Clipped with a link to the full message in the app.
 */
export function renderSms(parts: Part[], baseUrl: string): string {
  const out: string[] = [];
  // When the message already says what to reply, the card doesn't repeat it.
  const says = parts.some(p => (p.type === 'followup' || p.type === 'text' || p.type === 'label') && /\breply\b/i.test(p.text));
  const chips = parts.filter(p => p.type === 'activity');
  if (chips.length) out.push(`${chips.map(c => c.label).join(', ')} ✓`);
  for (const p of parts) {
    switch (p.type) {
      case 'activity': break;
      case 'text': case 'followup': out.push(p.text); break;
      case 'label': out.push(p.text); break;
      case 'result': out.push(`✓ ${p.label}`); break;
      case 'link': out.push(`${p.label}: ${baseUrl}${p.path}`); break;
      case 'card': {
        out.push([p.title, ...p.lines.map(l => `- ${l}`)].join('\n'));
        if (p.state === 'open' && p.buttons.length && !says) out.push(`Reply ${p.buttons.map(b => b.payload).join(', ').replace(/, ([^,]*)$/, ' or $1')}.`);
      }
    }
  }
  const body = out.join('\n\n');
  if (body.length <= MAX_SMS) return body;
  const more = `\n\nMore: ${baseUrl}/chat`;
  return body.slice(0, MAX_SMS - more.length - 1) + '…' + more;
}

export class SmsChannel {
  constructor(private readonly p: SmsProvider, private readonly baseUrl: string) {}

  /** Webhook entry point. Returns the HTTP status to answer with. */
  async receive(d: Deps, rawBody: string, headers: Record<string, string | undefined>): Promise<{ status: number; handled: number }> {
    if (!this.p.verify(rawBody, headers)) { d.log?.('sms.bad_signature', {}); return { status: 401, handled: 0 }; }
    let msgs: SmsInbound[];
    try { msgs = this.p.parse(rawBody); } catch { return { status: 400, handled: 0 }; }
    let handled = 0;
    for (const m of msgs) {
      const address = normalizeAddress('sms', m.from);
      if (OPT_OUT.test(m.text.trim())) {
        // The number is unlinked everywhere; linking it again in settings turns texts back on.
        await d.db.update(chat.channelIdentity).set({ verifiedAt: null }).where(and(eq(chat.channelIdentity.channel, 'sms'), eq(chat.channelIdentity.address, address)));
        d.log?.('sms.opted_out', {});
        handled++;
        continue;
      }
      // Over SMS, PAUSE means what STOP means elsewhere.
      const text = /^pause$/i.test(m.text.trim()) ? 'pause' : m.text;
      const r = await handleMessage(d, { channel: 'sms', sender: { kind: 'address', channel: 'sms', address }, text, providerMessageId: m.id });
      if (r.status === 'duplicate') continue;
      handled++;
      // Texts cost money and could reach someone who just opted out: an unknown number gets no reply.
      if (r.status === 'refused') continue;
      await this.p.send({ to: address, body: smsSafe(renderSms(r.parts, this.baseUrl)) });
    }
    return { status: 200, handled };
  }
  async sendParts(to: string, parts: Part[]): Promise<void> { await this.p.send({ to, body: smsSafe(renderSms(parts, this.baseUrl)) }); }
  /** The one-time code for linking a number. */
  async sendLinkCode(to: string, code: string): Promise<void> { await this.p.send({ to: normalizeAddress('sms', to), body: `Your code is ${code}. It expires in 10 minutes.` }); }
}
/** "Reply STOP" in a message would opt the owner out of texts; the chat's own help says PAUSE over SMS. */
const smsSafe = (body: string) => body.replace(/\bor STOP\b/g, 'or PAUSE').replace(/\bSTOP\b/g, 'PAUSE');

/**
 * Local stand-in for an SMS provider. Signs and verifies with HMAC-SHA256 over the raw body in a
 * `sha256=<hex>` header; confirm the real provider's scheme from its docs before going live.
 * The inbound JSON shape here is our own, not any vendor's.
 */
export class FakeSms implements SmsProvider {
  readonly sent: SmsOutbound[] = [];
  failNext = 0;
  constructor(private readonly secret = 'test-secret') {}
  static readonly HEADER = 'x-signature-256';
  sign(raw: string): string { return 'sha256=' + createHmac('sha256', this.secret).update(raw).digest('hex'); }
  verify(raw: string, h: Record<string, string | undefined>): boolean {
    const got = h[FakeSms.HEADER] ?? '', want = this.sign(raw);
    return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
  }
  parse(raw: string): SmsInbound[] {
    const j = JSON.parse(raw) as { messages?: { id: string; from: string; text: string; at: string }[] };
    return (j.messages ?? []).map(m => ({ id: m.id, from: m.from, text: m.text, at: new Date(m.at) }));
  }
  async send(m: SmsOutbound): Promise<{ providerMessageId: string }> {
    if (this.failNext > 0) { this.failNext--; throw new Error('provider unavailable'); }
    this.sent.push(m);
    return { providerMessageId: randomUUID() };
  }
  inbound(msgs: { id?: string; from: string; text: string; at?: Date }[]): { raw: string; headers: Record<string, string> } {
    const raw = JSON.stringify({ messages: msgs.map(m => ({ id: m.id ?? randomUUID(), from: m.from, text: m.text, at: (m.at ?? new Date()).toISOString() })) });
    return { raw, headers: { [FakeSms.HEADER]: this.sign(raw) } };
  }
}
