import type { PricingConfig, QuoteResult, TierTotals } from '@helios/engine';
import type { Quote } from './quotes';

/*
 * Server-side commercial redaction for Sales users.
 * Hardware wholesale costs, internal labor/mobilization costs, target margin
 * curves, and net margin figures are zeroed before leaving the API—so browser
 * DevTools never expose internal economics to lower-privilege roles.
 */

const redactTier = (t: TierTotals): TierTotals => ({
  ...t,
  margin: 0,
  equipmentCost: 0,
  installationCost: 0,
  warrantyCost: 0,
  totalCost: 0,
  grossMargin: 0,
  netMarginPct: 0,
});

export function redactResult(r: QuoteResult): QuoteResult {
  return {
    ...r,
    region: {
      ...r.region,
      mobilizationCost: 0,
      laborCostPerKw: 0,
    },
    lines: r.lines.map(l => ({ ...l, unitCost: 0, cost: 0 })),
    installationItems: r.installationItems.map(i => ({ ...i, cost: 0 })),
    tiers: r.tiers.map(redactTier),
    selected: redactTier(r.selected),
    warnings: r.warnings.map(w =>
      w.code === 'below-margin-floor'
        ? { ...w, message: 'Below margin floor — a Sales Manager must approve this quote before sending.' }
        : w,
    ),
  };
}

export function redactConfig(c: PricingConfig): PricingConfig {
  return {
    ...c,
    minNetMargin: 0,
    craneAccessCost: 0,
    cableCostPerM: 0,
    gridUpgradeCost: 0,
    tiers: c.tiers.map(t => ({ ...t, margin: 0 })),
    warranties: c.warranties.map(w => ({ ...w, costPerKw: 0 })),
    regions: c.regions.map(r => ({ ...r, mobilizationCost: 0, laborCostPerKw: 0 })),
    products: c.products.map(p => ({ ...p, unitCost: 0 })),
  };
}

export const redactQuote = (q: Quote): Quote => ({ ...q, result: redactResult(q.result) });
