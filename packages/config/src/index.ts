/** The one place the product and AI names live. */
export const PRODUCT = { name: 'Revenue Manager', aiName: 'Robin', aiRole: 'Revenue Manager' } as const;

/** Who built this and who it is a proposal for. Landlord's name is used only to say so; it is not affiliated. */
export const PITCH = { builtBy: 'Dharshana', company: 'Landlord', companyUrl: 'https://uselandlord.com' } as const;

/**
 * WhatsApp message templates for messages the product starts outside the 24-hour window.
 * Each must be created and approved in the business's WhatsApp account before use; these are our names for them.
 * The {{n}} placeholders are filled from each message's templateParams, in order.
 */
export const WHATSAPP_TEMPLATES = {
  plan_ready: { name: 'stowly_plan_ready', language: 'en', body: "New plan: {{1}} tenants paying below market across {{2}} sites. About {{3}}/month extra (likely {{4}}–{{5}}), ~{{6}} expected move-outs. Reply to see details or approve." },
  reminder: { name: 'stowly_reminder', language: 'en', body: 'Reminder: {{1}} increases are still waiting for you. The plan expires on {{2}}. Reply to see them.' },
  street_plan: { name: 'stowly_street_plan', language: 'en', body: 'New-customer prices: {{1}} changes suggested for this week. Reply to see them or approve.' },
  unit_mix: { name: 'stowly_unit_mix', language: 'en', body: 'An idea for your unit mix: {{1}}. Reply to see the numbers.' },
  weekly_report: { name: 'stowly_weekly_report', language: 'en', body: 'Your weekly report is ready: {{1}}. Reply to see it.' },
  alert: { name: 'stowly_alert', language: 'en', body: 'Something needs a look: {{1}}. Reply to see details.' },
  collections: { name: 'stowly_collections', language: 'en', body: 'Payment reminders: {{1}} ready to send to tenants who are behind. Nothing goes out until you approve. Reply to see them.' },
  win: { name: 'stowly_win', language: 'en', body: 'Proven lift is in: increases earned {{1}}/month more than not raising, after move-outs. Reply to see how.' },
  link_code: { name: 'stowly_link_code', language: 'en', body: 'Your code to link this number is {{1}}. It expires in 10 minutes.' },
} as const;
export type TemplateKey = keyof typeof WHATSAPP_TEMPLATES;

/** Proactive messages: quiet hours default for new approvers, and at most one non-urgent message per local day. */
export const PROACTIVE = { quietStartMin: 21 * 60, quietEndMin: 8 * 60, nonUrgentPerDay: 1, maxAttempts: 5 } as const;
