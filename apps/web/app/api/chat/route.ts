import { withOrg } from '@stowly/db';
import { handleMessage } from '@stowly/conversation';
import { app } from '@/lib/server.ts';
import { viewer } from '@/lib/session.ts';
import { loadThread } from '@/lib/thread.ts';
import { limits } from '@/lib/limits.ts';

export const dynamic = 'force-dynamic';

async function member() {
  const v = await viewer();
  const m = v?.twoFactor ? v.memberships[0] : undefined;
  return v && m ? { userId: v.userId, orgId: m.orgId } : null;
}

/** The owner's thread, for the first load and for polling so a decision made elsewhere shows up here. */
export async function GET() {
  const m = await member();
  if (!m) return Response.json({ error: 'signed_out' }, { status: 401 });
  const { db } = await app();
  const messages = await withOrg(db, m.orgId, o => loadThread({ o, actor: { kind: 'user', userId: m.userId }, now: new Date() }, m.userId));
  return Response.json({ messages }, { headers: { 'cache-control': 'no-store' } });
}

/**
 * Sends one message and streams the reply as newline-delimited JSON:
 * a "start" line as each real check begins, a "chip" line when it finishes, then the full reply.
 * The client's message ID makes a double-submit run once.
 */
export async function POST(req: Request) {
  const a = await app();
  if (req.headers.get('origin') !== new URL(a.baseUrl).origin) return Response.json({ error: 'bad_origin' }, { status: 403 });
  const m = await member();
  if (!m) return Response.json({ error: 'signed_out' }, { status: 401 });
  if (!limits().chat.take(m.userId)) return Response.json({ error: 'slow_down' }, { status: 429 });
  const body = await req.json().catch(() => null) as { text?: unknown; id?: unknown } | null;
  const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 2000) : '';
  const id = typeof body?.id === 'string' && /^[\w-]{8,64}$/.test(body.id) ? body.id : null;
  if (!text || !id) return Response.json({ error: 'bad_request' }, { status: 400 });

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctrl) {
      const send = (o: unknown) => ctrl.enqueue(enc.encode(JSON.stringify(o) + '\n'));
      try {
        const r = await handleMessage({ ...a.deps(), live: { onStart: label => send({ t: 'start', label }), onDone: part => send({ t: 'chip', part }) } },
          { channel: 'in_app', sender: { kind: 'session', userId: m.userId, orgId: m.orgId }, text, providerMessageId: `web:${m.userId}:${id}` });
        send({ t: 'done', status: r.status, parts: r.parts });
      } catch (e) {
        a.log.error('chat.failed', e, { orgId: m.orgId, userId: m.userId });
        send({ t: 'error', message: 'Something went wrong on our side. Check the plan before trying again.' });
      }
      ctrl.close();
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
}
