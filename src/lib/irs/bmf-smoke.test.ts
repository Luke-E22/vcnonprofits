// Runs only when the real California extract is in .cache/irs. Parses the whole file, classifies
// every row and reports the count by city, how many kept rows need review and how many rows are
// reviewed without being kept (shared-ZIP rows with a city outside the county).

import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isVenturaCountyZip } from '@/data/ventura-county-zips';
import { classifyRow } from './county-filter';
import { digitsEin } from './normalize';
import { parseBmfFile } from './parse-bmf';

const FILE = path.resolve(process.cwd(), '.cache/irs/eo_ca.csv');
const FOUNDING_PARTNER_EINS = ['770406042', '392204612', '208615264'];

describe.skipIf(!existsSync(FILE))('IRS EO BMF smoke test', () => {
  it('keeps between 3,000 and 6,000 Ventura County rows including the three founding partners', async () => {
    let total = 0;
    let kept = 0;
    let review = 0;
    let reviewOnly = 0;
    let keptOnSharedZipAlone = 0;
    const byCity: Record<string, number> = {};
    const byMatch: Record<string, number> = {};
    const keptPartners = new Set<string>();

    for await (const row of parseBmfFile(FILE)) {
      total += 1;
      const result = classifyRow(row);
      if (!result.keep) {
        if (result.review) reviewOnly += 1;
        continue;
      }
      kept += 1;
      if (result.review) review += 1;
      if (result.cityNormalized === null && !isVenturaCountyZip(result.zip5)) {
        keptOnSharedZipAlone += 1;
      }
      const city = result.cityNormalized ?? 'Unmatched place';
      byCity[city] = (byCity[city] ?? 0) + 1;
      byMatch[result.matchedBy] = (byMatch[result.matchedBy] ?? 0) + 1;
      const ein = digitsEin(row.EIN);
      if (FOUNDING_PARTNER_EINS.includes(ein)) keptPartners.add(ein);
    }

    const cityLines = Object.entries(byCity)
      .sort((a, b) => b[1] - a[1])
      .map(([city, count]) => `  ${city}: ${count}`)
      .join('\n');
    console.log(
      `EO BMF smoke test: ${total} California rows, ${kept} kept, ${review} kept rows for review, ${reviewOnly} reviewed without being kept\n` +
        `By match: ${JSON.stringify(byMatch)}\nBy city_normalized:\n${cityLines}`,
    );

    expect(kept).toBeGreaterThanOrEqual(3000);
    expect(kept).toBeLessThanOrEqual(6000);
    expect(keptOnSharedZipAlone).toBe(0);
    expect(keptPartners.has('770406042')).toBe(true);
    expect(keptPartners.has('392204612')).toBe(true);
    expect(keptPartners.has('208615264')).toBe(true);
  }, 180_000);
});
