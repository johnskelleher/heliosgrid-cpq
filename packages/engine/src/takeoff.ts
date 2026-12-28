import type { Product, RoofType } from './schema';

/*
 * Deterministic site-plan takeoff arithmetic.
 * Vision AI models ONLY report measured roof dimensions, setbacks,
 * obstructions, and orientation in metres/degrees. Every usable area,
 * panel count, inverter count, and mounting kit quantity is calculated
 * deterministically here so every number is auditable back to a dimension.
 */

export interface RoofObstruction {
  label: string;
  widthM: number;
  lengthM: number;
  count: number;
}

export interface TakeoffRoofZone {
  name: string;
  sheet: string;
  /** Width of the roof zone in metres (typically E-W span). */
  widthM: number;
  /** Length/depth of the roof zone in metres (typically N-S span). */
  lengthM: number;
  /** Fire-code perimeter setback in metres (e.g. 1.2m or 1.5m). */
  setbackM: number;
  /** Compass azimuth in degrees (180 = due South, 90 = East, 270 = West). */
  azimuthDeg: number;
  /** Roof tilt in degrees (0 = flat). */
  tiltDeg: number;
  roofType: RoofType;
  obstructions: RoofObstruction[];
  /** Unshaded fraction (0 to 1, e.g. 0.95 = 5% shading loss). */
  unshadedShare: number;
  /** True when the zone's structural suitability or scope is uncertain. */
  optional?: boolean;
  notes: string;
}

export interface SitePlanExtraction {
  scale: { stated: string; method: string };
  roofZones: TakeoffRoofZone[];
  electrical: {
    mainPanelLocation: string;
    estimatedCableRunM: number;
    notes: string;
  };
  assumptions: string[];
  warnings: string[];
  confidence: 'high' | 'medium' | 'low';
}

export interface ComputedRoofZone {
  name: string;
  sheet: string;
  roofType: RoofType;
  azimuthDeg: number;
  tiltDeg: number;
  optional: boolean;
  grossM2: number;
  envelopeM2: number;
  obstructionsM2: number;
  usableM2: number;
  orientationFactor: number;
}

