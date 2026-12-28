import { describe, expect, it } from 'vitest';
import { defaultConfig, Enquiry, priceEnquiry, resolveRegion, volumeBandForKwp } from '../src';

describe('HeliosGrid deterministic solar pricing engine', () => {
  it('produces identical penny-accurate output across repeated runs', () => {
    const enquiry = Enquiry.parse({
      segmentId: 'industrial',
      zipCode: '95131',
      roofType: 'flat_ballast',
      site: { craneAccess: true, gridUpgrade: false, cableRunM: 30 },
      lines: [
        { sku: 'PV-550M', qty: 180 },
        { sku: 'INV-100K', qty: 1 },
        { sku: 'MNT-FLAT', qty: 180 },
        { sku: 'BESS-215', qty: 1 },
      ],
      terms: { warrantyId: 'pro-10', discount: 0.02 },
    });

    const a = priceEnquiry(enquiry, defaultConfig);
    const b = priceEnquiry(enquiry, defaultConfig);
    expect(a).toEqual(b);
    expect(a.region.id).toBe('west');
    expect(a.metrics.dcKwp).toBe(99);
    expect(a.metrics.acKw).toBe(100);
    expect(a.metrics.dcAcRatio).toBe(0.99);
    expect(a.metrics.storageKwh).toBe(215);
    expect(a.volumeBand.id).toBe('vb-75');
    expect(a.selected.volumeDiscount).toBeGreaterThan(0);
    expect(a.performance.annualMwh).toBeGreaterThan(140);
    expect(a.performance.simplePaybackYears).toBeGreaterThan(2);
  });

  it('merges duplicate SKUs and resolves regional ZIP prefixes', () => {
    const r = resolveRegion('85043', undefined, defaultConfig.regions);
    expect(r.id).toBe('southwest');

    const enquiry = Enquiry.parse({
      segmentId: 'epc',
      zipCode: '85043',
      roofType: 'pitched_metal',
      lines: [
        { sku: 'PV-620B', qty: 100 },
        { sku: 'PV-620B', qty: 50 },
        { sku: 'INV-100K', qty: 1 },
        { sku: 'MNT-METAL', qty: 150 },
      ],
    });
    const res = priceEnquiry(enquiry, defaultConfig);
    expect(res.lines.find(l => l.sku === 'PV-620B')?.qty).toBe(150);
    expect(res.metrics.dcKwp).toBe(93);
  });

  it('flags electrical sizing & roof-mount compatibility warnings', () => {
    const enquiry = Enquiry.parse({
      segmentId: 'industrial',
      zipCode: '60601',
      roofType: 'pitched_metal',
      lines: [
        { sku: 'PV-620B', qty: 200 }, // 124 kWp
        { sku: 'INV-50K', qty: 1 }, // 50 kW AC => DC:AC = 2.48
        { sku: 'MNT-FLAT', qty: 200 }, // mismatched for pitched_metal
      ],
    });
    const res = priceEnquiry(enquiry, defaultConfig);
    const codes = res.warnings.map(w => w.code);
    expect(codes).toContain('dc-ac-high');
    expect(codes).toContain('roof-mount-mismatch');
  });

  it('flags below-margin-floor when discount compresses net margin below 18%', () => {
    const enquiry = Enquiry.parse({
      segmentId: 'epc',
      zipCode: '85043',
      roofType: 'flat_ballast',
      lines: [
        { sku: 'PV-620B', qty: 400 },
        { sku: 'INV-100K', qty: 2 },
        { sku: 'MNT-FLAT', qty: 400 },
      ],
      terms: { discount: 0.18 },
    });
    const res = priceEnquiry(enquiry, defaultConfig);
    expect(res.selected.belowFloor).toBe(true);
    expect(res.warnings.some(w => w.code === 'below-margin-floor')).toBe(true);
  });

  it('selects correct volume discount tier across kWp thresholds', () => {
    expect(volumeBandForKwp(40, defaultConfig.volumeBands).discountPct).toBe(0);
    expect(volumeBandForKwp(80, defaultConfig.volumeBands).discountPct).toBe(0.03);
    expect(volumeBandForKwp(260, defaultConfig.volumeBands).discountPct).toBe(0.06);
    expect(volumeBandForKwp(600, defaultConfig.volumeBands).discountPct).toBe(0.09);
  });
});
