import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import {
  computeSiteAreas,
  Enquiry,
  priceEnquiry,
  RoofType,
  sizeSystemFromAreas,
  type QuoteResult,
} from '@helios/engine';
import type { CrmAdapter } from './crm';
import { Customer, saveQuote } from './quotes';
import type { Store } from './store';

/*
 * Stateless Streamable HTTP MCP Server for AI Agents.
 *
 * Security & correctness invariants:
 *  1. External agents NEVER compute prices or solar yield themselves.
 *  2. External agents NEVER receive hardware cost, labor cost, or margin %.
 *  3. Draft quotes created via MCP are always recalculated server-side and
 *     flagged for human review before sending.
 */

function summariseForAgent(q: QuoteResult) {
  return {
    selectedTier: q.selectedTierId,
    suggestedTier: q.suggestedTierId,
    region: q.region.name,
    volumeDiscountBand: q.volumeBand.label,
    system: {
      panelCount: q.metrics.panelCount,
      dcKwp: q.metrics.dcKwp,
      acKw: q.metrics.acKw,
      dcAcRatio: q.metrics.dcAcRatio,
      storageKwh: q.metrics.storageKwh,
    },
    pricing: {
      subtotalExTaxUsd: q.selected.subtotalExTax,
      taxUsd: q.selected.tax,
      totalIncTaxUsd: q.selected.total,
      pricePerWattUsd: q.selected.pricePerWattUsd,
      needsManagerApproval: q.selected.belowFloor,
    },
    tiers: q.tiers.map(t => ({
      tierId: t.tierId,
      name: t.name,
      subtotalExTaxUsd: t.subtotalExTax,
      totalIncTaxUsd: t.total,
      needsManagerApproval: t.belowFloor,
    })),
    performance: {
      annualMwh: q.performance.annualMwh,
      annualSavingsUsd: q.performance.annualSavingsUsd,
      simplePaybackYears: q.performance.simplePaybackYears,
      co2TonnesPerYear: q.performance.co2TonnesPerYear,
    },
    lines: q.lines.map(l => ({
      sku: l.sku,
      name: l.name,
      qty: l.qty,
      unit: l.unit,
      lineSellUsd: l.lineSell[q.selectedTierId],
    })),
    installation: q.installationItems.map(i => ({
      code: i.code,
      label: i.label,
      sellUsd: i.sell,
    })),
    warnings: q.warnings.map(w =>
      w.code === 'below-margin-floor'
        ? 'Below margin floor: requires Sales Manager approval before sending.'
        : w.message,
    ),
  };
}

const json = (data: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
});

