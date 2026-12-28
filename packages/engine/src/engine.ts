import type { Enquiry, PricingConfig, Product, Region, RoofType, VolumeBand } from './schema';

/*
 * HeliosGrid deterministic pricing & solar performance engine.
 * Pure TypeScript, zero I/O: produces identical penny-accurate results
 * in the browser, on the API server, and behind the MCP agent endpoint.
 */

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

export type WarningCode =
  | 'unknown-sku'
  | 'inactive-product'
  | 'unconfirmed-cost'
  | 'no-inverter'
  | 'no-mounting'
  | 'dc-ac-high'
  | 'dc-ac-low'
  | 'roof-mount-mismatch'
  | 'zip-missing'
  | 'below-margin-floor';

export interface QuoteWarning {
  code: WarningCode;
  message: string;
  sku?: string;
}

export interface PricedLine {
  sku: string;
  name: string;
  manufacturer: string;
  spec: string;
  category: Product['category'];
  unit: string;
  qty: number;
  weightKg: number;
  dcKwp: number;
  acKw: number;
  storageKwh: number;
  unitCost: number;
  cost: number;
  /** Selling price per unit by tier ID. */
  unitSell: Record<string, number>;
  /** Extended selling price by tier ID. */
  lineSell: Record<string, number>;
  confirmed: boolean;
}

export interface InstallationItem {
  code: string;
  label: string;
  detail: string;
  cost: number;
  sell: number;
}

export interface SystemMetrics {
  panelCount: number;
  dcKwp: number;
  acKw: number;
  dcAcRatio: number | null;
  storageKwh: number;
  totalWeightKg: number;
  roofType: RoofType;
  roofMultiplier: number;
}

export interface SolarPerformance {
  irradianceKwhPerKwp: number;
  utilityRatePerKwh: number;
  annualKwh: number;
  annualMwh: number;
  annualSavingsUsd: number;
  simplePaybackYears: number | null;
  co2TonnesPerYear: number;
  twentyFiveYearSavingsUsd: number;
}

export interface TierTotals {
  tierId: string;
  name: string;
  margin: number;
  equipmentGross: number;
  volumeDiscount: number;
  manualDiscount: number;
  equipmentNet: number;
  installation: number;
  warranty: number;
  subtotalExTax: number;
  tax: number;
  total: number;
  equipmentCost: number;
  installationCost: number;
  warrantyCost: number;
  totalCost: number;
  grossMargin: number;
  netMarginPct: number;
  pricePerWattUsd: number | null;
  belowFloor: boolean;
}

export interface QuoteResult {
  configVersion: number;
  zipCode: string;
  region: Region;
  volumeBand: VolumeBand;
  metrics: SystemMetrics;
  lines: PricedLine[];
  installationItems: InstallationItem[];
  tiers: TierTotals[];
  suggestedTierId: string;
  selectedTierId: string;
  selected: TierTotals;
  performance: SolarPerformance;
  warnings: QuoteWarning[];
}

export function normaliseZip(raw: string): string {
  return raw.replace(/[^0-9]/g, '').slice(0, 5);
}

export function resolveRegion(zipCode: string, regionId: string | undefined, regions: Region[]): Region {
  if (regionId) {
    const explicit = regions.find(r => r.id === regionId);
    if (explicit) return explicit;
  }
  const clean = normaliseZip(zipCode);
  if (clean.length >= 1) {
    const two = clean.slice(0, 2);
    const one = clean.slice(0, 1);
    const match =
      regions.find(r => r.zipPrefixes.includes(two)) ??
      regions.find(r => r.zipPrefixes.includes(one));
    if (match) return match;
  }
  return regions.find(r => r.isDefault) ?? regions[0]!;
}

export function volumeBandForKwp(dcKwp: number, bands: VolumeBand[]): VolumeBand {
  const sorted = [...bands].sort((a, b) => b.minKwp - a.minKwp);
  return sorted.find(b => dcKwp >= b.minKwp) ?? sorted[sorted.length - 1]!;
}

const ROOF_YIELD_FACTOR: Record<RoofType, number> = {
  flat_ballast: 0.94,
  pitched_metal: 1.0,
  pitched_tile: 0.98,
};