export interface SiteAreas {
  zones: ComputedRoofZone[];
  totalGrossM2: number;
  totalObstructionsM2: number;
  usableM2: number;
  optionalUsableM2: number;
  dominantRoofType: RoofType;
  estimatedCableRunM: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const pos = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

/**
 * Simple deterministic orientation derate relative to due South (180°).
 * Flat roofs use tilted ballast racking oriented South (0.94).
 */
export function orientationFactor(azimuthDeg: number, tiltDeg: number): number {
  if (tiltDeg <= 2) return 0.94;
  const deltaRad = (Math.abs(((azimuthDeg - 180 + 540) % 360) - 180) * Math.PI) / 180;
  const azFactor = 0.8 + 0.2 * Math.cos(deltaRad);
  const tiltPenalty = Math.max(0.85, 1 - Math.abs(tiltDeg - 20) * 0.004);
  return r2(Math.min(1, Math.max(0.65, azFactor * tiltPenalty)));
}

export function computeSiteAreas(
  extraction: SitePlanExtraction,
  opts: { includeOptional?: boolean } = {},
): SiteAreas {
  const zones: ComputedRoofZone[] = extraction.roofZones.map(z => {
    const w = pos(z.widthM);
    const l = pos(z.lengthM);
    const sb = Math.min(Math.min(w, l) / 2, pos(z.setbackM));
    const gross = w * l;
    const envelope = Math.max(0, w - 2 * sb) * Math.max(0, l - 2 * sb);
    const obs = (z.obstructions ?? []).reduce(
      (sum, o) => sum + pos(o.widthM) * pos(o.lengthM) * Math.max(0, Math.round(o.count)),
      0,
    );
    const share = Math.min(1, Math.max(0, Number.isFinite(z.unshadedShare) ? z.unshadedShare : 1));
    const usable = Math.max(0, envelope - obs) * share;

    return {
      name: z.name,
      sheet: z.sheet,
      roofType: z.roofType,
      azimuthDeg: z.azimuthDeg,
      tiltDeg: z.tiltDeg,
      optional: z.optional === true,
      grossM2: r2(gross),
      envelopeM2: r2(envelope),
      obstructionsM2: r2(obs),
      usableM2: r2(usable),
      orientationFactor: orientationFactor(z.azimuthDeg, z.tiltDeg),
    };
  });

  const counted = zones.filter(z => !z.optional || opts.includeOptional);
  const roofAreaByType = new Map<RoofType, number>();
  for (const z of counted) {
    roofAreaByType.set(z.roofType, (roofAreaByType.get(z.roofType) ?? 0) + z.usableM2);
  }
  const dominantRoofType =
    [...roofAreaByType.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'flat_ballast';

  return {
    zones,
    totalGrossM2: r2(counted.reduce((s, z) => s + z.grossM2, 0)),
    totalObstructionsM2: r2(counted.reduce((s, z) => s + z.obstructionsM2, 0)),
    usableM2: r2(counted.reduce((s, z) => s + z.usableM2, 0)),
    optionalUsableM2: r2(zones.filter(z => z.optional).reduce((s, z) => s + z.usableM2, 0)),
    dominantRoofType,
    estimatedCableRunM: Math.max(10, Math.round(pos(extraction.electrical?.estimatedCableRunM || 30))),
  };
}

export interface SizedLine {
  role: 'panels' | 'inverters' | 'mounting' | 'batteries' | 'services';
  sku: string;
  qty: number;
  workings: string;
}

export interface SizedSystem {
  lines: SizedLine[];
  panelCount: number;
  dcKwp: number;
  acKw: number;
  roofType: RoofType;
  cableRunM: number;
  warnings: string[];
}

/**
 * Row-spacing & walkway packing multiplier (ground coverage ratio inverse).
 * Flat ballasted tilted arrays need inter-row clearance to prevent shading.
 */
const PACKING_FACTOR: Record<RoofType, number> = {
  flat_ballast: 1.45,
  pitched_metal: 1.08,
  pitched_tile: 1.12,
};

export function sizeSystemFromAreas(
  areas: SiteAreas,
  choice: {
    panel: Product;
    inverter: Product;
    mounting?: Product;
    battery?: Product;
    batteryQty?: number;
    includeEngineering?: Product;
    targetDcAcRatio?: number;
    utilizationPct?: number;
  },
): SizedSystem {
  const warnings: string[] = [];
  const lines: SizedLine[] = [];
  const targetRatio = choice.targetDcAcRatio ?? 1.2;
  const utilization = Math.min(1, Math.max(0.4, (choice.utilizationPct ?? 90) / 100));

  const panelAreaM2 =
    choice.panel.widthMm && choice.panel.lengthMm
      ? (choice.panel.widthMm * choice.panel.lengthMm) / 1_000_000
      : 2.58;

  let totalPanels = 0;
  const zoneBreakdown: string[] = [];
  const counted = areas.zones.filter(z => z.usableM2 > 0 && (!z.optional || areas.usableM2 > 0));
  // Match counted zones consistent with areas.usableM2
  const activeZones = areas.zones.filter(
    z => z.usableM2 > 0 && (!z.optional || areas.usableM2 > areas.zones.filter(x => !x.optional).reduce((s, x) => s + x.usableM2, 0)),
  );
  const usedZones = activeZones.length > 0 ? activeZones : counted.filter(z => !z.optional);

  for (const z of usedZones) {
    const footprint = panelAreaM2 * PACKING_FACTOR[z.roofType];
    const fit = Math.floor((z.usableM2 * utilization) / footprint);
    if (fit > 0) {
      totalPanels += fit;
      zoneBreakdown.push(`${z.name}: ${fit} panels (${z.usableM2} m²)`);
    }
  }

  // Round to clean even string multiples (step of 2 panels).
  totalPanels = Math.floor(totalPanels / 2) * 2;
  if (totalPanels <= 0) {
    warnings.push('Usable roof area is too small for the selected PV module.');
    return { lines: [], panelCount: 0, dcKwp: 0, acKw: 0, roofType: areas.dominantRoofType, cableRunM: areas.estimatedCableRunM, warnings };
  }

  const dcKwp = r2((totalPanels * (choice.panel.wattPeak ?? 550)) / 1000);
  lines.push({
    role: 'panels',
    sku: choice.panel.sku,
    qty: totalPanels,
    workings: `${zoneBreakdown.join('; ')} → ${totalPanels} × ${choice.panel.wattPeak}Wp = ${dcKwp} kWp DC (${Math.round(utilization * 100)}% fill)`,
  });

  const invKw = choice.inverter.acKw ?? 50;
  const invQty = Math.max(1, Math.ceil(dcKwp / (invKw * targetRatio)));
  const acKw = r2(invQty * invKw);
  lines.push({
    role: 'inverters',
    sku: choice.inverter.sku,
    qty: invQty,
    workings: `${dcKwp} kWp DC ÷ (${invKw} kW × ${targetRatio} target DC:AC) → ${invQty} × ${invKw}kW = ${acKw} kW AC (ratio ${(dcKwp / acKw).toFixed(2)})`,
  });

  if (choice.mounting) {
    lines.push({
      role: 'mounting',
      sku: choice.mounting.sku,
      qty: totalPanels,
      workings: `1 mounting kit per module (${totalPanels} kits for ${areas.dominantRoofType.replace('_', ' ')})`,
    });
  }

  if (choice.battery && (choice.batteryQty ?? 0) > 0) {
    const bq = Math.round(choice.batteryQty!);
    lines.push({
      role: 'batteries',
      sku: choice.battery.sku,
      qty: bq,
      workings: `${bq} × ${choice.battery.capacityKwh ?? 0} kWh commercial BESS cabinet${bq === 1 ? '' : 's'}`,
    });
  }

  if (choice.includeEngineering) {
    lines.push({
      role: 'services',
      sku: choice.includeEngineering.sku,
      qty: 1,
      workings: 'PE structural + electrical stamp package for commercial permitting',
    });
  }

  return {
    lines,
    panelCount: totalPanels,
    dcKwp,
    acKw,
    roofType: areas.dominantRoofType,
    cableRunM: areas.estimatedCableRunM,
    warnings,
  };
}