export function buildMcpServer(store: Store, crm: CrmAdapter, publicUrl: string) {
  const server = new McpServer({ name: 'heliosgrid-cpq', version: '1.0.0' });

  server.registerTool(
    'search_catalog',
    {
      title: 'Search solar equipment catalog',
      description: 'Find active PV modules, inverters, BESS cabinets, mounting kits, and engineering services by keyword or category. Never exposes internal cost.',
      inputSchema: {
        query: z.string().optional().describe('Search keywords, e.g. "620W", "hybrid", "215kWh"'),
        category: z.enum(['panels', 'inverters', 'batteries', 'mounting', 'services']).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, category }) => {
      const cfg = await store.getConfig();
      const terms = query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
      const products = cfg.products
        .filter(p => p.active && (!category || p.category === category))
        .filter(p => terms.every(t => `${p.sku} ${p.name} ${p.manufacturer} ${p.spec} ${p.category}`.toLowerCase().includes(t)))
        .map(p => ({
          sku: p.sku,
          name: p.name,
          manufacturer: p.manufacturer,
          spec: p.spec,
          category: p.category,
          unit: p.unit,
          wattPeak: p.wattPeak,
          acKw: p.acKw,
          capacityKwh: p.capacityKwh,
          compatibleRoof: p.compatibleRoof,
        }));
      return json({ products });
    },
  );

  server.registerTool(
    'get_quote_options',
    {
      title: 'Get commercial quote options',
      description: 'List valid customer segments, pricing tiers, warranty SLAs, regional zones, and volume discount bands accepted by price_system.',
      annotations: { readOnlyHint: true },
    },
    async () => {
      const c = await store.getConfig();
      return json({
        segments: c.segments.map(s => ({ id: s.id, label: s.label, suggestedTier: s.tierId })),
        tiers: c.tiers.map(t => ({ id: t.id, name: t.name })),
        warranties: c.warranties.map(w => ({ id: w.id, label: w.label, years: w.years })),
        volumeBands: c.volumeBands.map(b => ({ label: b.label, minKwp: b.minKwp, discountPct: b.discountPct })),
        regions: c.regions.map(r => ({ id: r.id, name: r.name, states: r.states, irradianceKwhPerKwp: r.irradianceKwhPerKwp })),
      });
    },
  );

  server.registerTool(
    'size_from_roof_area',
    {
      title: 'Deterministically size a PV system from usable roof area',
      description: 'Convert measured roof dimensions (metres) and setbacks into an exact panel count, inverter count, and mounting kit bill of materials.',
      inputSchema: {
        widthM: z.number().positive(),
        lengthM: z.number().positive(),
        setbackM: z.number().min(0).default(1.5),
        obstructionsM2: z.number().min(0).default(0),
        roofType: RoofType.default('flat_ballast'),
        panelSku: z.string().default('PV-550M'),
        inverterSku: z.string().default('INV-100K'),
        batterySku: z.string().optional(),
        batteryQty: z.number().int().min(0).default(0),
      },
      annotations: { readOnlyHint: true },
    },
    async input => {
      const cfg = await store.getConfig();
      const panel = cfg.products.find(p => p.sku === input.panelSku && p.category === 'panels') ?? cfg.products.find(p => p.category === 'panels')!;
      const inverter = cfg.products.find(p => p.sku === input.inverterSku && p.category === 'inverters') ?? cfg.products.find(p => p.category === 'inverters')!;
      const mounting = cfg.products.find(p => p.category === 'mounting' && p.compatibleRoof === input.roofType);
      const battery = input.batterySku ? cfg.products.find(p => p.sku === input.batterySku && p.category === 'batteries') : undefined;

      const areas = computeSiteAreas({
        scale: { stated: 'direct input', method: 'tool parameter' },
        roofZones: [
          {
            name: 'Primary Roof',
            sheet: 'Input',
            widthM: input.widthM,
            lengthM: input.lengthM,
            setbackM: input.setbackM,
            azimuthDeg: 180,
            tiltDeg: input.roofType === 'flat_ballast' ? 0 : 15,
            roofType: input.roofType,
            obstructions: input.obstructionsM2 > 0 ? [{ label: 'Total obstructions', widthM: input.obstructionsM2, lengthM: 1, count: 1 }] : [],
            unshadedShare: 1,
            notes: '',
          },
        ],
        electrical: { mainPanelLocation: 'Main switchgear', estimatedCableRunM: 30, notes: '' },
        assumptions: [],
        warnings: [],
        confidence: 'high',
      });
      const sized = sizeSystemFromAreas(areas, {
        panel,
        inverter,
        mounting,
        battery,
        batteryQty: input.batteryQty,
      });
      return json({ usableM2: areas.usableM2, ...sized });
    },
  );

  server.registerTool(
    'price_system',
    {
      title: 'Price a commercial solar & BESS system',
      description: 'Run the deterministic HeliosGrid pricing and solar-yield engine. Never saves anything and never exposes internal costs or margins.',
      inputSchema: Enquiry.shape,
      annotations: { readOnlyHint: true },
    },
    async enquiry => {
      const parsed = Enquiry.parse(enquiry);
      const result = priceEnquiry(parsed, await store.getConfig());
      return json(summariseForAgent(result));
    },
  );

  server.registerTool(
    'create_draft_quote',
    {
      title: 'Create a draft quote for human review',
      description: 'Persist a priced commercial solar draft quote and return its reference ID and web URL. Always recalculated server-side.',
      inputSchema: {
        customer: Customer,
        enquiry: Enquiry,
        notes: z.string().max(4000).optional().describe('Context for the sales engineer: assumptions, roof notes, or open questions'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ customer, enquiry, notes }) => {
      const quote = await saveQuote(
        store,
        crm,
        {
          customer: Customer.parse({ ...customer, source: 'mcp-agent' }),
          enquiry: Enquiry.parse(enquiry),
          status: 'draft',
          notes,
        },
        { createdBy: 'mcp-agent' },
      );
      return json({
        ref: quote.ref,
        id: quote.id,
        url: `${publicUrl}/quotes/${quote.id}`,
        ...summariseForAgent(quote.result),
      });
    },
  );

  return server;
}

export async function handleMcp(req: Request, store: Store, crm: CrmAdapter, publicUrl: string): Promise<Response> {
  const server = buildMcpServer(store, crm, publicUrl);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    void server.close();
  }
}
