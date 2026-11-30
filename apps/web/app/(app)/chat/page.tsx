import { PRODUCT } from '@stowly/config';
import { getOrg } from '@stowly/workflows';
import { asMember } from '@/lib/session.ts';
import { loadThread } from '@/lib/thread.ts';
import { ChatClient } from './chat-client.tsx';

export const dynamic = 'force-dynamic';

export default async function ChatPage() {
  const { org, thread } = await asMember(async (c, m) => ({ org: await getOrg(c), thread: await loadThread(c, m.userId) }));
  return <ChatClient name={org.aiName} role={PRODUCT.aiRole} business={org.name} initial={thread} />;
}
