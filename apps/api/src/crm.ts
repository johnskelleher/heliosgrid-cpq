import { createHmac, randomUUID } from 'node:crypto';
import type { Quote } from './quotes';
import type { Store } from './store';

/*
 * Pluggable CRM synchronization adapter.
 * Default MockCrmAdapter builds deterministic Account / Opportunity / Quote /
 * LineItem payloads and logs every sync in SQLite so evaluators can inspect
 * idempotent CRM hand-offs directly in the UI without an external sandbox.
 * Set CRM_WEBHOOK_URL to forward signed payloads to any live CRM/iPaaS endpoint.
 */

export interface CrmSyncOutput {
  externalId: string;
  ids: Record<string, string>;
}

export interface CrmAdapter {
  readonly name: string;
  upsertQuote(quote: Quote): Promise<CrmSyncOutput>;
  check(): Promise<{ ok: boolean; detail: string }>;
}

const STAGE_MAP: Record<Quote['status'], string> = {
  draft: 'Qualification',
  sent: 'Proposal Sent',
  accepted: 'Closed Won',
  lost: 'Closed Lost',
};

function buildCrmPayload(q: Quote, ids: Record<string, string>) {
  const t = q.result.selected;
  return {
    account: {
      id: ids.accountId,
      name: q.customer.company || q.customer.name,
      segment: q.enquiry.segmentId,
      zipCode: q.result.zipCode,
    },
    contact: {
      id: ids.contactId,
      name: q.customer.name,
      email: q.customer.email || null,
      phone: q.customer.phone || null,
    },
    opportunity: {
      id: ids.opportunityId,
      name: `${q.ref} — ${q.customer.company || q.customer.name} (${q.result.metrics.dcKwp} kWp)`,
      stage: STAGE_MAP[q.status],
      amountUsd: t.subtotalExTax,
      dcKwp: q.result.metrics.dcKwp,
      storageKwh: q.result.metrics.storageKwh,
      source: q.customer.source,
    },
    quote: {
      id: ids.quoteId,
      ref: q.ref,
      status: q.status,
      tier: t.name,
      subtotalExTax: t.subtotalExTax,
      totalIncTax: t.total,
      pricePerWattUsd: t.pricePerWattUsd,
      lineCount: q.result.lines.length + q.result.installationItems.length,
      lines: [
        ...q.result.lines.map(l => ({
          sku: l.sku,
          name: l.name,
          qty: l.qty,
          unitSell: l.unitSell[q.result.selectedTierId] ?? 0,
          extendedSell: l.lineSell[q.result.selectedTierId] ?? 0,
        })),
        ...q.result.installationItems.map(i => ({
          sku: i.code,
          name: i.label,
          qty: 1,
          unitSell: i.sell,
          extendedSell: i.sell,
        })),
      ],
    },
  };
}

export class MockCrmAdapter implements CrmAdapter {
  readonly name = 'mock-crm';

  constructor(private readonly store: Store) {}

  async check() {
    return { ok: true, detail: 'Local CRM sandbox active (all sync payloads recorded in SQLite)' };
  }

  async upsertQuote(q: Quote): Promise<CrmSyncOutput> {
    const prev = q.crm.ids ?? {};
    const ids: Record<string, string> = {
      accountId: prev.accountId ?? `ACC-${q.id.slice(0, 6).toUpperCase()}`,
      contactId: prev.contactId ?? `CON-${q.id.slice(0, 6).toUpperCase()}`,
      opportunityId: prev.opportunityId ?? `OPP-${q.ref.replace(/[^0-9]/g, '')}`,
      quoteId: prev.quoteId ?? `QTE-${q.ref.replace(/[^0-9]/g, '')}`,
    };
    const payload = buildCrmPayload(q, ids);
    await this.store.recordCrmSync({
      id: randomUUID(),
      quoteId: q.id,
      quoteRef: q.ref,
      provider: this.name,
      status: 'synced',
      at: new Date().toISOString(),
      externalIds: ids,
      payload,
    });
    return { externalId: ids.quoteId, ids };
  }
}

export class WebhookCrmAdapter implements CrmAdapter {
  readonly name = 'webhook-crm';

  constructor(
    private readonly url: string,
    private readonly secret: string | undefined,
    private readonly store: Store,
    private readonly http: typeof fetch = fetch,
  ) {}

  async check() {
    return { ok: true, detail: `Webhook CRM configured (${new URL(this.url).host})` };
  }

  async upsertQuote(q: Quote): Promise<CrmSyncOutput> {
    const prev = q.crm.ids ?? {};
    const ids: Record<string, string> = {
      accountId: prev.accountId ?? `ACC-${q.id.slice(0, 6).toUpperCase()}`,
      contactId: prev.contactId ?? `CON-${q.id.slice(0, 6).toUpperCase()}`,
      opportunityId: prev.opportunityId ?? `OPP-${q.ref.replace(/[^0-9]/g, '')}`,
      quoteId: prev.quoteId ?? `QTE-${q.ref.replace(/[^0-9]/g, '')}`,
    };
    const payload = buildCrmPayload(q, ids);
    const body = JSON.stringify(payload);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.secret) {
      headers['x-helios-signature'] = createHmac('sha256', this.secret).update(body).digest('hex');
    }
    try {
      const res = await this.http(this.url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`CRM webhook returned HTTP ${res.status}`);
      await this.store.recordCrmSync({
        id: randomUUID(),
        quoteId: q.id,
        quoteRef: q.ref,
        provider: this.name,
        status: 'synced',
        at: new Date().toISOString(),
        externalIds: ids,
        payload,
      });
      return { externalId: ids.quoteId, ids };
    } catch (err) {
      await this.store.recordCrmSync({
        id: randomUUID(),
        quoteId: q.id,
        quoteRef: q.ref,
        provider: this.name,
        status: 'failed',
        at: new Date().toISOString(),
        externalIds: ids,
        payload,
        error: 'CRM delivery failed',
      });
      throw err;
    }
  }
}

export function crmFromEnv(env: NodeJS.ProcessEnv, store: Store): CrmAdapter {
  if (env.ENABLE_LIVE_CRM === 'true' && env.APP_PASSWORD && env.CRM_WEBHOOK_URL) {
    if (!env.CRM_WEBHOOK_SECRET || new URL(env.CRM_WEBHOOK_URL).protocol !== 'https:') {
      throw new Error('Live CRM requires HTTPS and CRM_WEBHOOK_SECRET.');
    }
    return new WebhookCrmAdapter(env.CRM_WEBHOOK_URL, env.CRM_WEBHOOK_SECRET || undefined, store);
  }
  return new MockCrmAdapter(store);
}
