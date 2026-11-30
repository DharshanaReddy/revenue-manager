import { app } from '@/lib/server.ts';

const handle = async (req: Request) => (await app()).auth.handler(req);
export { handle as GET, handle as POST };
