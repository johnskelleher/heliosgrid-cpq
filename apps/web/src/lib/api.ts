import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Enquiry, PricingConfig, QuoteResult, SitePlanExtraction } from '@helios/engine';

export type Role = 'admin' | 'manager' | 'sales';
export type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'lost';

export interface SessionResponse {
  required: boolean;
  authenticated: boolean;
  demoMode: boolean;
  user: { name: string; email?: string; role: Role; via: 'password' | 'demo' } | null;
}

export interface Customer {
  name: string;
  company?: string;
  email?: string;
  phone?: string;
  source: 'direct' | 'email' | 'rfq-portal' | 'mcp-agent' | 'site-plan';
}

export interface VisualConfig {
  building: 'warehouse' | 'distribution' | 'campus';
  roofWidthM: number;
  roofLengthM: number;
  setbackM: number;
  sunHour: number;
  onProposal: boolean;
}

export interface Quote {
  revision: string;
  id: string;
  ref: string;
  status: QuoteStatus;
  customer: Customer;
  enquiry: Enquiry;
  notes?: string;
  visual: VisualConfig;
  result: QuoteResult;
  configVersion: number;
  createdAt: string;
  updatedAt: string;
  createdBy: 'staff' | 'mcp-agent' | 'intake';
  owner?: { name: string; email?: string };
  crm: { provider: string; externalId?: string; ids?: Record<string, string>; syncedAt?: string; error?: string };
  approval?: {
    revision: string;
    status: 'pending' | 'approved' | 'rejected';
    total: number;
    requestedBy: string;
    requestedAt: string;
    reason?: string;
    decidedBy?: string;
    decidedAt?: string;
    note?: string;
  };
  history: { at: string; by: string; what: string }[];
}

export interface QuoteSummary {
  id: string;
  ref: string;
  status: QuoteStatus;
  customer: string;
  contact: string;
  source: Customer['source'];
  createdBy: Quote['createdBy'];
  dcKwp: number;
  storageKwh: number;
  total: number;
  tier: string;
  region: string;
  zipCode: string;
  belowFloor: boolean;
  needsApproval: boolean;
  approval?: 'pending' | 'approved' | 'rejected';
  crmSyncedAt?: string;
  updatedAt: string;
}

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

export interface IntakeResult {
  customer: { name?: string; company?: string; email?: string; phone?: string };
  segmentId?: string;
  zipCode?: string;
  roofType?: 'flat_ballast' | 'pitched_metal' | 'pitched_tile';
  site: { craneAccess?: boolean; gridUpgrade?: boolean; cableRunM?: number };
  lines: { sku: string; qty: number; sourceText: string; confidence: 'clear' | 'check'; note?: string }[];
  unmatched: { text: string; reason: string }[];
  transcript?: string;
}

export type TakeoffProvider = 'demo' | 'anthropic' | 'openai' | 'xai';
export interface TakeoffFile {
  name: string;
  mediaType: 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp';
  data: string;
}
export interface TakeoffModelInfo {
  key: string;
  label: string;
  apiId: string;
  provider: TakeoffProvider;
  inPerM: number;
  outPerM: number;
  pdf: boolean;
  available: boolean;
}
export interface TakeoffRun {
  model: { key: string; label: string; apiId: string; provider: TakeoffProvider };
  files: string[];
  extraction: SitePlanExtraction;
  usage: { inputTokens: number; outputTokens: number; costUsd: number };
  seconds: number;
}

