import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { checkReminderDays, daysFrom, reminderMark, renderReminder } from '../src/index.ts';

describe('collections reminders (D47-D49)', () => {
  it('checks the owner\'s reminder days', () => {
    expect(checkReminderDays([3, 10])).toBeNull();
    expect(checkReminderDays([])).toMatch(/at least one/);
    expect(checkReminderDays([10, 3])).toMatch(/in order/);
    expect(checkReminderDays([3, 3])).toMatch(/in order/);
    expect(checkReminderDays([0])).toMatch(/1 to 90/);
    expect(checkReminderDays([1, 2, 3, 4, 5])).toMatch(/At most 4/);
  });
  it('sends the latest mark reached, once, and never a burst', () => {
    const at = (today: string, sent: number[] = []) => reminderMark({ today, pastDueSince: '2026-06-01', days: [3, 10, 20], sent });
    expect(at('2026-06-03')).toBeNull();
    expect(at('2026-06-04')).toBe(3);
    expect(at('2026-06-05', [3])).toBeNull();
    expect(at('2026-06-11', [3])).toBe(10);
    // Switched on late: only day 20, not 3 and 10 as well.
    expect(at('2026-06-25')).toBe(20);
    expect(at('2026-06-25', [20])).toBeNull();
    expect(reminderMark({ today: '2026-06-01', pastDueSince: '2026-06-05', days: [1], sent: [] })).toBeNull();
    expect(daysFrom('2026-03-28', '2026-03-30')).toBe(2);
  });
  it('never repeats a mark, for any sequence of days (property test)', () => {
    fc.assert(fc.property(fc.uniqueArray(fc.integer({ min: 1, max: 90 }), { minLength: 1, maxLength: 4 }), fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 40 }), (raw, steps) => {
      const days = [...raw].sort((a, b) => a - b), sent: number[] = [];
      let elapsed = 0;
      for (const s of steps) {
        elapsed += s;
        const today = new Date(Date.UTC(2026, 0, 1 + elapsed)).toISOString().slice(0, 10);
        const m = reminderMark({ today, pastDueSince: '2026-01-01', days, sent });
        if (m !== null) { expect(sent).not.toContain(m); expect(m).toBeLessThanOrEqual(elapsed); expect(sent.every(x => x < m)).toBe(true); sent.push(m); }
      }
    }));
  });
  it('writes neutral wording with the owner\'s own lines', () => {
    const body = renderReminder({ greeting: 'Hello', closing: 'Thanks, the team', requiredWording: '' }, { amount: '£95', since: '1 June 2026', unit: 'Unit 12, Harrow Lane', contact: '01234 567890' });
    expect(body).toBe('Hello\n\nOur records show £95 unpaid for Unit 12, Harrow Lane, due since 1 June 2026.\n\nIf you\'ve already paid, thank you, and please ignore this message. If something doesn\'t look right, or you\'d like to talk about it, please contact us: 01234 567890.\n\nThanks, the team');
    expect(body).not.toMatch(/fee|lien|auction|lock|legal|court/i);
  });
  it('lists several units for the same tenant in one email', () => {
    const body = renderReminder({ greeting: 'Hello', closing: 'Thanks', requiredWording: '' }, { items: [{ amount: '£95', since: '1 June 2026', unit: 'Unit 12, Harrow Lane' }, { amount: '£60', since: '3 June 2026', unit: 'Unit 14, Harrow Lane' }], contact: 'Harrow Lane: 01234' });
    expect(body).toContain('Our records show these amounts unpaid:\n- £95 for Unit 12, Harrow Lane, due since 1 June 2026\n- £60 for Unit 14, Harrow Lane, due since 3 June 2026');
    expect(body).toContain('please contact us: Harrow Lane: 01234.');
  });
});
