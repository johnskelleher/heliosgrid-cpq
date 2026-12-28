import { describe, expect, it } from 'vitest';
import { computeSiteAreas, defaultConfig, sizeSystemFromAreas, type SitePlanExtraction } from '../src';

const WAREHOUSE_EXTRACTION: SitePlanExtraction = {
  scale: { stated: '1:200 @ A3', method: 'written dimensions' },
  roofZones: [
    {
      name: 'Main Warehouse Roof',
      sheet: 'R-01',
      widthM: 42,
      lengthM: 24,
      setbackM: 1.5,
      azimuthDeg: 180,
      tiltDeg: 0,
      roofType: 'flat_ballast',
      obstructions: [
        { label: 'HVAC RTU', widthM: 3, lengthM: 2, count: 4 },
        { label: 'Skylights', widthM: 2, lengthM: 1.5, count: 6 },
      ],
      unshadedShare: 1,
      optional: false,
      notes: '',
    },
    {
      name: 'Optional Canopy',
      sheet: 'R-01',
      widthM: 18,
      lengthM: 6,
      setbackM: 1,
      azimuthDeg: 0,
      tiltDeg: 5,
      roofType: 'pitched_metal',
      obstructions: [],
      unshadedShare: 0.8,
      optional: true,
      notes: 'Verify structural load',
    },
  ],
  electrical: { mainPanelLocation: 'East Room', estimatedCableRunM: 32, notes: '' },
  assumptions: [],
  warnings: [],
  confidence: 'high',
};

describe('Deterministic site-plan takeoff geometry & system sizing', () => {
  it('calculates exact setback and obstruction deductions while excluding optional zones by default', () => {
    const base = computeSiteAreas(WAREHOUSE_EXTRACTION);
    // (42 - 3) * (24 - 3) = 39 * 21 = 819 m2 - (24 + 18) = 777.0 m2
    expect(base.usableM2).toBe(777);
    expect(base.totalObstructionsM2).toBe(42);
    expect(base.optionalUsableM2).toBe(51.2); // (16 * 4) * 0.8
    expect(base.dominantRoofType).toBe('flat_ballast');

    const withOpt = computeSiteAreas(WAREHOUSE_EXTRACTION, { includeOptional: true });
    expect(withOpt.usableM2).toBe(828.2);
  });

  it('packs PV modules, sizes inverters to target DC:AC ratio, and produces traceable workings', () => {
    const areas = computeSiteAreas(WAREHOUSE_EXTRACTION);
    const panel = defaultConfig.products.find(p => p.sku === 'PV-550M')!;
    const inverter = defaultConfig.products.find(p => p.sku === 'INV-100K')!;
    const mounting = defaultConfig.products.find(p => p.sku === 'MNT-FLAT')!;

    const sized = sizeSystemFromAreas(areas, { panel, inverter, mounting });
    expect(sized.panelCount).toBeGreaterThan(150);
    expect(sized.panelCount % 2).toBe(0);
    expect(sized.dcKwp).toBeCloseTo((sized.panelCount * 550) / 1000, 2);
    expect(sized.acKw).toBeGreaterThanOrEqual(100);
    expect(sized.lines.find(l => l.sku === 'MNT-FLAT')?.qty).toBe(sized.panelCount);
    expect(sized.lines.every(l => l.workings.length > 10)).toBe(true);
  });
});
