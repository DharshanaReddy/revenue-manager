import { randomUUID } from 'node:crypto';
import { and, eq, isNotNull } from 'drizzle-orm';
import { PRODUCT } from '@stowly/config';
import { chat, s } from '@stowly/db';
import { BUTTON, CONFIRM_TTL_MS, createSignedLink, handleMessage, normalizeAddress, peekSignedLink, REPLY_TTL_MS, type Deps, type Part } from '@stowly/conversation';

export interface EmailOut { to: string; from: string; replyTo: string; subject: string; html: string; text: string }
/** Inbound mail after the provider has parsed it. The provider's own webhook format is mapped to this by its adapter. */
export interface EmailIn { messageId: string; from: string; to: string[]; subject: string; text: string }
export interface EmailProvider { send(m: EmailOut): Promise<{ providerMessageId: string }> }

/** Local capture inbox: everything "sent" lands in `sent`. */
export class FakeEmail implements EmailProvider {
  readonly sent: EmailOut[] = [];
  failNext = 0;
  async send(m: EmailOut) {
    if (this.failNext > 0) { this.failNext--; throw new Error('provider unavailable'); }
    this.sent.push(m);
    return { providerMessageId: randomUUID() };
  }
}

/**
 * Removes quoted history and signatures so only the new reply is parsed.
 * Handles the common forms: "On … wrote:", "-----Original Message-----", Outlook header blocks, "> " quotes,
 * the "-- " signature delimiter, and phone sign-offs.
 */
