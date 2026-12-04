import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { formatMoney, type RentCheckResult } from '@stowly/core';
import { PRODUCT } from '@stowly/config';

/** A one-page summary made in the browser. Contains totals, unit labels and sizes only. */
export async function summaryPdf(r: RentCheckResult, locale: string, date: string): Promise<Uint8Array> {
  const m = (n: number) => formatMoney(n, r.currency, locale);
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let y = 790;
  // Helvetica covers Western characters only; anything else is replaced rather than failing.
  const safe = (s: string) => s.replace(/[^\x20-\x7E£€¥×–—’“”]/g, '?');
  const line = (text: string, o: { size?: number; b?: boolean; gap?: number; grey?: boolean } = {}) => {
    page.drawText(safe(text), { x: 50, y, size: o.size ?? 11, font: o.b ? bold : font, color: o.grey ? rgb(0.4, 0.4, 0.4) : rgb(0.1, 0.1, 0.1), maxWidth: 495 });
    y -= o.gap ?? (o.size ?? 11) + 7;
  };
  line(`${PRODUCT.name} rent check`, { size: 18, b: true, gap: 24 });
  line(`Made on ${date} from your own file. An estimate, not a promise.`, { grey: true, gap: 26 });
  line(`About ${m(r.addMonthly)}/month (${m(r.addYearly)}/year) you could add within a ${r.maxIncreasePct}% cap`, { size: 14, b: true, gap: 22 });
  line(`${r.belowMarket} of ${r.occupied} tenants pay less than your street rate. ${r.priced} would get an increase with balanced limits.`);
  line(`Total gap to your own street rates: ${m(r.gapMonthly)}/month (not all of it can be closed sensibly).`, { gap: 26 });
  line('By size', { b: true });
  for (const t of r.byType.slice(0, 12)) line(`${t.type}: ${t.units} let, ${t.belowMarket} below street rate, +${m(t.addMonthly)}/month`);
  y -= 10;
  line('Top opportunities', { b: true });
  for (const o of r.top) line(`Unit ${o.unit} (${o.type}): ${m(o.current)} to ${m(o.proposed)} (+${m(o.delta)})`);
  y -= 10;
  line('What this assumes', { b: true });
  for (const a of [...r.assumptions, 'It uses your own street rates and does not account for move-outs, which the full product forecasts.', 'No tenant was contacted and nothing was changed.']) line(`- ${a}`, { size: 9, gap: 14 });
  return doc.save();
}
