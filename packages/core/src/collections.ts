import { addDays } from './dates.ts';

/**
 * Collections (D47-D49): payment reminders. Code decides who is due and writes every figure; the LLM is not used.
 * Never fees, never lockouts, never lien or auction wording, and nothing is sent without the owner's approval.
 */
export const COLLECTIONS_VERSION = 'collections-1.0.0';
export const COLLECTIONS_CONFIG = {
  maxMarks: 4, maxDay: 90,
  /** A site's data must be at most this old, or a tenant who has paid could be reminded. */
  freshDataMs: 48 * 3600_000,
  /** Reminders waiting longer than this expire: balances change daily. */
  approvalDays: 3,
} as const;

/** Null when valid; otherwise what is wrong, in the owner's words. */
export function checkReminderDays(days: readonly number[]): string | null {
  if (!days.length) return 'Choose at least one day';
  if (days.length > COLLECTIONS_CONFIG.maxMarks) return `At most ${COLLECTIONS_CONFIG.maxMarks} reminders`;
  if (days.some(d => !Number.isInteger(d) || d < 1 || d > COLLECTIONS_CONFIG.maxDay)) return `Days must be whole numbers from 1 to ${COLLECTIONS_CONFIG.maxDay}`;
  if (days.some((d, i) => i > 0 && d <= days[i - 1]!)) return 'List the days in order, each once';
  return null;
}

/** Whole days from `from` to `to` (YYYY-MM-DD). */
export const daysFrom = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * The day-mark due today for one past-due episode, or null. Only the latest mark reached is sent, and never one
 * at or before a mark already sent, so switching on late or missing a day never produces a burst of reminders.
 */
export function reminderMark(x: { today: string; pastDueSince: string; days: readonly number[]; sent: readonly number[] }): number | null {
  if (x.pastDueSince > x.today) return null;
  const elapsed = daysFrom(x.pastDueSince, x.today);
  const reached = x.days.filter(d => elapsed >= d);
  if (!reached.length) return null;
  const mark = Math.max(...reached);
  return x.sent.some(d => d >= mark) ? null : mark;
}
export const markDate = (pastDueSince: string, mark: number): string => addDays(pastDueSince, mark);

export interface ReminderWording { greeting: string; closing: string; requiredWording: string }
/**
 * The email. The owner writes the greeting, closing and any wording their rules require; the factual lines are
 * fixed and neutral. The amount and date are the operator's own records, stated as such.
 */
export interface ReminderItem { amount: string; since: string; unit: string }
/** One unit, or several for the same tenant in one email (listed in the order given). */
export function renderReminder(t: ReminderWording, v: (ReminderItem | { items: ReminderItem[] }) & { contact: string }): string {
  const items = 'items' in v ? v.items : [v];
  const facts = items.length === 1
    ? `Our records show ${items[0]!.amount} unpaid for ${items[0]!.unit}, due since ${items[0]!.since}.`
    : `Our records show these amounts unpaid:\n${items.map(i => `- ${i.amount} for ${i.unit}, due since ${i.since}`).join('\n')}`;
  return [
    t.greeting.trim(),
    facts,
    t.requiredWording.trim(),
    `If you've already paid, thank you, and please ignore this message. If something doesn't look right, or you'd like to talk about it, please contact us: ${v.contact}.`,
    t.closing.trim(),
  ].filter(Boolean).join('\n\n');
}
