'use client';
import { useState } from 'react';
import { parseMoney, paybackMonths, type Currency } from '@stowly/core';

/** The owner types their conversion cost; the payback is worked out in the browser. Nothing is saved. */
export function Payback({ monthlyDifference, currency }: { monthlyDifference: number; currency: Currency; locale?: string }) {
  const [cost, setCost] = useState('');
  const c = parseMoney(cost.replace(/^[£$€]/, ''), currency);
  const months = c !== null ? paybackMonths(c, monthlyDifference) : null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <label className="flex items-center gap-2">Your conversion cost <input value={cost} onChange={e => setCost(e.target.value)} inputMode="decimal" placeholder="e.g. 3000" className="w-28 rounded border border-stone-300 px-2 py-1" /></label>
      {c !== null && <span className="text-stone-700">{months === null ? 'This would not pay back.' : `Pays back in about ${months} month${months === 1 ? '' : 's'}.`}</span>}
    </div>
  );
}
