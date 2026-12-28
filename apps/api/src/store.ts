import type { PricingConfig } from '@helios/engine';
import type { Quote } from './quotes';

export interface CrmSyncRecord {
  id: string;
  quoteId: string;
  quoteRef: string;
  provider: string;
  status: 'synced' | 'failed';
  at: string;
  externalIds?: Record<string, string>;
  payload: Record<string, unknown>;
  error?: string;
}

export interface Store {
  getConfig(): Promise<PricingConfig>;
  saveConfig(config: PricingConfig): Promise<PricingConfig>;
  getConfigVersion(version: number): Promise<PricingConfig | null>;
  listConfigVersions(): Promise<{ version: number; updatedAt: string }[]>;
  listQuotes(): Promise<Quote[]>;
  getQuote(id: string): Promise<Quote | null>;
  saveQuote(quote: Quote): Promise<Quote>;
  nextQuoteRef(): Promise<string>;
  recordCrmSync(record: CrmSyncRecord): Promise<void>;
  listCrmSyncs(limit?: number): Promise<CrmSyncRecord[]>;
  snapshot?(file: string): string;
}
