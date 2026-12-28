import ExcelJS from 'exceljs';
import { PricingConfig } from '@helios/engine';

/*
 * Bidirectional Excel (.xlsx) pricing rules workbook.
 * Ops/Finance teams can export all commercial rules, edit in Excel or Sheets,
 * and upload for a dry-run validation + human-readable diff before committing
 * a new versioned PricingConfig.
 */

type Row = Record<string, unknown>;
const yes = (v: unknown) => (typeof v === 'boolean' ? v : /^(y|yes|true|1)$/i.test(String(v ?? '').trim()));
const num = (v: unknown) =>
  v === null || v === undefined || v === ''
    ? undefined
    : Number(typeof v === 'object' && v && 'result' in v ? (v as { result: unknown }).result : v);
const str = (v: unknown) =>
  v === null || v === undefined
    ? ''
    : String(typeof v === 'object' && v && 'text' in v ? (v as { text: unknown }).text : v).trim();
const csv = (v: unknown) =>
  str(v)
    .split(/[,\s]+/)
    .map(s => s.trim())
    .filter(Boolean);

interface SheetDef {
  name: string;
  note: string;
  columns: { key: string; header: string; width?: number }[];
  rows: Row[];
}

function buildSheets(c: PricingConfig): SheetDef[] {
  return [
    {
      name: 'Settings',
      note: 'Percentages entered as 0–100 (e.g. 18 for 18%).',
      columns: [
        { key: 'setting', header: 'Setting', width: 34 },
        { key: 'value', header: 'Value', width: 16 },
      ],
      rows: [
        { setting: 'Sales tax rate %', value: +(c.taxRate * 100).toFixed(4) },
        { setting: 'Minimum net margin floor %', value: +(c.minNetMargin * 100).toFixed(4) },
        { setting: 'Crane access cost $', value: c.craneAccessCost },
        { setting: 'Crane access sell $', value: c.craneAccessSell },
        { setting: 'Cable run cost $/m', value: c.cableCostPerM },
        { setting: 'Cable run sell $/m', value: c.cableSellPerM },
        { setting: 'Grid upgrade cost $', value: c.gridUpgradeCost },
        { setting: 'Grid upgrade sell $', value: c.gridUpgradeSell },
        { setting: 'Flat ballast roof multiplier', value: c.roofMultipliers.flat_ballast },
        { setting: 'Pitched metal roof multiplier', value: c.roofMultipliers.pitched_metal },
        { setting: 'Pitched tile roof multiplier', value: c.roofMultipliers.pitched_tile },
      ],
    },
    {
      name: 'Tiers',
      note: 'Equipment selling price = unitCost / (1 - margin).',
      columns: [
        { key: 'id', header: 'Tier ID', width: 16 },
        { key: 'name', header: 'Name', width: 24 },
        { key: 'margin', header: 'Margin %', width: 14 },
      ],
      rows: c.tiers.map(t => ({ id: t.id, name: t.name, margin: +(t.margin * 100).toFixed(4) })),
    },
    {
      name: 'Segments',
      note: 'Customer segments map to a default commercial tier.',
      columns: [
        { key: 'id', header: 'Segment ID', width: 16 },
        { key: 'label', header: 'Label', width: 30 },
        { key: 'tierId', header: 'Tier ID', width: 16 },
      ],
      rows: c.segments,
    },
    {
      name: 'Volume Discounts',
      note: 'Automatic equipment discounts triggered by total installed DC kWp.',
      columns: [
        { key: 'id', header: 'Band ID', width: 14 },
        { key: 'label', header: 'Label', width: 20 },
        { key: 'minKwp', header: 'Min kWp', width: 14 },
        { key: 'discountPct', header: 'Discount %', width: 14 },
      ],
      rows: c.volumeBands.map(b => ({ ...b, discountPct: +(b.discountPct * 100).toFixed(4) })),
    },
    {
      name: 'Warranties',
      note: 'Extended O&M SLA options priced per installed DC kWp.',
      columns: [
        { key: 'id', header: 'Warranty ID', width: 16 },
        { key: 'label', header: 'Label', width: 30 },
        { key: 'years', header: 'Years', width: 10 },
        { key: 'costPerKw', header: 'Cost $/kW', width: 14 },
        { key: 'sellPerKw', header: 'Sell $/kW', width: 14 },
      ],
      rows: c.warranties,
    },
    {
      name: 'Regions',
      note: 'Regional labor rates, crew mobilization, solar yield (kWh/kWp/yr), and utility tariffs.',
      columns: [
        { key: 'id', header: 'Region ID', width: 14 },
        { key: 'name', header: 'Name', width: 24 },
        { key: 'states', header: 'States', width: 24 },
        { key: 'zipPrefixes', header: 'ZIP Prefixes', width: 18 },
        { key: 'irradianceKwhPerKwp', header: 'Yield kWh/kWp', width: 16 },
        { key: 'gridRatePerKwh', header: 'Grid $/kWh', width: 14 },
        { key: 'mobilizationCost', header: 'Mob Cost $', width: 14 },
        { key: 'mobilizationSell', header: 'Mob Sell $', width: 14 },
        { key: 'laborCostPerKw', header: 'Labor Cost $/kW', width: 16 },
        { key: 'laborSellPerKw', header: 'Labor Sell $/kW', width: 16 },
        { key: 'isDefault', header: 'Default', width: 10 },
      ],
      rows: c.regions.map(r => ({
        ...r,
        zipPrefixes: r.zipPrefixes.join(', '),
        isDefault: r.isDefault ? 'yes' : 'no',
      })),
    },
    {
      name: 'Products',
      note: 'Equipment & services catalog. Confirmed = no flags quotes using that SKU.',
      columns: [
        { key: 'sku', header: 'SKU', width: 14 },
        { key: 'name', header: 'Name', width: 34 },
        { key: 'manufacturer', header: 'Manufacturer', width: 16 },
        { key: 'spec', header: 'Spec', width: 30 },
        { key: 'category', header: 'Category', width: 14 },
        { key: 'unit', header: 'Unit', width: 12 },
        { key: 'unitCost', header: 'Unit Cost $', width: 14 },
        { key: 'wattPeak', header: 'Watt Peak', width: 12 },
        { key: 'acKw', header: 'AC kW', width: 10 },
        { key: 'capacityKwh', header: 'Storage kWh', width: 12 },
        { key: 'weightKg', header: 'Weight kg', width: 12 },
        { key: 'quantityStep', header: 'Qty Step', width: 10 },
        { key: 'confirmed', header: 'Confirmed', width: 12 },
        { key: 'active', header: 'Active', width: 10 },
      ],
      rows: c.products.map(p => ({
        ...p,
        confirmed: p.confirmed ? 'yes' : 'no',
        active: p.active ? 'yes' : 'no',
      })),
    },
  ];
}