const ROOF_LABEL: Record<RoofType, string> = {
  flat_ballast: 'Flat ballasted roof',
  pitched_metal: 'Pitched standing-seam metal roof',
  pitched_tile: 'Pitched tile roof',
};

export function priceEnquiry(enquiry: Enquiry, config: PricingConfig): QuoteResult {
  const warnings: QuoteWarning[] = [];
  const productMap = new Map<string, Product>(config.products.map(p => [p.sku, p]));

  // 1. Merge duplicate SKUs and validate catalog presence.
  const qtyBySku = new Map<string, number>();
  for (const line of enquiry.lines) {
    if (line.qty <= 0) continue;
    const prod = productMap.get(line.sku);
    if (!prod) {
      warnings.push({ code: 'unknown-sku', sku: line.sku, message: `SKU ${line.sku} is not in the catalog.` });
      continue;
    }
    if (!prod.active) {
      warnings.push({ code: 'inactive-product', sku: line.sku, message: `${prod.name} (${line.sku}) is inactive.` });
      continue;
    }
    qtyBySku.set(line.sku, (qtyBySku.get(line.sku) ?? 0) + line.qty);
  }

  // 2. Price each equipment/service line across every commercial tier.
  const lines: PricedLine[] = [];
  let panelCount = 0;
  let mountingCount = 0;
  let dcKwp = 0;
  let acKw = 0;
  let storageKwh = 0;
  let totalWeightKg = 0;

  for (const [sku, qty] of qtyBySku) {
    const p = productMap.get(sku)!;
    const lineDcKwp = p.wattPeak ? round4((p.wattPeak * qty) / 1000) : 0;
    const lineAcKw = p.acKw ? round2(p.acKw * qty) : 0;
    const lineStorageKwh = p.capacityKwh ? round2(p.capacityKwh * qty) : 0;
    const lineWeightKg = round2(p.weightKg * qty);

    if (p.category === 'panels') panelCount += qty;
    if (p.category === 'mounting') {
      mountingCount += qty;
      if (p.compatibleRoof && p.compatibleRoof !== enquiry.roofType) {
        warnings.push({
          code: 'roof-mount-mismatch',
          sku: p.sku,
          message: `${p.name} is for ${ROOF_LABEL[p.compatibleRoof].toLowerCase()}, but site roof is ${ROOF_LABEL[enquiry.roofType].toLowerCase()}.`,
        });
      }
    }
    if (!p.confirmed) {
      warnings.push({ code: 'unconfirmed-cost', sku: p.sku, message: `${p.name} uses an unconfirmed supplier cost.` });
    }

    dcKwp += lineDcKwp;
    acKw += lineAcKw;
    storageKwh += lineStorageKwh;
    totalWeightKg += lineWeightKg;

    const unitSell: Record<string, number> = {};
    const lineSell: Record<string, number> = {};
    for (const tier of config.tiers) {
      const sell = p.unitCost / (1 - tier.margin);
      unitSell[tier.id] = round4(sell);
      lineSell[tier.id] = round2(sell * qty);
    }

    lines.push({
      sku: p.sku,
      name: p.name,
      manufacturer: p.manufacturer,
      spec: p.spec,
      category: p.category,
      unit: p.unit,
      qty,
      weightKg: lineWeightKg,
      dcKwp: lineDcKwp,
      acKw: lineAcKw,
      storageKwh: lineStorageKwh,
      unitCost: round4(p.unitCost),
      cost: round2(p.unitCost * qty),
      unitSell,
      lineSell,
      confirmed: p.confirmed,
    });
  }

  dcKwp = round2(dcKwp);
  acKw = round2(acKw);
  storageKwh = round2(storageKwh);
  totalWeightKg = round2(totalWeightKg);

  const dcAcRatio = dcKwp > 0 && acKw > 0 ? round2(dcKwp / acKw) : null;
  if (dcKwp > 0 && acKw === 0) {
    warnings.push({ code: 'no-inverter', message: 'PV modules quoted with no inverter capacity.' });
  } else if (dcAcRatio !== null && dcAcRatio > 1.35) {
    warnings.push({
      code: 'dc-ac-high',
      message: `DC:AC ratio is ${dcAcRatio.toFixed(2)} (>1.35). Consider adding inverter capacity to avoid clipping.`,
    });
  } else if (dcAcRatio !== null && dcAcRatio < 0.9) {
    warnings.push({
      code: 'dc-ac-low',
      message: `DC:AC ratio is ${dcAcRatio.toFixed(2)} (<0.90). Inverters may be oversized for the array.`,
    });
  }
  if (panelCount > 0 && mountingCount === 0) {
    warnings.push({ code: 'no-mounting', message: 'PV modules quoted without roof mounting hardware.' });
  }

  // 3. Regional install, mobilization, and site engineering items.
  const zipCode = normaliseZip(enquiry.zipCode ?? '');
  if (!zipCode && !enquiry.regionId && lines.length > 0) {
    warnings.push({ code: 'zip-missing', message: 'No ZIP code provided; using default region for labor and solar yield.' });
  }
  const region = resolveRegion(zipCode, enquiry.regionId, config.regions);
  const roofMultiplier = config.roofMultipliers[enquiry.roofType] ?? 1;
  const installationItems: InstallationItem[] = [];

  if (dcKwp > 0 || storageKwh > 0) {
    installationItems.push({
      code: 'INST-MOB',
      label: `Crew mobilization (${region.name})`,
      detail: 'Site safety setup, telemetry commissioning & QA',
      cost: round2(region.mobilizationCost),
      sell: round2(region.mobilizationSell),
    });
  }
  if (dcKwp > 0) {
    installationItems.push({
      code: 'INST-LAB',
      label: `Commercial PV installation (${ROOF_LABEL[enquiry.roofType]})`,
      detail: `${dcKwp.toFixed(1)} kWp × ${roofMultiplier.toFixed(2)}× roof factor`,
      cost: round2(dcKwp * region.laborCostPerKw * roofMultiplier),
      sell: round2(dcKwp * region.laborSellPerKw * roofMultiplier),
    });
  }
  if (enquiry.site.cableRunM > 0 && (dcKwp > 0 || storageKwh > 0)) {
    installationItems.push({
      code: 'INST-CBL',
      label: 'Conduit & DC/AC feeder run',
      detail: `${enquiry.site.cableRunM} m trench/tray run to main switchgear`,
      cost: round2(enquiry.site.cableRunM * config.cableCostPerM),
      sell: round2(enquiry.site.cableRunM * config.cableSellPerM),
    });
  }
  if (enquiry.site.craneAccess) {
    installationItems.push({
      code: 'INST-CRN',
      label: 'Crane & rooftop hoist lift',
      detail: 'Rigging, street permit & certified operator',
      cost: round2(config.craneAccessCost),
      sell: round2(config.craneAccessSell),
    });
  }
  if (enquiry.site.gridUpgrade) {
    installationItems.push({
      code: 'INST-GRD',
      label: 'Main switchgear / interconnection upgrade',
      detail: 'Breaker retrofit, CT metering & utility witness test',
      cost: round2(config.gridUpgradeCost),
      sell: round2(config.gridUpgradeSell),
    });
  }

  // 4. Volume discount band, warranty SLA, and tier totals.
  const volumeBand = volumeBandForKwp(dcKwp, config.volumeBands);
  const warranty = config.warranties.find(w => w.id === enquiry.terms.warrantyId) ?? config.warranties[0]!;
  const warrantyCost = dcKwp > 0 ? round2(dcKwp * warranty.costPerKw) : 0;
  const warrantySell = dcKwp > 0 ? round2(dcKwp * warranty.sellPerKw) : 0;

  const equipmentCost = round2(lines.reduce((acc, l) => acc + l.cost, 0));
  const installationCost = round2(installationItems.reduce((acc, i) => acc + i.cost, 0));
  const installationSell = round2(installationItems.reduce((acc, i) => acc + i.sell, 0));
  const totalCost = round2(equipmentCost + installationCost + warrantyCost);

  const manualDiscountPct = enquiry.terms.discount ?? 0;

  const tiers: TierTotals[] = config.tiers.map(t => {
    const equipmentGross = round2(lines.reduce((acc, l) => acc + (l.lineSell[t.id] ?? 0), 0));
    const volumeDiscount = round2(equipmentGross * volumeBand.discountPct);
    const afterVol = round2(equipmentGross - volumeDiscount);
    const manualDiscount = round2(afterVol * manualDiscountPct);
    const equipmentNet = round2(afterVol - manualDiscount);
    const subtotalExTax = round2(equipmentNet + installationSell + warrantySell);
    const tax = round2(subtotalExTax * config.taxRate);
    const total = round2(subtotalExTax + tax);
    const grossMargin = round2(subtotalExTax - totalCost);
    const netMarginPct = subtotalExTax > 0 ? round4(grossMargin / subtotalExTax) : 0;
    const pricePerWattUsd = dcKwp > 0 ? round2(subtotalExTax / (dcKwp * 1000)) : null;

    return {
      tierId: t.id,
      name: t.name,
      margin: t.margin,
      equipmentGross,
      volumeDiscount,
      manualDiscount,
      equipmentNet,
      installation: installationSell,
      warranty: warrantySell,
      subtotalExTax,
      tax,
      total,
      equipmentCost,
      installationCost,
      warrantyCost,
      totalCost,
      grossMargin,
      netMarginPct,
      pricePerWattUsd,
      belowFloor: subtotalExTax > 0 && netMarginPct < config.minNetMargin,
    };
  });

  const suggestedTierId =
    config.segments.find(s => s.id === enquiry.segmentId)?.tierId ?? config.tiers[0]!.id;
  const selectedTierId = config.tiers.some(t => t.id === enquiry.tierId)
    ? enquiry.tierId!
    : suggestedTierId;
  const selected = tiers.find(t => t.tierId === selectedTierId) ?? tiers[0]!;

  if (selected.belowFloor) {
    warnings.push({
      code: 'below-margin-floor',
      message: `Net margin ${(selected.netMarginPct * 100).toFixed(1)}% is below the ${(config.minNetMargin * 100).toFixed(1)}% floor and requires manager approval.`,
    });
  }

  // 5. Deterministic solar yield & financial ROI modeling.
  const utilityRatePerKwh = enquiry.terms.utilityRatePerKwh ?? region.gridRatePerKwh;
  const yieldFactor = ROOF_YIELD_FACTOR[enquiry.roofType] ?? 0.96;
  const annualKwh = Math.round(dcKwp * region.irradianceKwhPerKwp * yieldFactor);
  const annualMwh = round2(annualKwh / 1000);
  const annualSavingsUsd = round2(annualKwh * utilityRatePerKwh);
  const simplePaybackYears =
    annualSavingsUsd > 0 && selected.subtotalExTax > 0
      ? round2(selected.subtotalExTax / annualSavingsUsd)
      : null;
  const co2TonnesPerYear = round2((annualKwh * config.co2KgPerKwh) / 1000);

  // 25-year cumulative savings assuming 0.5%/yr linear module degradation and 2%/yr utility escalation.
  let twentyFiveYearSavingsUsd = 0;
  for (let yr = 0; yr < 25; yr++) {
    const prod = annualKwh * Math.pow(0.995, yr);
    const rate = utilityRatePerKwh * Math.pow(1.02, yr);
    twentyFiveYearSavingsUsd += prod * rate;
  }
  twentyFiveYearSavingsUsd = round2(twentyFiveYearSavingsUsd);

  return {
    configVersion: config.version,
    zipCode,
    region,
    volumeBand,
    metrics: {
      panelCount,
      dcKwp,
      acKw,
      dcAcRatio,
      storageKwh,
      totalWeightKg,
      roofType: enquiry.roofType,
      roofMultiplier,
    },
    lines,
    installationItems,
    tiers,
    suggestedTierId,
    selectedTierId,
    selected,
    performance: {
      irradianceKwhPerKwp: region.irradianceKwhPerKwp,
      utilityRatePerKwh,
      annualKwh,
      annualMwh,
      annualSavingsUsd,
      simplePaybackYears,
      co2TonnesPerYear,
      twentyFiveYearSavingsUsd,
    },
    warnings,
  };
}
