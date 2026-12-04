import type { SkipReason } from '@stowly/core';
import type { RecStatus } from '@stowly/db';

export const SKIP_LABELS: Record<SkipReason, string> = {
  EXCLUDED: 'Excluded by you',
  INACTIVE: 'Not an active lease',
  DELINQUENT: 'Behind on payments',
  ACTIVE_PROMO: 'On a promotion',
  TOO_SOON_SINCE_MOVE_IN: 'Moved in recently',
  TOO_SOON_SINCE_INCREASE: 'Raised recently',
  INCREASE_ALREADY_PENDING: 'Increase already in progress',
  MISSING_DATA: 'Missing data',
  OCCUPANCY_BELOW_FLOOR: 'Unit type below your occupancy floor',
  STALE_DATA: 'Site data out of date',
  AT_OR_ABOVE_MARKET: 'Already at or above market',
  RISK_BAND_NOT_ALLOWED: 'Move-out risk too high for your settings',
  BELOW_MIN_INCREASE: 'Increase would be too small',
  HELD_FOR_MEASUREMENT: 'Held back to measure results',
  SEASONAL_DEFER: 'Held until after a high move-out month',
};

export const STATUS_LABELS: Record<RecStatus, string> = {
  draft: 'Shadow only', pending_approval: 'Waiting for you', approved: 'Approved', edited: 'Edited and approved', rejected: 'Skipped',
  expired: 'Expired', invalidated: 'Dropped', awaiting_mail_confirmation: 'Waiting for mailing', notice_sent: 'Notice sent',
  notice_failed: 'Notice failed', held: 'On hold', applied: 'Applied', apply_failed: 'Rent change failed', awaiting_manual_apply: 'Change rent by hand',
  cancelled: 'Cancelled', reverted: 'Undone', deferred: 'Deferred',
};
export const statusTone = (s: RecStatus): 'stone' | 'amber' | 'red' | 'green' | 'teal' =>
  s === 'applied' || s === 'notice_sent' ? 'green' : s === 'pending_approval' ? 'teal' : s === 'apply_failed' || s === 'notice_failed' ? 'red' : s === 'held' || s === 'awaiting_manual_apply' || s === 'awaiting_mail_confirmation' ? 'amber' : 'stone';