export interface WorkbookCheck {
  config?: PricingConfig;
  errors: string[];
  warnings: string[];
  changes: string[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function req<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      ...(init.body && typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    throw new ApiError(data?.message ?? data?.error ?? `HTTP ${res.status}`, res.status, data?.error);
  }
  return data as T;
}

export const api = {
  session: () => req<SessionResponse>('/api/auth/session'),
  setDemoRole: (role: Role) => req<SessionResponse>('/api/auth/demo-role', { method: 'POST', body: JSON.stringify({ role }) }),
  meta: () => req<{ crm: string; intakeLive: boolean; mcpEnabled: boolean }>('/api/meta'),
  config: () => req<PricingConfig>('/api/config'),
  saveConfig: (cfg: PricingConfig) => req<PricingConfig>('/api/config', { method: 'PUT', body: JSON.stringify(cfg) }),
  resetConfig: () => req<PricingConfig>('/api/config/reset', { method: 'POST' }),
  checkWorkbook: async (file: File): Promise<WorkbookCheck> => {
    const res = await fetch('/api/config/workbook/check', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: await file.arrayBuffer(),
    });
    const data = await res.json();
    if (!res.ok) throw new ApiError(data?.message ?? 'Check failed', res.status, data?.error);
    return data as WorkbookCheck;
  },
  price: (enquiry: Enquiry) => req<QuoteResult>('/api/price', { method: 'POST', body: JSON.stringify(enquiry) }),
  quotes: () => req<QuoteSummary[]>('/api/quotes'),
  quote: (id: string) => req<Quote>(`/api/quotes/${id}`),
  saveQuote: (payload: { id?: string; customer: Customer; enquiry: Enquiry; notes?: string; visual?: VisualConfig }) => {
    const { id, ...body } = payload;
    return req<Quote>(id ? `/api/quotes/${id}` : '/api/quotes', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(body),
    });
  },
  setStatus: (id: string, status: QuoteStatus) =>
    req<Quote>(`/api/quotes/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  syncQuote: (id: string) => req<Quote>(`/api/quotes/${id}/sync`, { method: 'POST' }),
  requestApproval: (id: string, reason?: string) =>
    req<Quote>(`/api/quotes/${id}/approval`, { method: 'POST', body: JSON.stringify({ reason }) }),
  decideApproval: (id: string, revision: string, decision: 'approved' | 'rejected', note?: string) =>
    req<Quote>(`/api/quotes/${id}/approval/decision`, { method: 'POST', body: JSON.stringify({ revision, decision, note }) }),
  downloadPdf: async (id: string, ref: string, visualPng?: string) => {
    const res = await fetch(`/api/quotes/${id}/pdf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ visualPng }),
    });
    if (!res.ok) throw new ApiError('Failed to generate proposal PDF', res.status);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `HeliosGrid-Proposal-${ref}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },
  crmStatus: () => req<{ provider: string; ok: boolean; detail: string }>('/api/crm/status'),
  crmLogs: () => req<CrmSyncRecord[]>('/api/crm/logs'),
  intake: (text: string, media?: { images?: { mediaType: string; data: string }[]; audio?: { mediaType: string; data: string; name?: string } }) =>
    req<IntakeResult>('/api/intake', { method: 'POST', body: JSON.stringify({ text, ...media }) }),
  takeoffModels: () => req<{ defaultModel: string; models: TakeoffModelInfo[] }>('/api/takeoff/models'),
  fetchRemotePlan: async (url: string): Promise<File> => {
    const res = await fetch(`/api/takeoff/fetch?url=${encodeURIComponent(url)}`);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new ApiError(data?.message ?? 'Could not fetch drawing URL', res.status, data?.error);
    }
    const blob = await res.blob();
    const name = decodeURIComponent(res.headers.get('x-file-name') ?? 'remote-plan.pdf');
    return new File([blob], name, { type: blob.type || 'application/pdf' });
  },
  runTakeoffJob: async (payload: { model: string; files: TakeoffFile[]; note?: string }): Promise<TakeoffRun> => {
    const { id } = await req<{ id: string; status: string }>('/api/takeoff/jobs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    for (;;) {
      await new Promise(r => setTimeout(r, 700));
      const job = await req<{ status: 'running' | 'done' | 'failed'; result?: TakeoffRun; error?: string; code?: string }>(
        `/api/takeoff/jobs/${id}`,
      );
      if (job.status === 'done' && job.result) return job.result;
      if (job.status === 'failed') throw new ApiError(job.error ?? 'Takeoff failed', 502, job.code);
    }
  },
};

export const useSession = () => useQuery({ queryKey: ['session'], queryFn: api.session, staleTime: Infinity });
export const useConfig = () => useQuery({ queryKey: ['config'], queryFn: api.config, staleTime: 30_000 });
export const useQuotes = () => useQuery({ queryKey: ['quotes'], queryFn: api.quotes });
export const useQuote = (id?: string) => useQuery({ queryKey: ['quote', id], queryFn: () => api.quote(id!), enabled: Boolean(id) });
export const useCrmLogs = () => useQuery({ queryKey: ['crm-logs'], queryFn: api.crmLogs });

export function useSaveConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.saveConfig,
    onSuccess: cfg => {
      qc.setQueryData(['config'], cfg);
      void qc.invalidateQueries({ queryKey: ['quotes'] });
    },
  });
}

export function useSaveQuote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.saveQuote,
    onSuccess: q => {
      qc.setQueryData(['quote', q.id], q);
      void qc.invalidateQueries({ queryKey: ['quotes'] });
      void qc.invalidateQueries({ queryKey: ['crm-logs'] });
    },
  });
}
