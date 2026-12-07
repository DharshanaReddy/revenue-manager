import { z } from 'zod';
import type { RiskBand } from './pricing-engine.ts';

export const GOALS = ['maximize_revenue', 'balanced', 'protect_occupancy'] as const;
export type Goal = (typeof GOALS)[number];
const pct = (min: number, max: number) =>
  z.number().min(min).max(max).refine(v => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'At most two decimal places');
const minor = z.number().int().min(0).max(100_000_000);

export const PRESETS: Record<Goal, { gap_capture_pct: number; max_increase_pct: number; occupancy_floor_pct: number; risk_bands_allowed: RiskBand[] }> = {
  maximize_revenue: { gap_capture_pct: 75, max_increase_pct: 15, occupancy_floor_pct: 75, risk_bands_allowed: ['low', 'medium', 'high'] },
  balanced: { gap_capture_pct: 50, max_increase_pct: 10, occupancy_floor_pct: 80, risk_bands_allowed: ['low', 'medium'] },
  protect_occupancy: { gap_capture_pct: 30, max_increase_pct: 6, occupancy_floor_pct: 88, risk_bands_allowed: ['low'] },
};

export const SettingsSchema = z.strictObject({
  goal: z.enum(GOALS).default('balanced'),
  gap_capture_pct: pct(0, 100).default(50),
  max_increase_pct: pct(0.01, 50).default(10),
  occupancy_floor_pct: pct(0, 100).default(80),
  risk_bands_allowed: z.array(z.enum(['low', 'medium', 'high'])).min(1).default(['low', 'medium']),
  enabled: z.boolean().default(false),
  mode: z.enum(['shadow', 'approve_all', 'auto_within_guardrails']).default('shadow'),
  max_increase_amount: minor.positive().nullable().default(null),
  min_increase_amount: minor.positive().default(200),
  min_months_since_move_in: z.number().int().min(0).max(120).default(6),
  min_months_between_increases: z.number().int().min(1).max(120).default(12),
  max_rent_vs_street_pct: pct(1, 100).default(100),
  /** No default on purpose: the owner confirms it for every site. */
  notice_days: z.number().int().min(1).max(365).nullable().default(null),
  align_to_billing_date: z.boolean().default(true),
  exclude_delinquent: z.boolean().default(true),
  exclude_on_active_promo: z.boolean().default(true),
  holdout_pct: pct(0, 50).default(10),
  excluded_site_ids: z.array(z.string()).default([]),
  excluded_unit_ids: z.array(z.string()).default([]),
  excluded_tenant_ids: z.array(z.string()).default([]),
  approval_expiry_days: z.number().int().min(1).max(60).default(7),
  stale_after_days: z.number().int().min(1).max(60).default(7),
  price_format: z.enum(['whole', 'half', 'any', 'ending_95', 'ending_99']).default('whole'),
  run_schedule: z.literal('weekly').default('weekly'),
  /** Seasonal timing (D37). */
  avoid_high_move_out_months: z.boolean().default(true),
  seasonal_threshold: z.number().min(1).max(5).default(1.2),
  seasonal_max_delay_days: z.number().int().min(0).max(120).default(45),
  seasonal_min_history_months: z.number().int().min(12).max(120).default(24),
  /** Months (1-12) never to start an increase in, e.g. student move-out season. Usually set per site. */
  blackout_months: z.array(z.number().int().min(1).max(12)).max(12).default([]),
  /** Notice styles (D36): test Plain against Value-framed, or use one. The test needs approved value points. */
  notice_style_mode: z.enum(['experiment', 'plain', 'value']).default('experiment'),
  /** In value-framed notices: "New customers currently pay ..." when, and only when, it is true. */
  market_line: z.boolean().default(true),
  /** Street rates (D39-D40): off until the owner switches them on; every change needs approval. */
  street_pricing_enabled: z.boolean().default(false),
  street_max_week_pct: pct(0.5, 20).default(3),
  street_min_change_pct: pct(0, 10).default(0.5),
  /** Retention offers (D42): off until the owner sets them up. Prepay terms have no default: the owner chooses them. */
  offers_enabled: z.boolean().default(false),
  offer_prepay_months: z.number().int().min(1).max(24).nullable().default(null),
  /** Share of the increase a prepaying tenant still pays, in percent. */
  offer_prepay_keep_pct: pct(0, 99).nullable().default(null),
  offer_move_enabled: z.boolean().default(false),
  /** Collections (D47-D49): off until the owner sets the reminder days (no default) and confirms the wording. */
  collections_enabled: z.boolean().default(false),
  /** Days after the past-due date when a reminder is due, ascending, e.g. [3, 10]. */
  collections_days: z.array(z.number().int().min(1).max(90)).max(4).nullable().default(null),
});
export type Settings = z.infer<typeof SettingsSchema>;
export const defaultSettings = (): Settings => SettingsSchema.parse({});
export const applyPreset = (s: Settings, goal: Goal): Settings => SettingsSchema.parse({ ...s, goal, ...PRESETS[goal] });
