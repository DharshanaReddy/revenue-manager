/** Writes docs/events.md from the schemas in src/schemas.ts. Run: npm run docs:events */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { INCOMING, InboundEnvelope, OUTGOING } from '../src/schemas.ts';

const json = (s: z.ZodType) => '```json\n' + JSON.stringify(z.toJSONSchema(s), null, 2) + '\n```';
const out: string[] = [];
out.push(`# Stowly events

Partners can receive Stowly's events (outgoing webhooks) and send events to Stowly (incoming webhooks).
This file is generated from the code's own schemas by \`npm run docs:events\`; do not edit it by hand.

## Rules for everyone

- **Privacy:** payloads carry IDs, unit labels and amounts. Never tenant names, emails, phone numbers or addresses.
- **Amounts** are integers in minor units (pence, cents). \`currency\` is an ISO 4217 code.
- **IDs** like \`tenantId\`, \`leaseId\` and \`unitId\` are the operator's own IDs from their storage software.
- **Versions:** each event type has a \`version\`. Fields may be added within a version; anything that would break a receiver gets a new version.

## Signatures (both directions)

Every request carries a header:

    stowly-signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw request body>">

using the shared secret for that connection. To verify: recompute the HMAC over the exact raw body, compare in constant time,
and reject anything whose \`t\` is more than 300 seconds from now (this stops replays).

## Receiving Stowly's events (outgoing webhooks)

The owner adds a connection in Settings → Connections: a name, an \`https://\` address on the public internet, and the events to send.
The signing secret is shown once. Stowly then POSTs JSON:

\`\`\`json
{ "id": "…", "type": "revenue.increase_notice_sent", "version": 1, "occurredAt": "2026-06-16T08:30:00.000Z", "account": "<organization id>", "data": { … } }
\`\`\`

Headers also include \`stowly-event-id\` and \`stowly-event-type\`. Reply with any 2xx within 10 seconds.
Anything else is retried after 1 minute, 5 minutes, 30 minutes, then 2, 6, 12 and 24 hours; after that the delivery is marked failed
and the owner can retry it. Deliveries can arrive more than once or out of order: use \`id\` to ignore repeats.
Redirects are not followed.
`);
for (const [type, def] of Object.entries(OUTGOING)) out.push(`### \`${type}\` (version ${def.version})\n\n${def.description}\n\n${json(def.schema)}\n`);
out.push(`## Sending events to Stowly (incoming webhooks)

The owner creates an incoming secret in Settings → Connections (shown once) and gives you the address:

    POST https://<app address>/api/events/in/<organization id>

Body (max 64 KB), signed as above:

${json(InboundEnvelope)}

\`id\` is your event's unique ID: sending the same \`id\` again is safe and does nothing. Responses: \`202\` accepted, \`200\` duplicate,
\`400\` invalid (the body says why), \`401\` bad or missing signature, \`413\` too large, \`429\` slow down.
`);
for (const [type, def] of Object.entries(INCOMING)) out.push(`### \`${type}\`\n\n${def.description}\n\n${json(def.schema)}\n`);
out.push(`## What tenant events do

- **Increases not yet noticed** for that tenant are dropped, with the reason shown to the owner.
- **Increases already noticed** are flagged to the owner, who chooses to undo (the tenant gets a correction letter) or keep. Nothing changes without a person deciding.
- For 90 days, plans treat the tenant as behind on payments (left out) or, after a move-out request or complaint, as high risk.
`);
writeFileSync(join(import.meta.dirname, '..', '..', '..', 'docs', 'events.md'), out.join('\n'));
console.log('Wrote docs/events.md');
