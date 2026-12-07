import { z } from 'zod';

/** The closed set of things a chat message can ask for. Nothing outside this schema can happen. */
const refs = z.array(z.string().min(1).max(60)).max(50);
export const TOPICS = ['plan_summary', 'why_unit', 'earned', 'proven_lift', 'what_if_cap', 'settings', 'skips', 'notice_styles', 'street_rates', 'unit_mix', 'collections'] as const;
export const ActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('approve_all') }),
  z.strictObject({ type: z.literal('approve'), refs }),
  z.strictObject({ type: z.literal('approve_all_except'), refs }),
  z.strictObject({ type: z.literal('reject'), refs, reason: z.string().max(200).optional() }),
  z.strictObject({ type: z.literal('edit_amount'), ref: z.string().min(1).max(60), amount: z.string().min(1).max(20) }),
  z.strictObject({ type: z.literal('set_cap'), pct: z.number().min(0.5).max(50) }),
  z.strictObject({ type: z.literal('show_details'), refs }),
  z.strictObject({ type: z.literal('ask_question'), topic: z.enum(TOPICS), refs, pct: z.number().min(0.5).max(50).optional(), period: z.enum(['last_month', 'last_quarter', 'all_time']).optional() }),
  z.strictObject({ type: z.literal('decide_street_rates'), approve: z.boolean() }),
  z.strictObject({ type: z.literal('unit_mix_interest'), interested: z.boolean() }),
  z.strictObject({ type: z.literal('decide_reminders'), approve: z.boolean() }),
  z.strictObject({ type: z.literal('set_notice_style'), style: z.enum(['experiment', 'plain', 'value']) }),
  z.strictObject({ type: z.literal('pause') }),
  z.strictObject({ type: z.literal('resume') }),
  z.strictObject({ type: z.literal('revert'), refs }),
  z.strictObject({ type: z.literal('not_now') }),
  z.strictObject({ type: z.literal('confirm') }),
  z.strictObject({ type: z.literal('cancel') }),
  z.strictObject({ type: z.literal('unknown') }),
]);
export type Action = z.infer<typeof ActionSchema>;
/** Wrapped in an object because structured outputs need an object at the top level. */
export const IntentEnvelope = z.strictObject({ action: ActionSchema });