export function stripReply(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!, t = l.trim(), next = (lines[i + 1] ?? '').trim();
    if (/^On\b/i.test(t) && (/wrote:$/i.test(t) || /wrote:$/i.test(next))) break;
    if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(t) || /^_{10,}$/.test(t)) break;
    if (/^From:\s/i.test(t) && /^(Sent|Date|To):\s/i.test(next)) break;
    if (t === '--' || l === '-- ' || /^Sent from my\b/i.test(t) || /^Get Outlook for\b/i.test(t)) break;
    if (/^>/.test(t)) continue;
    out.push(l);
  }
  return out.join('\n').trim();
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Simple HTML with links in place of buttons. Every button link is signed, single-use and tied to this user. */
export async function renderEmail(parts: Part[], link: (payload: string) => Promise<string>, baseUrl: string): Promise<{ html: string; text: string }> {
  const h: string[] = [], t: string[] = [];
  const chips = parts.filter(p => p.type === 'activity');
  if (chips.length) {
    const line = `${chips.map(c => `${c.label} (${c.scope})`).join(', ')} ✓`;
    h.push(`<p style="color:#6b7280;font-size:13px;margin:0 0 12px">${esc(line)}</p>`); t.push(line);
  }
  for (const p of parts) {
    switch (p.type) {
      case 'activity': break;
      case 'text': case 'followup': h.push(`<p style="margin:0 0 12px">${esc(p.text).replace(/\n/g, '<br>')}</p>`); t.push(p.text); break;
      case 'label': h.push(`<p style="display:inline-block;background:#f3f4f6;border-radius:999px;padding:2px 10px;font-size:12px">${esc(p.text)}</p>`); t.push(`[${p.text}]`); break;
      case 'result': h.push(`<p style="margin:0 0 6px">✓ ${esc(p.label)}</p>`); t.push(`✓ ${p.label}`); break;
      case 'link': h.push(`<p><a href="${esc(baseUrl + p.path)}">${esc(p.label)}</a></p>`); t.push(`${p.label}: ${baseUrl}${p.path}`); break;
      case 'card': {
        const buttons = p.state === 'open' ? await Promise.all(p.buttons.map(async b => ({ ...b, url: await link(b.payload) }))) : [];
        h.push(`<div style="border:1px solid #d1d5db;border-radius:12px;padding:16px;margin:0 0 12px"><p style="font-weight:600;margin:0 0 8px">${esc(p.title)}</p>`
          + (p.lines.length ? `<ul style="margin:0 0 12px;padding-left:18px">${p.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : '')
          + buttons.map(b => `<a href="${esc(b.url)}" style="display:inline-block;margin-right:8px;padding:8px 14px;border-radius:8px;border:1px solid #111827;color:#111827;text-decoration:none">${esc(b.label)}</a>`).join('')
          + '</div>');
        t.push([p.title, ...p.lines.map(l => `• ${l}`), ...buttons.map(b => `${b.label}: ${b.url}`)].join('\n'));
      }
    }
  }
  h.push(`<p style="color:#6b7280;font-size:12px;margin-top:20px">You can also reply to this email, for example "approve all" or "stop".</p>`);
  return { html: `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#111827;max-width:560px">${h.join('')}</div>`, text: t.join('\n\n') };
}

export class EmailChannel {
  constructor(private readonly p: EmailProvider, private readonly o: { from: string; replyDomain: string; baseUrl: string }) {}

  /** Sends parts as an email whose reply address is signed for this user and organization. */
  async send(d: Pick<Deps, 'db' | 'now'>, to: { userId: string; orgId: string; address: string }, subject: string, parts: Part[]): Promise<void> {
    const now = d.now();
    const replyToken = await createSignedLink(d.db, { userId: to.userId, orgId: to.orgId, payload: '', purpose: 'reply', ttlMs: REPLY_TTL_MS, now });
    const link = async (payload: string) => `${this.o.baseUrl}/l/${await createSignedLink(d.db, { userId: to.userId, orgId: to.orgId, payload, ttlMs: payload === BUTTON.confirm || payload === BUTTON.cancel ? CONFIRM_TTL_MS : undefined, now })}`;
    const body = await renderEmail(parts, link, this.o.baseUrl);
    await this.p.send({ to: to.address, from: `${PRODUCT.aiName} <${this.o.from}>`, replyTo: `reply+${replyToken}@${this.o.replyDomain}`, subject, ...body });
  }

  /**
   * A reply is accepted only when it is addressed to a valid signed reply address AND comes from an address
   * this user has verified for this organization. From headers can be forged, so the second check alone is not enough.
   */
  async receive(d: Deps, m: EmailIn): Promise<{ status: 'ok' | 'duplicate' | 'refused' }> {
    const now = d.now();
    const token = m.to.map(a => new RegExp(`^reply\\+([a-z2-7]{26})@${this.o.replyDomain.replace(/\./g, '\\.')}$`, 'i').exec(a.trim())?.[1]?.toLowerCase()).find(Boolean);
    const l = token ? await peekSignedLink(d.db, token, now, 'reply') : null;
    const from = normalizeAddress('email', /<([^>]+)>/.exec(m.from)?.[1] ?? m.from);
    let ok = false;
    if (l) {
      const ids = await d.db.select().from(chat.channelIdentity).where(and(eq(chat.channelIdentity.channel, 'email'), eq(chat.channelIdentity.address, from), eq(chat.channelIdentity.userId, l.userId), eq(chat.channelIdentity.memberOrgId, l.orgId), isNotNull(chat.channelIdentity.verifiedAt)));
      const [u] = await d.db.select().from(s.appUser).where(eq(s.appUser.id, l.userId));
      ok = ids.length > 0 || (!!u && u.emailVerified && normalizeAddress('email', u.email) === from);
    }
    if (!l || !ok) {
      // Logged, not answered: From can be forged, so replying would send mail to people who never wrote.
      const [first] = await d.db.insert(chat.inboundReceipt).values({ channel: 'email', providerMessageId: m.messageId }).onConflictDoNothing().returning();
      d.log?.('inbound.refused', { channel: 'email', reason: l ? 'sender_mismatch' : 'bad_reply_address' });
      return { status: first ? 'refused' : 'duplicate' };
    }
    const text = stripReply(m.text).slice(0, 2000);
    const r = await handleMessage(d, { channel: 'email', sender: { kind: 'session', userId: l.userId, orgId: l.orgId }, text, providerMessageId: m.messageId });
    if (r.status === 'duplicate') return { status: 'duplicate' };
    await this.send(d, { userId: l.userId, orgId: l.orgId, address: from }, /^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`, r.parts);
    return { status: 'ok' };
  }
}
