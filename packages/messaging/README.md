# Messaging

WhatsApp and email for the owner chat, plus delivery of messages the product starts.
Everything here runs against local fakes (`FakeWhatsApp`, `FakeEmail`). No vendor has been chosen and no
real provider adapter is written yet: those will be written from the vendor's own documentation once
credentials exist.

## What a real WhatsApp adapter must provide

Implement `WhatsAppProvider`:

| Method | What it must do |
|---|---|
| `verify(rawBody, headers)` | Check the webhook signature over the exact raw bytes, in constant time. Reject anything else. |
| `parse(rawBody)` | Map the provider's inbound payload to `{ id, from, text, at }`. A quick-reply button press must come through as its button ID (`APPROVE ALL`, `DETAILS`, `NOT NOW`, `YES`, `NO`) in `text`. Ignore delivery and read receipts. |
| `send(message)` | Send `text`, `buttons` (at most 3, titles at most 20 characters) or `template` messages. |

Also needed, depending on the provider: the webhook subscription handshake (usually a GET with a challenge),
and status callbacks if we later want delivery tracking.

### Setup steps (owner's business)

1. A verified business account with the WhatsApp Business Platform, directly with Meta or through a provider.
2. A phone number registered for the business.
3. Create and get approval for each template in `WHATSAPP_TEMPLATES` (`packages/config`). The body text and
   placeholder order there are what our code fills in; if the approved wording differs, update the config.
4. Set the webhook URL to `/api/webhooks/whatsapp` and store the app secret as `WHATSAPP_APP_SECRET`.

### Rules the code enforces

- Messages we start outside the 24-hour window after the owner's last WhatsApp message use a template only.
  The full message is in the in-app thread; the owner's reply opens the window.
- Unlinked numbers get one generic reply with no data, and the attempt is logged.
- Duplicate deliveries are dropped by message ID.

## Email

Implement `EmailProvider.send` for outbound mail, and map the provider's inbound-parse webhook to
`EmailIn` (`messageId`, `from`, `to`, `subject`, `text`).

- Every email we send has a reply address `reply+<token>@<reply domain>`. The token is random, stored only as a
  hash, and tied to one user and one organization.
- A reply is accepted only when it is sent to a valid reply address **and** comes from an address that user has
  verified. From headers can be forged, so neither check is enough alone.
- Refused replies are logged and not answered, so forged mail never makes us send mail to someone else.
- Quoted history and signatures are removed before the text is read.
- Buttons are signed links (`/l/<token>`): single use, expiring, tied to one user. Opening one only shows a
  page; it acts on a POST, because mail scanners open links.

Needed from the provider: a sending domain with SPF, DKIM and DMARC set up, and an inbound route for the reply domain.

## Messages the product starts

`queueForApprovers` adds a message for each owner and manager, once (a dedupe key makes it idempotent).
`deliverDue` sends what is due:

- Quiet hours (default 21:00–08:00 in the owner's time zone) postpone everything.
- At most one non-urgent message per owner per local day; extras are batched into one or wait for the next morning.
- Urgent alerts (a rent change or notice failed) skip the daily limit but still wait for quiet hours to end.
- Plans and reminders are re-read at send time. A reminder for a plan with nothing left waiting is dropped.
- Failed sends are retried with backoff, then marked failed after 5 attempts.
- Whatever channel is used, the message is also added to the owner's in-app thread.