const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu;
export function normalize(text: string): string {
  return text.toLowerCase().replace(EMOJI, ' ').replace(/[“”"']/g, '').replace(/[!?.]+$/g, '').replace(/\s+/g, ' ').trim();
}
/** "214, 215 and 230" -> ["214", "215", "230"]. Only plain unit numbers and sizes; anything fuzzier goes to the LLM. */
function list(s: string): string[] | null {
  const items = s.split(/\s*(?:,|\band\b|&|\+)\s*/).map(x => x.replace(/^(?:unit|units|#)\s*/, '').trim()).filter(Boolean);
  return items.length && items.every(x => /^(?:[a-z]?\d{1,5}[a-z]?|\d{1,2}\s?[x×]\s?\d{1,2}s?)$/.test(x)) ? items : null;
}
const AMOUNT = /^[£$€]?\d{1,6}(?:\.\d{1,2})?$/;

/** Exact commands and quick-reply buttons. Works with the LLM switched off. Returns null when unsure. */
export function parseCommand(raw: string): Action | null {
  if (/^s*(?:👍|👌|✅)s*$/u.test(raw)) return { type: 'confirm' };
  const t = normalize(raw);
  if (!t) return null;
  if (/^(stop|pause|stop everything|pause everything|halt)$/.test(t)) return { type: 'pause' };
  if (/^(not now|later|maybe later|no thanks|not today)$/.test(t)) return { type: 'not_now' };
  if (/^(yes|y|yep|yeah|yes please|confirm|confirmed|ok|okay|go ahead|do it)$/.test(t) ) return { type: 'confirm' };
  if (/^(no|n|nope|nah|cancel|dont)$/.test(t)) return { type: 'cancel' };
  if (/^(resume|unpause|start again|carry on)$/.test(t)) return { type: 'resume' };
  if (/^(approve all|approve everything|approve them all|approve all of them|approve the lot)$/.test(t)) return { type: 'approve_all' };
  if (/^(details|show me|review|show details|see details)$/.test(t)) return { type: 'show_details', refs: [] };
  let m = /^approve (?:all|everything|the rest) (?:except|but|apart from) (.+)$/.exec(t) ?? /^(?:skip|reject) (.+?),? (?:and )?approve (?:the rest|all the rest|everything else|the others)$/.exec(t);
  if (m) { const r = list(m[1]!); if (r) return { type: 'approve_all_except', refs: r }; }
  if ((m = /^approve (.+)$/.exec(t))) { const r = list(m[1]!); if (r) return { type: 'approve', refs: r }; }
  if ((m = /^(?:skip|reject) (.+)$/.exec(t))) { const r = list(m[1]!); if (r) return { type: 'reject', refs: r }; }
  if ((m = /^(?:revert|undo|cancel) (.+)$/.exec(t))) { const r = list(m[1]!); if (r) return { type: 'revert', refs: r }; }
  if ((m = /^(?:make|set|change) (?:unit )?(\w+) (?:to )?(\S+)$/.exec(t)) && AMOUNT.test(m[2]!) && list(m[1]!)) return { type: 'edit_amount', ref: m[1]!, amount: m[2]! };
  if ((m = /^cap (?:everything |increases |all increases |it )?(?:at |to )?(\d{1,2}(?:\.\d{1,2})?)\s?%$/.exec(t))) return { type: 'set_cap', pct: Number(m[1]) };
  if ((m = /^what if (?:i |we )?cap (?:increases |it )?(?:at |to )?(\d{1,2}(?:\.\d{1,2})?)\s?%$/.exec(t))) return { type: 'ask_question', topic: 'what_if_cap', refs: [], pct: Number(m[1]) };
  if ((m = /^why (?:did you suggest raising |raise |raising )?(?:unit )?(\d{1,5}[a-z]?)$/.exec(t))) return { type: 'ask_question', topic: 'why_unit', refs: [m[1]!] };
  if ((m = /^use (value[- ]framed|value|plain) (?:notices|letters)(?: for everyone)?$/.exec(t))) return { type: 'set_notice_style', style: m[1] === 'plain' ? 'plain' : 'value' };
  if (/^(?:restart|keep running|resume|start) the (?:notice|letter) (?:test|experiment)$/.test(t)) return { type: 'set_notice_style', style: 'experiment' };
  if (/^(?:notice|letter) (?:test|experiment|style) results?$/.test(t)) return { type: 'ask_question', topic: 'notice_styles', refs: [] };
  if (/^interested in (?:the )?unit mix(?: idea)?$/.test(t)) return { type: 'unit_mix_interest', interested: true };
  if (/^(?:show|see) (?:the )?unit mix(?: numbers)?$/.test(t)) return { type: 'ask_question', topic: 'unit_mix', refs: [] };
  if (/^approve (?:the )?(?:new[- ]customer prices|street rates|street prices)$/.test(t)) return { type: 'decide_street_rates', approve: true };
  if (/^(?:skip|reject) (?:the )?(?:new[- ]customer prices|street rates|street prices)$/.test(t)) return { type: 'decide_street_rates', approve: false };
  if (/^(?:show|details?|see) (?:the )?(?:new[- ]customer prices|street rates|street prices)$/.test(t)) return { type: 'ask_question', topic: 'street_rates', refs: [] };
  if (/^(?:approve|send) (?:the )?(?:payment )?reminders$/.test(t)) return { type: 'decide_reminders', approve: true };
  if (/^(?:skip|reject|dont send) (?:the )?(?:payment )?reminders$/.test(t)) return { type: 'decide_reminders', approve: false };
  if (/^(?:show|details?|see) (?:the )?(?:payment )?reminders$/.test(t) || /^who(?:s| is) (?:behind|late)(?: on payments)?$/.test(t)) return { type: 'ask_question', topic: 'collections', refs: [] };
  return null;
}

/** Quick-reply payloads are exact strings: a button never needs the LLM. */
export const BUTTON = { approveAll: 'APPROVE ALL', review: 'DETAILS', notNow: 'NOT NOW', confirm: 'YES', cancel: 'NO' } as const;
