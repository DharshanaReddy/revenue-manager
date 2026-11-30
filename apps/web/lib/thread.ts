import { asc, eq, inArray } from 'drizzle-orm';
import { chat } from '@stowly/db';
import type { Part } from '@stowly/conversation';
import type { Ctx } from '@stowly/workflows';

export interface ThreadMessage { id: string; role: 'owner' | 'ai'; channel: string; parts: Part[]; at: string; locked: boolean }

/**
 * The owner's one thread across every channel, with each card's real state:
 * confirmation cards follow their pending confirmation; other cards accept taps only in the latest reply.
 */
export async function loadThread(c: Ctx, userId: string, limit = 200): Promise<ThreadMessage[]> {
  const [conv] = await c.o.tx.select().from(chat.conversation).where(eq(chat.conversation.userId, userId));
  if (!conv) return [];
  const rows = (await c.o.tx.select().from(chat.chatMessage).where(eq(chat.chatMessage.conversationId, conv.id)).orderBy(asc(chat.chatMessage.createdAt))).slice(-limit);
  const ids = rows.flatMap(r => (r.parts as Part[]).flatMap(p => (p.type === 'card' && p.confirmationId ? [p.confirmationId] : [])));
  const pend = new Map(ids.length ? (await c.o.tx.select().from(chat.pendingConfirmation).where(inArray(chat.pendingConfirmation.id, ids))).map(p => [p.id, p]) : []);
  const lastAi = rows.findLast(r => r.role === 'ai')?.id;
  return rows.map(r => {
    const parts = (r.parts as Part[]).map(p => {
      if (p.type !== 'card' || !p.confirmationId) return p;
      const x = pend.get(p.confirmationId);
      const state = !x ? 'expired' : !x.usedAt ? (x.expiresAt > c.now ? 'open' : 'expired') : x.outcome === 'cancelled' ? 'cancelled' : x.outcome ? 'expired' : 'confirmed';
      return { ...p, state } as Part;
    });
    // "Reply YES to confirm" only makes sense while the card is still open.
    const decided = parts.some(p => p.type === 'card' && p.confirmationId && p.state !== 'open');
    return { id: r.id, role: r.role, channel: r.channel, at: r.createdAt.toISOString(), locked: r.id !== lastAi, parts: decided ? parts.filter(p => p.type !== 'label') : parts };
  });
}
