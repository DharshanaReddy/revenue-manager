/**
 * Scripted demos for the "Meet your AI employees" section. One script per employee: adding an employee
 * to the site means adding a script here, not code. Everything is a fictional example and labeled so.
 */
export type DemoStep =
  | { kind: 'owner'; text: string }
  | { kind: 'chips'; chips: { label: string; scope?: string }[] }
  | { kind: 'ai'; text: string }
  | { kind: 'card'; title: string; lines: string[]; button: string }
  | { kind: 'approved' }
  | { kind: 'results'; items: string[] }
  | { kind: 'followup'; text: string };

export interface DemoScript { employeeId: string; aiName: string; business: string; steps: DemoStep[] }

/** A made-up operator in a made-up town. */
export const DEMO_BUSINESS = 'Kestrel Lane Storage, Ashworth (example)';

export const SCRIPTS: Record<string, DemoScript> = {
  revenue_manager: {
    employeeId: 'revenue_manager', aiName: 'Robin', business: DEMO_BUSINESS,
    steps: [
      { kind: 'owner', text: 'Are any tenants paying way under market?' },
      { kind: 'chips', chips: [{ label: 'Checking rent roll', scope: '3 sites · 612 tenants' }, { label: 'Comparing with your current prices' }] },
      { kind: 'ai', text: '38 tenants pay £20 or more below what new customers pay for the same size. Raising them within your 10% limit adds about £1,140 a month after likely move-outs.' },
      { kind: 'card', title: '38 increases, ready when you are', lines: ['+£1,140/month expected', '~2 likely move-outs', '4 held back to measure results'], button: 'Approve' },
      { kind: 'approved' },
      { kind: 'results', items: ['Notices scheduled · 38 tenants', 'New rents take effect 1 Feb'] },
      { kind: 'followup', text: "Done. I'll message you what it actually earned once the 90-day results are in." },
    ],
  },
};
