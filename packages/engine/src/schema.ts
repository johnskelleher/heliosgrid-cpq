import { z } from 'zod';

/*
 * HeliosGrid CPQ pricing configuration schema.
 * Every commercial variable—hardware costs, regional labor rates, solar yield,
 * volume discount tiers, and margin floors—lives here as versioned data.
 */

const pct = z.number().min(0).max(1);
const money = z.number().min(0);
const id = z.string().min(1).max(64);

export const ProductCategory = z.enum(['panels', 'inverters', 'batteries', 'mounting', 'services']);
export const RoofType = z.enum(['flat_ballast', 'pitched_metal', 'pitched_tile']);

export const Tier = z.object({
  id,
  name: z.string().min(1),
  /** Target margin on equipment selling price: sell = cost / (1 - margin). */
  margin: z.number().min(0).max(0.9),
});

export const CustomerSegment = z.object({
  id,
  label: z.string().min(1),
  tierId: id,
});

export const VolumeBand = z.object({
  id,
  label: z.string().min(1),
  /** Minimum total DC system size (kWp) for this automatic volume discount. */
  minKwp: z.number().min(0),
  discountPct: z.number().min(0).max(0.35),
});

export const WarrantyOption = z.object({
  id,
  label: z.string().min(1),
  years: z.number().int().positive(),
  /** Internal cost per DC kWp. */
  costPerKw: money,
  /** Customer selling price per DC kWp. */
  sellPerKw: money,
});

export const Region = z.object({
  id,
  name: z.string().min(1),
  states: z.string().default(''),
  /** Leading 1-2 digit US ZIP prefixes mapped to this region. */
  zipPrefixes: z.array(z.string().regex(/^\d{1,2}$/)),
  /** Typical annual solar yield (kWh generated per installed kWp per year). */
  irradianceKwhPerKwp: z.number().min(600).max(2400),
  /** Baseline commercial utility electricity rate ($/kWh) for ROI estimates. */
  gridRatePerKwh: z.number().min(0.05).max(1.5),
  /** Fixed crew & equipment mobilization cost ($). */
  mobilizationCost: money,
  mobilizationSell: money,
  /** Installation labor cost & sell per DC kWp ($). */
  laborCostPerKw: money,
  laborSellPerKw: money,
  isDefault: z.boolean().default(false),
});

export const Product = z.object({
  sku: id,
  name: z.string().min(1),
  manufacturer: z.string().default(''),
  spec: z.string().default(''),
  category: ProductCategory,
  unit: z.string().min(1),
  /** Internal wholesale hardware/service cost per unit (USD). */
  unitCost: money,
  /** PV module rated DC power in Watts-peak (panels only). */
  wattPeak: z.number().positive().optional(),
  /** Inverter rated AC output in kW (inverters only). */
  acKw: z.number().positive().optional(),
  /** Battery usable storage capacity in kWh (batteries only). */
  capacityKwh: z.number().positive().optional(),
  /** Physical dimensions in mm for roof layout packing (panels only). */
  widthMm: z.number().positive().optional(),
  lengthMm: z.number().positive().optional(),
  efficiencyPct: z.number().min(5).max(40).optional(),
  /** Compatible roof type for mounting hardware. */
  compatibleRoof: RoofType.optional(),
  weightKg: z.number().nonnegative().default(0),
  quantityStep: z.number().positive().default(1),
  confirmed: z.boolean().default(true),
  active: z.boolean().default(true),
  swatchHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#1e293b'),
});

export const PricingConfig = z.object({
  version: z.number().int().nonnegative(),
  updatedAt: z.string(),
  currency: z.literal('USD').default('USD'),
  taxRate: pct,
  minNetMargin: pct,
  craneAccessCost: money,
  craneAccessSell: money,
  cableCostPerM: money,
  cableSellPerM: money,
  gridUpgradeCost: money,
  gridUpgradeSell: money,
  /** Grid emissions factor in kg CO2e per kWh offset. */
  co2KgPerKwh: z.number().min(0.05).max(1.2).default(0.386),
  roofMultipliers: z.object({
    flat_ballast: z.number().min(0.5).max(2.5),
    pitched_metal: z.number().min(0.5).max(2.5),
    pitched_tile: z.number().min(0.5).max(2.5),
  }),
  tiers: z.array(Tier).min(1),
  segments: z.array(CustomerSegment).min(1),
  volumeBands: z.array(VolumeBand).min(1),
  warranties: z.array(WarrantyOption).min(1),
  regions: z.array(Region).min(1),
  products: z.array(Product),
});

export const Enquiry = z.object({
  segmentId: id,
  zipCode: z.string().max(12).default(''),
  regionId: id.optional(),
  roofType: RoofType.default('flat_ballast'),
  site: z
    .object({
      craneAccess: z.boolean().default(false),
      gridUpgrade: z.boolean().default(false),
      cableRunM: z.number().min(0).max(500).default(25),
    })
    .default({ craneAccess: false, gridUpgrade: false, cableRunM: 25 }),
  lines: z.array(z.object({ sku: id, qty: z.number().min(0) })).max(200),
  terms: z
    .object({
      warrantyId: id.optional(),
      /** Negotiated additional discount on equipment (0 to 25%). */
      discount: z.number().min(0).max(0.25).default(0),
      /** Optional customer-specific utility tariff override ($/kWh). */
      utilityRatePerKwh: z.number().min(0.05).max(1.5).optional(),
    })
    .default({ discount: 0 }),
  /** Optional staff override of the segment's suggested tier. */
  tierId: id.optional(),
});

export type ProductCategory = z.infer<typeof ProductCategory>;
export type RoofType = z.infer<typeof RoofType>;
export type Tier = z.infer<typeof Tier>;
export type CustomerSegment = z.infer<typeof CustomerSegment>;
export type VolumeBand = z.infer<typeof VolumeBand>;
export type WarrantyOption = z.infer<typeof WarrantyOption>;
export type Region = z.infer<typeof Region>;
export type Product = z.infer<typeof Product>;
export type PricingConfig = z.infer<typeof PricingConfig>;
export type Enquiry = z.infer<typeof Enquiry>;
export type EnquiryInput = z.input<typeof Enquiry>;
