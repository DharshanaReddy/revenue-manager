/**
 * Unit-mix advice (D43): measures per unit type, flags types that stay full or stay empty, and suggests
 * specific, reversible conversions with a monthly revenue estimate. Suggestions only; never acted on.
 */
export const MIX_CONFIG = { fullAtBp: 9500, emptyAtBp: 7000, months: 3, maxUnitsPerSuggestion: 2, assumedFillCapBp: 9500 } as const;

export interface MixType {
  unitTypeId: string; label: string; area: number | null; streetRate: number | null;
  units: number; occupied: number;
  /** Occupancy (bp) at the end of each recent calendar month, oldest first. Missing months are null. */
  monthly: (number | null)[];
  /** Occupancy (bp) about six months ago, for the trend. */
  sixMonthsAgoBp: number | null;
  avgDaysVacant: number | null;
  /** Sum of current rents of occupied units. */
  rentRoll: number;
  /** Enquiries recorded while the type was full, when that data exists. */
  unmetEnquiries: number | null;
}
export interface MixMetrics { unitTypeId: string; label: string; occupancyBp: number; trendPts: number | null; avgDaysVacant: number | null; revenuePerArea: number | null; unmetEnquiries: number | null; flag: 'persistently_full' | 'persistently_empty' | null }
export interface MixSuggestion {
  from: string; to: string; fromLabel: string; toLabel: string; convert: number; into: number;
  monthlyBefore: number; monthlyAfter: number; monthlyDifference: number; assumptions: string[];
}

/** "10×20", "10x20", "5 x 10" in feet; else the first number in an area text such as "100 sq ft". */
export function areaOf(label: string, area: string | null): number | null {
  const m = /(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)/i.exec(label);
  if (m) return Number(m[1]) * Number(m[2]);
  const n = area ? /(\d+(?:\.\d+)?)/.exec(area) : null;
  return n ? Number(n[1]) : null;
}

export function mixMetrics(t: MixType): MixMetrics {
  const occ = t.units ? Math.floor((t.occupied * 10_000) / t.units) : 0;
  const last = t.monthly.slice(-MIX_CONFIG.months);
  const full = last.length === MIX_CONFIG.months && last.every(x => x !== null && x >= MIX_CONFIG.fullAtBp);
  const empty = last.length === MIX_CONFIG.months && last.every(x => x !== null && x <= MIX_CONFIG.emptyAtBp);
  return {
    unitTypeId: t.unitTypeId, label: t.label, occupancyBp: occ,
    trendPts: t.sixMonthsAgoBp === null ? null : Math.round((occ - t.sixMonthsAgoBp) / 10) / 10,
    avgDaysVacant: t.avgDaysVacant,
    revenuePerArea: t.area && t.units ? Math.round(t.rentRoll / (t.area * t.units)) : null,
    unmetEnquiries: t.unmetEnquiries,
    flag: full ? 'persistently_full' : empty ? 'persistently_empty' : null,
  };
}

/**
 * Pairs a persistently empty type with a persistently full one at the same site when the empty unit splits
 * evenly into the full size (e.g. one 10×20 into two 10×10s). Up to two empty units per suggestion.
 * Revenue: before = empty units × their street rate × their current occupancy; after = the new units ×
 * the full type's street rate × its occupancy, capped at 95%. Stated with every suggestion.
 */
export function mixSuggestions(types: MixType[]): MixSuggestion[] {
  const m = new Map(types.map(t => [t.unitTypeId, mixMetrics(t)]));
  const out: MixSuggestion[] = [];
  for (const e of types) {
    if (m.get(e.unitTypeId)!.flag !== 'persistently_empty' || !e.area || !e.streetRate) continue;
    const vacant = e.units - e.occupied;
    if (vacant <= 0) continue;
    for (const f of types) {
      if (f === e || m.get(f.unitTypeId)!.flag !== 'persistently_full' || !f.area || !f.streetRate || f.area >= e.area) continue;
      const k = e.area / f.area;
      if (!Number.isInteger(k)) continue;
      const convert = Math.min(vacant, MIX_CONFIG.maxUnitsPerSuggestion), into = convert * k;
      const occE = e.units ? e.occupied / e.units : 0, occF = Math.min(f.units ? f.occupied / f.units : 0, MIX_CONFIG.assumedFillCapBp / 10_000);
      const before = Math.round(convert * e.streetRate * occE), after = Math.round(into * f.streetRate * occF);
      out.push({
        from: e.unitTypeId, to: f.unitTypeId, fromLabel: e.label, toLabel: f.label, convert, into, monthlyBefore: before, monthlyAfter: after, monthlyDifference: after - before,
        assumptions: [
          `${e.label} units earn their current street rate at today's occupancy (${Math.round(occE * 100)}%)`,
          `New ${f.label} units let at ${f.label}'s street rate and occupancy (${Math.round(occF * 100)}%, capped at 95%)`,
          'Conversion costs and time out of use are not included: add your cost to see the payback',
          'Based on your own data only; demand could change',
        ],
      });
    }
  }
  return out.sort((a, b) => b.monthlyDifference - a.monthlyDifference);
}
/** Months to pay back a conversion cost from the monthly difference; null when it never pays back. */
export const paybackMonths = (cost: number, monthlyDifference: number): number | null => (monthlyDifference > 0 ? Math.ceil(cost / monthlyDifference) : null);