export async function exportRulesWorkbook(c: PricingConfig): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HeliosGrid CPQ';
  for (const s of buildSheets(c)) {
    const ws = wb.addWorksheet(s.name, { views: [{ state: 'frozen', ySplit: 2 }] });
    ws.getCell('A1').value = s.note;
    ws.getCell('A1').font = { italic: true, color: { argb: 'FF475569' } };
    ws.getRow(2).values = s.columns.map(col => col.header);
    ws.getRow(2).font = { bold: true };
    s.columns.forEach((col, i) => {
      ws.getColumn(i + 1).width = col.width ?? Math.max(12, col.header.length + 2);
    });
    for (const row of s.rows) {
      ws.addRow(s.columns.map(col => row[col.key] ?? null));
    }
  }
  wb.addWorksheet('About').addRows([
    ['HeliosGrid CPQ Pricing Rules', `Version ${c.version} · exported ${new Date().toISOString().slice(0, 10)}`],
    ['Workflow', 'Edit values and upload on the Pricing Rules page. Every row is validated and diffed before saving a new version.'],
  ]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export interface WorkbookCheckResult {
  config?: PricingConfig;
  errors: string[];
  warnings: string[];
  changes: string[];
}

export async function checkRulesWorkbook(bytes: Buffer, current: PricingConfig): Promise<WorkbookCheckResult> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    return { errors: ['File is not a valid Excel (.xlsx) workbook.'], warnings: [], changes: [] };
  }

  const errors: string[] = [];
  const warnings: string[] = [];
  const defs = new Map(buildSheets(current).map(s => [s.name, s]));

  const readSheet = (name: string): Row[] => {
    const ws = wb.getWorksheet(name);
    if (!ws) {
      errors.push(`Missing required "${name}" worksheet.`);
      return [];
    }
    const headers = (ws.getRow(2).values as unknown[]).slice(1).map(str);
    const def = defs.get(name)!;
    const keyFor = (h: string) => def.columns.find(c => c.header.toLowerCase() === h.toLowerCase())?.key;
    const rows: Row[] = [];
    ws.eachRow((row, n) => {
      if (n <= 2) return;
      const vals = (row.values as unknown[]).slice(1);
      if (vals.every(v => str(v) === '')) return;
      const obj: Row = { _row: n };
      headers.forEach((h, i) => {
        const k = keyFor(h);
        if (k) obj[k] = vals[i];
      });
      rows.push(obj);
    });
    return rows;
  };

  const loc = (sheet: string, r: Row) => `${sheet} row ${r._row}`;
  const reqStr = (sheet: string, r: Row, key: string, label: string) => {
    const v = str(r[key]);
    if (!v) errors.push(`${loc(sheet, r)}: ${label} is required.`);
    return v;
  };
  const reqNum = (sheet: string, r: Row, key: string, label: string, min = 0) => {
    const v = num(r[key]);
    if (v === undefined || !Number.isFinite(v) || v < min) {
      errors.push(`${loc(sheet, r)}: ${label} must be a number >= ${min}.`);
      return min;
    }
    return v;
  };

  const settingMap = new Map(readSheet('Settings').map(r => [str(r.setting).toLowerCase(), num(r.value)]));
  const settingVal = (k: string, fb: number) => {
    const v = settingMap.get(k.toLowerCase());
    return v !== undefined && Number.isFinite(v) ? v : fb;
  };

  const tiers = readSheet('Tiers').map(r => ({
    id: reqStr('Tiers', r, 'id', 'Tier ID'),
    name: reqStr('Tiers', r, 'name', 'Name'),
    margin: reqNum('Tiers', r, 'margin', 'Margin %') / 100,
  }));
  const tierIds = new Set(tiers.map(t => t.id));

  const segments = readSheet('Segments').map(r => {
    const seg = {
      id: reqStr('Segments', r, 'id', 'Segment ID'),
      label: reqStr('Segments', r, 'label', 'Label'),
      tierId: reqStr('Segments', r, 'tierId', 'Tier ID'),
    };
    if (seg.tierId && !tierIds.has(seg.tierId)) {
      errors.push(`${loc('Segments', r)}: Tier ID "${seg.tierId}" does not exist on the Tiers sheet.`);
    }
    return seg;
  });

  const volumeBands = readSheet('Volume Discounts').map(r => ({
    id: reqStr('Volume Discounts', r, 'id', 'Band ID'),
    label: reqStr('Volume Discounts', r, 'label', 'Label'),
    minKwp: reqNum('Volume Discounts', r, 'minKwp', 'Min kWp'),
    discountPct: reqNum('Volume Discounts', r, 'discountPct', 'Discount %') / 100,
  }));

  const warranties = readSheet('Warranties').map(r => ({
    id: reqStr('Warranties', r, 'id', 'Warranty ID'),
    label: reqStr('Warranties', r, 'label', 'Label'),
    years: Math.max(1, Math.round(reqNum('Warranties', r, 'years', 'Years', 1))),
    costPerKw: reqNum('Warranties', r, 'costPerKw', 'Cost $/kW'),
    sellPerKw: reqNum('Warranties', r, 'sellPerKw', 'Sell $/kW'),
  }));

  const regions = readSheet('Regions').map(r => {
    const prefixes = csv(r.zipPrefixes);
    const bad = prefixes.filter(p => !/^\d{1,2}$/.test(p));
    if (bad.length) errors.push(`${loc('Regions', r)}: invalid ZIP prefixes (${bad.join(', ')}).`);
    return {
      id: reqStr('Regions', r, 'id', 'Region ID'),
      name: reqStr('Regions', r, 'name', 'Name'),
      states: str(r.states),
      zipPrefixes: prefixes.filter(p => /^\d{1,2}$/.test(p)),
      irradianceKwhPerKwp: reqNum('Regions', r, 'irradianceKwhPerKwp', 'Yield kWh/kWp', 600),
      gridRatePerKwh: reqNum('Regions', r, 'gridRatePerKwh', 'Grid $/kWh', 0.05),
      mobilizationCost: reqNum('Regions', r, 'mobilizationCost', 'Mob Cost $'),
      mobilizationSell: reqNum('Regions', r, 'mobilizationSell', 'Mob Sell $'),
      laborCostPerKw: reqNum('Regions', r, 'laborCostPerKw', 'Labor Cost $/kW'),
      laborSellPerKw: reqNum('Regions', r, 'laborSellPerKw', 'Labor Sell $/kW'),
      isDefault: yes(r.isDefault),
    };
  });
  if (regions.filter(r => r.isDefault).length !== 1) {
    errors.push('Regions: exactly one region must be marked Default = yes.');
  }

  const prevProducts = new Map(current.products.map(p => [p.sku, p]));
  const products = readSheet('Products').map(r => {
    const sku = reqStr('Products', r, 'sku', 'SKU');
    const prev = prevProducts.get(sku);
    return {
      sku,
      name: reqStr('Products', r, 'name', 'Name'),
      manufacturer: str(r.manufacturer),
      spec: str(r.spec),
      category: reqStr('Products', r, 'category', 'Category') as PricingConfig['products'][number]['category'],
      unit: reqStr('Products', r, 'unit', 'Unit'),
      unitCost: reqNum('Products', r, 'unitCost', 'Unit Cost $'),
      wattPeak: num(r.wattPeak) || undefined,
      acKw: num(r.acKw) || undefined,
      capacityKwh: num(r.capacityKwh) || undefined,
      widthMm: prev?.widthMm,
      lengthMm: prev?.lengthMm,
      efficiencyPct: prev?.efficiencyPct,
      compatibleRoof: prev?.compatibleRoof,
      weightKg: num(r.weightKg) ?? 0,
      quantityStep: Math.max(1, num(r.quantityStep) ?? 1),
      confirmed: yes(r.confirmed),
      active: str(r.active) === '' ? true : yes(r.active),
      swatchHex: prev?.swatchHex ?? '#1e293b',
    };
  });

  const dupes = products.map(p => p.sku).filter((s, i, arr) => s && arr.indexOf(s) !== i);
  if (dupes.length) errors.push(`Products: duplicate SKUs found (${[...new Set(dupes)].join(', ')}).`);

  const unconfirmedCount = products.filter(p => !p.confirmed).length;
  if (unconfirmedCount > 0) {
    warnings.push(`${unconfirmedCount} product${unconfirmedCount === 1 ? '' : 's'} marked unconfirmed — quotes using them will display a cost warning.`);
  }

  if (errors.length > 0) return { errors, warnings, changes: [] };

  const candidate = {
    ...current,
    taxRate: settingVal('Sales tax rate %', current.taxRate * 100) / 100,
    minNetMargin: settingVal('Minimum net margin floor %', current.minNetMargin * 100) / 100,
    craneAccessCost: settingVal('Crane access cost $', current.craneAccessCost),
    craneAccessSell: settingVal('Crane access sell $', current.craneAccessSell),
    cableCostPerM: settingVal('Cable run cost $/m', current.cableCostPerM),
    cableSellPerM: settingVal('Cable run sell $/m', current.cableSellPerM),
    gridUpgradeCost: settingVal('Grid upgrade cost $', current.gridUpgradeCost),
    gridUpgradeSell: settingVal('Grid upgrade sell $', current.gridUpgradeSell),
    roofMultipliers: {
      flat_ballast: settingVal('Flat ballast roof multiplier', current.roofMultipliers.flat_ballast),
      pitched_metal: settingVal('Pitched metal roof multiplier', current.roofMultipliers.pitched_metal),
      pitched_tile: settingVal('Pitched tile roof multiplier', current.roofMultipliers.pitched_tile),
    },
    tiers,
    segments,
    volumeBands,
    warranties,
    regions,
    products,
  };

  const parsed = PricingConfig.safeParse(candidate);
  if (!parsed.success) {
    return {
      errors: parsed.error.issues.map(i => `${i.path.join(' > ')}: ${i.message}`),
      warnings,
      changes: [],
    };
  }

  // Human-readable diff summary
  const changes: string[] = [];
  const before = new Map(current.products.map(p => [p.sku, p]));
  const after = new Map(parsed.data.products.map(p => [p.sku, p]));
  const added = [...after.keys()].filter(k => !before.has(k));
  const removed = [...before.keys()].filter(k => !after.has(k));
  if (added.length) changes.push(`Added ${added.length} SKU${added.length === 1 ? '' : 's'}: ${added.join(', ')}`);
  if (removed.length) changes.push(`Removed ${removed.length} SKU${removed.length === 1 ? '' : 's'}: ${removed.join(', ')}`);

  const costDiffs = [...after.values()].filter(
    p => before.has(p.sku) && Math.abs(before.get(p.sku)!.unitCost - p.unitCost) > 1e-6,
  );
  if (costDiffs.length) {
    changes.push(
      `Updated ${costDiffs.length} unit cost${costDiffs.length === 1 ? '' : 's'}: ${costDiffs
        .slice(0, 5)
        .map(p => `${p.sku} ($${before.get(p.sku)!.unitCost} -> $${p.unitCost})`)
        .join(', ')}`,
    );
  }
  for (const [label, a, b] of [
    ['Tiers', current.tiers, parsed.data.tiers],
    ['Segments', current.segments, parsed.data.segments],
    ['Volume Discounts', current.volumeBands, parsed.data.volumeBands],
    ['Warranties', current.warranties, parsed.data.warranties],
    ['Regions', current.regions, parsed.data.regions],
  ] as const) {
    if (JSON.stringify(a) !== JSON.stringify(b)) changes.push(`${label} updated`);
  }
  if (current.minNetMargin !== parsed.data.minNetMargin || current.taxRate !== parsed.data.taxRate) {
    changes.push('Global settings updated');
  }
  if (!changes.length) changes.push('No differences detected from current rules.');

  return { config: parsed.data, errors: [], warnings, changes };
}
