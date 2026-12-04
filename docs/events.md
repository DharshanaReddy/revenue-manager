# Stowly events

Partners can receive Stowly's events (outgoing webhooks) and send events to Stowly (incoming webhooks).
This file is generated from the code's own schemas by `npm run docs:events`; do not edit it by hand.

## Rules for everyone

- **Privacy:** payloads carry IDs, unit labels and amounts. Never tenant names, emails, phone numbers or addresses.
- **Amounts** are integers in minor units (pence, cents). `currency` is an ISO 4217 code.
- **IDs** like `tenantId`, `leaseId` and `unitId` are the operator's own IDs from their storage software.
- **Versions:** each event type has a `version`. Fields may be added within a version; anything that would break a receiver gets a new version.

## Signatures (both directions)

Every request carries a header:

    stowly-signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw request body>">

using the shared secret for that connection. To verify: recompute the HMAC over the exact raw body, compare in constant time,
and reject anything whose `t` is more than 300 seconds from now (this stops replays).

## Receiving Stowly's events (outgoing webhooks)

The owner adds a connection in Settings → Connections: a name, an `https://` address on the public internet, and the events to send.
The signing secret is shown once. Stowly then POSTs JSON:

```json
{ "id": "…", "type": "revenue.increase_notice_sent", "version": 1, "occurredAt": "2026-06-16T08:30:00.000Z", "account": "<organization id>", "data": { … } }
```

Headers also include `stowly-event-id` and `stowly-event-type`. Reply with any 2xx within 10 seconds.
Anything else is retried after 1 minute, 5 minutes, 30 minutes, then 2, 6, 12 and 24 hours; after that the delivery is marked failed
and the owner can retry it. Deliveries can arrive more than once or out of order: use `id` to ignore repeats.
Redirects are not followed.

### `revenue.increase_notice_sent` (version 1)

A tenant was sent a rent increase notice.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "recommendationId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "siteId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "unitId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "unitLabel": {
      "type": "string"
    },
    "leaseId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "tenantId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100,
      "description": "Your tenant ID (from your system)"
    },
    "currentRent": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "newRent": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "currency": {
      "type": "string",
      "minLength": 3,
      "maxLength": 3
    },
    "effectiveDate": {
      "type": "string",
      "format": "date",
      "pattern": "^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))$"
    },
    "riskBand": {
      "type": "string",
      "enum": [
        "low",
        "medium",
        "high"
      ]
    }
  },
  "required": [
    "recommendationId",
    "siteId",
    "unitId",
    "unitLabel",
    "leaseId",
    "tenantId",
    "currentRent",
    "newRent",
    "currency",
    "effectiveDate",
    "riskBand"
  ],
  "additionalProperties": false
}
```

### `revenue.tenant_at_risk_after_increase` (version 1)

A high-risk tenant was sent an increase notice. A good moment for a retention call.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "recommendationId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "siteId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "unitId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "unitLabel": {
      "type": "string"
    },
    "leaseId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "tenantId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "newRent": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "currency": {
      "type": "string",
      "minLength": 3,
      "maxLength": 3
    },
    "effectiveDate": {
      "type": "string",
      "format": "date",
      "pattern": "^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))$"
    },
    "riskScore": {
      "type": "integer",
      "minimum": 0,
      "maximum": 100
    }
  },
  "required": [
    "recommendationId",
    "siteId",
    "unitId",
    "unitLabel",
    "leaseId",
    "tenantId",
    "newRent",
    "currency",
    "effectiveDate",
    "riskScore"
  ],
  "additionalProperties": false
}
```

### `revenue.increase_applied` (version 1)

A new rent took effect.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "recommendationId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "siteId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "unitId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "unitLabel": {
      "type": "string"
    },
    "leaseId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "tenantId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "oldRent": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "newRent": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "currency": {
      "type": "string",
      "minLength": 3,
      "maxLength": 3
    },
    "effectiveDate": {
      "type": "string",
      "format": "date",
      "pattern": "^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))$"
    }
  },
  "required": [
    "recommendationId",
    "siteId",
    "unitId",
    "unitLabel",
    "leaseId",
    "tenantId",
    "oldRent",
    "newRent",
    "currency",
    "effectiveDate"
  ],
  "additionalProperties": false
}
```

### `revenue.increase_reverted` (version 1)

An increase was undone (cancelled, corrected, or the old rent restored).

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "recommendationId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "siteId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "unitId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "unitLabel": {
      "type": "string"
    },
    "leaseId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "tenantId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "restoredRent": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "currency": {
      "type": "string",
      "minLength": 3,
      "maxLength": 3
    }
  },
  "required": [
    "recommendationId",
    "siteId",
    "unitId",
    "unitLabel",
    "leaseId",
    "tenantId",
    "restoredRent",
    "currency"
  ],
  "additionalProperties": false
}
```

