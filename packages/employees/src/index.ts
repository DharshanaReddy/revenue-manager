import { PRODUCT } from '@stowly/config';

/**
 * The minimal shape every AI employee shares. Kept small on purpose: a schedule, a settings key,
 * the chat actions it understands, and the read-only questions it can answer. Each employee
 * brings its own workflows; the conversation layer and channels are shared.
 */
export interface EmployeeDefinition {
  id: string;
  /** Default display name; the operator can rename it during onboarding. */
  defaultName: string;
  role: string;
  tagline: string;
  status: 'active' | 'coming_soon';
  schedule: { kind: 'weekly'; dayOfWeek: number; hourLocal: number } | null;
  /** Action names from the closed chat schema this employee accepts. */
  actions: readonly string[];
  /** Read-only question topics. */
  questions: readonly string[];
}

export const REVENUE_MANAGER: EmployeeDefinition = {
  id: 'revenue_manager',
  defaultName: PRODUCT.aiName,
  role: PRODUCT.aiRole,
  tagline: 'Finds tenants paying below market, plans fair increases, and proves what they earn.',
  status: 'active',
  schedule: { kind: 'weekly', dayOfWeek: 1, hourLocal: 8 },
  actions: ['approve_all', 'approve', 'approve_all_except', 'reject', 'edit_amount', 'set_cap', 'show_details', 'ask_question', 'set_notice_style', 'pause', 'resume', 'revert', 'not_now', 'confirm', 'cancel', 'unknown'],
  questions: ['plan_summary', 'why_unit', 'earned', 'proven_lift', 'what_if_cap', 'settings', 'skips', 'notice_styles'],
};

/** Listed so the product can show them as "coming soon". They do nothing. */
export const EMPLOYEES: readonly EmployeeDefinition[] = [
  REVENUE_MANAGER,
  { id: 'collections', defaultName: 'Collections', role: 'Collections Assistant', tagline: 'Will chase late payments politely, with your approval.', status: 'coming_soon', schedule: null, actions: [], questions: [] },
  { id: 'sales', defaultName: 'Sales', role: 'Sales Assistant', tagline: 'Will follow up on enquiries that did not book.', status: 'coming_soon', schedule: null, actions: [], questions: [] },
];
export const employee = (id: string): EmployeeDefinition | undefined => EMPLOYEES.find(e => e.id === id);
