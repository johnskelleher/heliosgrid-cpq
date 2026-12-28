import { z } from 'zod';
import { nanoid } from 'nanoid';
import { Enquiry, priceEnquiry, type QuoteResult } from '@helios/engine';
import type { Store } from './store';
import type { CrmAdapter } from './crm';

export const QuoteStatus = z.enum(['draft', 'sent', 'accepted', 'lost']);

export const Customer = z.object({
  name: z.string().trim().min(1, 'Customer contact name is required').max(120),
  company: z.string().trim().max(120).optional(),
  email: z.string().trim().email().optional().or(z.literal('')),
  phone: z.string().trim().max(40).optional(),
  source: z.enum(['direct', 'email', 'rfq-portal', 'mcp-agent', 'site-plan']).default('direct'),
});

/** Configuration for the 2D/3D commercial solar roof visualizer. Display-only. */
export const VisualConfig = z.object({
  building: z.enum(['warehouse', 'distribution', 'campus']).default('warehouse'),
  roofWidthM: z.number().min(12).max(120).default(42),
  roofLengthM: z.number().min(10).max(80).default(24),
  setbackM: z.number().min(0.5).max(4).default(1.5),
  sunHour: z.number().min(7).max(18).default(13),
  onProposal: z.boolean().default(true),
});

export const QuoteInput = z.object({
  customer: Customer,
  enquiry: Enquiry,
  status: z.literal('draft').optional(),
  notes: z.string().max(4000).optional(),
  visual: VisualConfig.optional(),
});

export type Customer = z.infer<typeof Customer>;
export type VisualConfig = z.infer<typeof VisualConfig>;
export type QuoteInput = z.infer<typeof QuoteInput>;

export interface Approval {
  status: 'pending' | 'approved' | 'rejected';
  revision: string;
  total: number;
  requestedBy: string;
  requestedAt: string;
  reason?: string;
  decidedBy?: string;
  decidedAt?: string;
  note?: string;
}

export interface Quote {
  revision: string;
  id: string;
  ref: string;
  status: z.infer<typeof QuoteStatus>;
  customer: Customer;
  enquiry: Enquiry;
  notes?: string;
  visual: VisualConfig;
  /** Authoritative server-calculated result. */
  result: QuoteResult;
  configVersion: number;
  createdAt: string;
  updatedAt: string;
  createdBy: 'staff' | 'mcp-agent' | 'intake';
  owner?: { name: string; email?: string };
  crm: {
    provider: string;
    externalId?: string;
    ids?: Record<string, string>;
    syncedAt?: string;
    error?: string;
  };
  approval?: Approval;
  history: { at: string; by: string; what: string }[];
}

export class NotFound extends Error {}

/** Quote needs manager approval if below floor and not approved at the current commercial revision. */
export const needsApproval = (q: Quote): boolean =>
  q.result.selected.belowFloor &&
  !(q.approval?.status === 'approved' && q.revision && q.approval.revision === q.revision && Math.abs(q.approval.total - q.result.selected.total) < 0.005);

export const appendHistory = (q: Quote, by: string, what: string): Quote => ({
  ...q,
  history: [...(q.history ?? []), { at: new Date().toISOString(), by, what }].slice(-200),
});

/**
 * Save or update a quote. Always recalculates pricing on the server from the
 * latest active PricingConfig—never trusts client or agent-supplied prices.
 */
export async function saveQuote(
  store: Store,
  crm: CrmAdapter,
  input: QuoteInput,
  opts: { id?: string; createdBy?: Quote['createdBy']; user?: { name: string; email?: string } } = {},
): Promise<Quote> {
  const config = await store.getConfig();
  const existing = opts.id ? await store.getQuote(opts.id) : null;
  if (opts.id && !existing) throw new NotFound(`Quote ${opts.id} not found`);

  const now = new Date().toISOString();
  const result = priceEnquiry(input.enquiry, config);

  // Compare only server-normalised values. The opaque revision reveals no pricing inputs.
  const notes = input.notes ?? existing?.notes;
  const visual = input.visual ?? existing?.visual ?? VisualConfig.parse({});
  const previous = existing && JSON.stringify([existing.customer, existing.enquiry, existing.notes,
    existing.visual, existing.configVersion, existing.result]);
  const unchanged = existing?.revision && previous === JSON.stringify(
    [input.customer, input.enquiry, notes, visual, config.version, result],
  );
  const revision = unchanged ? existing.revision : nanoid();
  const approval = unchanged ? existing.approval : undefined;

  const actor = opts.user?.name ?? (opts.createdBy === 'mcp-agent' ? 'MCP Agent' : 'Staff');
  const quote: Quote = {
    id: existing?.id ?? nanoid(12),
    ref: existing?.ref ?? (await store.nextQuoteRef()),
    revision,
    status: unchanged ? existing.status : 'draft',
    customer: input.customer,
    enquiry: input.enquiry,
    notes,
    visual,
    result,
    configVersion: config.version,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    createdBy: existing?.createdBy ?? opts.createdBy ?? 'staff',
    owner: existing?.owner ?? (opts.user ? { name: opts.user.name, email: opts.user.email } : undefined),
    crm: existing?.crm ?? { provider: crm.name },
    approval,
    history: existing?.history ?? [],
  };

  const withLog = appendHistory(
    quote,
    actor,
    existing
      ? approval === undefined && existing.approval
        ? 'Updated quote (prior approval cleared due to commercial change)'
        : 'Updated quote'
      : 'Created quote',
  );

  try {
    const synced = await crm.upsertQuote(withLog);
    withLog.crm = {
      provider: crm.name,
      externalId: synced.externalId,
      ids: synced.ids,
      syncedAt: new Date().toISOString(),
    };
  } catch (err) {
    withLog.crm = {
      ...withLog.crm,
      provider: crm.name,
      error: 'CRM delivery failed',
    };
  }

  return store.saveQuote(withLog);
}
