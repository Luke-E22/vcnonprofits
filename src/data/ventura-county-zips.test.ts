import { describe, expect, it } from 'vitest';
import {
  PO_BOX_ZIP_SOURCE,
  SHARED_ZIPS,
  VENTURA_COUNTY_PO_BOX_ZIPS,
  VENTURA_COUNTY_ZCTAS,
  VENTURA_COUNTY_ZIPS,
  ZIP_SOURCE,
  isVenturaCountyZip,
  sharedZip,
  sharedZipCounties,
  venturaLandShare,
} from './ventura-county-zips';

describe('Ventura County ZIP list', () => {
  it('cites its sources', () => {
    expect(ZIP_SOURCE.url).toMatch(/^https:\/\/www2\.census\.gov\//);
    expect(ZIP_SOURCE.name).toContain('Census');
    expect(ZIP_SOURCE.accessedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(PO_BOX_ZIP_SOURCE.url).toMatch(/^https:\/\//);
    expect(PO_BOX_ZIP_SOURCE.accessedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('holds five-digit ZIPs with no duplicates', () => {
    const all = [...VENTURA_COUNTY_ZIPS, ...Object.keys(SHARED_ZIPS)];
    for (const zip of all) expect(zip).toMatch(/^\d{5}$/);
    expect(new Set(all).size).toBe(all.length);
    expect(VENTURA_COUNTY_ZIPS).toHaveLength(
      VENTURA_COUNTY_ZCTAS.length + VENTURA_COUNTY_PO_BOX_ZIPS.length,
    );
  });

  it('keeps shared ZIPs out of the plain county list', () => {
    for (const zip of Object.keys(SHARED_ZIPS)) {
      expect(isVenturaCountyZip(zip)).toBe(false);
      expect(sharedZip(zip)).not.toBeNull();
      expect(SHARED_ZIPS[zip].areaLandInVentura).toBeLessThan(SHARED_ZIPS[zip].areaLand);
    }
  });

  it('has the founding partners and the main city ZIPs', () => {
    for (const zip of ['93003', '93001', '93030', '93065', '91360', '91320', '91377', '93002']) {
      expect(isVenturaCountyZip(zip)).toBe(true);
    }
    expect(sharedZip('91362')?.counties).toEqual(['Los Angeles County']);
    expect(sharedZip('91361')?.counties).toEqual(['Los Angeles County']);
    expect(sharedZip('93013')?.counties).toEqual(['Santa Barbara County']);
    expect(sharedZipCounties('93252')).toBe(
      'Kern County, San Luis Obispo County and Santa Barbara County',
    );
    expect(sharedZipCounties('93003')).toBeNull();
  });

  it('leaves out ZIPs the Census file does not place in the county', () => {
    for (const zip of ['93067', '91301', '93101', '90210']) {
      expect(isVenturaCountyZip(zip)).toBe(false);
      expect(sharedZip(zip)).toBeNull();
    }
    expect(isVenturaCountyZip(null)).toBe(false);
  });

  it('reports the land share inside the county', () => {
    const share = venturaLandShare('91362');
    expect(share).not.toBeNull();
    expect(share as number).toBeGreaterThan(0.9);
    expect(venturaLandShare('91311') as number).toBeLessThan(0.05);
    expect(venturaLandShare('93003')).toBeNull();
  });
});