### `revenue.weekly_metrics` (version 1)

Weekly headline numbers.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "period": {
      "type": "string"
    },
    "currency": {
      "type": "string",
      "minLength": 3,
      "maxLength": 3
    },
    "earningMonthly": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "applied": {
      "type": "integer",
      "minimum": -9007199254740991,
      "maximum": 9007199254740991
    },
    "scheduled": {
      "type": "integer",
      "minimum": -9007199254740991,
      "maximum": 9007199254740991
    },
    "waiting": {
      "type": "integer",
      "minimum": -9007199254740991,
      "maximum": 9007199254740991
    },
    "liftStatus": {
      "type": "string",
      "enum": [
        "not_enough_data",
        "inconclusive",
        "conclusive"
      ]
    },
    "liftMonthly": {
      "anyOf": [
        {
          "type": "integer",
          "minimum": -9007199254740991,
          "maximum": 9007199254740991
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "period",
    "currency",
    "earningMonthly",
    "applied",
    "scheduled",
    "waiting",
    "liftStatus",
    "liftMonthly"
  ],
  "additionalProperties": false
}
```

### `test.ping` (version 1)

Sent by the "Send test event" button.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "message": {
      "type": "string"
    }
  },
  "required": [
    "message"
  ],
  "additionalProperties": false
}
```

## Sending events to Stowly (incoming webhooks)

The owner creates an incoming secret in Settings → Connections (shown once) and gives you the address:

    POST https://<app address>/api/events/in/<organization id>

Body (max 64 KB), signed as above:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "minLength": 8,
      "maxLength": 100
    },
    "type": {
      "type": "string",
      "maxLength": 60
    },
    "occurredAt": {
      "type": "string",
      "format": "date-time",
      "pattern": "^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))T(?:(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?(?:Z|([+-](?:[01]\\d|2[0-3]):[0-5]\\d)))$"
    },
    "data": {}
  },
  "required": [
    "id",
    "type",
    "occurredAt",
    "data"
  ],
  "additionalProperties": false
}
```

`id` is your event's unique ID: sending the same `id` again is safe and does nothing. Responses: `202` accepted, `200` duplicate,
`400` invalid (the body says why), `401` bad or missing signature, `413` too large, `429` slow down.

### `tenant.became_delinquent`

The tenant fell behind on payments. Increases not yet noticed are dropped; noticed ones are flagged to the owner.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "tenantId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100,
      "description": "The tenant's ID in your storage software, as in your rent roll"
    },
    "note": {
      "type": "string",
      "maxLength": 500
    }
  },
  "required": [
    "tenantId"
  ],
  "additionalProperties": false
}
```

### `tenant.move_out_requested`

The tenant asked to move out. Same handling, and they count as high risk in plans for 90 days.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "tenantId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100,
      "description": "The tenant's ID in your storage software, as in your rent roll"
    },
    "note": {
      "type": "string",
      "maxLength": 500
    }
  },
  "required": [
    "tenantId"
  ],
  "additionalProperties": false
}
```

### `tenant.complaint_logged`

The tenant logged a complaint. Same handling as a move-out request.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "tenantId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100,
      "description": "The tenant's ID in your storage software, as in your rent roll"
    },
    "note": {
      "type": "string",
      "maxLength": 500
    }
  },
  "required": [
    "tenantId"
  ],
  "additionalProperties": false
}
```

### `ads.campaign_changed`

Stored for demand signals (used from Phase 2).

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "siteId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "campaign": {
      "type": "string",
      "maxLength": 200
    },
    "change": {
      "type": "string",
      "maxLength": 500
    }
  },
  "required": [
    "campaign",
    "change"
  ],
  "additionalProperties": false
}
```

### `sales.enquiry_volume`

Stored for demand signals (used from Phase 2).

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "siteId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "unitType": {
      "type": "string",
      "maxLength": 60
    },
    "periodStart": {
      "type": "string",
      "format": "date",
      "pattern": "^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))$"
    },
    "periodEnd": {
      "type": "string",
      "format": "date",
      "pattern": "^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))$"
    },
    "enquiries": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    }
  },
  "required": [
    "periodStart",
    "periodEnd",
    "enquiries"
  ],
  "additionalProperties": false
}
```

## What tenant events do

- **Increases not yet noticed** for that tenant are dropped, with the reason shown to the owner.
- **Increases already noticed** are flagged to the owner, who chooses to undo (the tenant gets a correction letter) or keep. Nothing changes without a person deciding.
- For 90 days, plans treat the tenant as behind on payments (left out) or, after a move-out request or complaint, as high risk.
