import { create } from 'zustand';
import type { Enquiry, RoofType } from '@helios/engine';
import type { Customer, Quote, VisualConfig } from '../lib/api';

export interface DraftQuote {
  id?: string;
  ref?: string;
  customer: Customer;
  enquiry: Enquiry;
  notes: string;
  visual: VisualConfig;
}

const emptyDraft = (): DraftQuote => ({
  customer: { name: '', company: '', email: '', phone: '', source: 'direct' },
  enquiry: {
    segmentId: 'industrial',
    zipCode: '95131',
    roofType: 'flat_ballast',
    site: { craneAccess: false, gridUpgrade: false, cableRunM: 25 },
    lines: [],
    terms: { warrantyId: 'std-5', discount: 0 },
  },
  notes: '',
  visual: { building: 'warehouse', roofWidthM: 42, roofLengthM: 24, setbackM: 1.5, sunHour: 13, onProposal: true },
});

interface DraftStore {
  draft: DraftQuote;
  savedSnapshot: string;
  reset: () => void;
  load: (q: Quote) => void;
  markSaved: (q: Quote) => void;
  setCustomer: (patch: Partial<Customer>) => void;
  setEnquiry: (patch: Partial<Enquiry>) => void;
  setSite: (patch: Partial<Enquiry['site']>) => void;
  setTerms: (patch: Partial<Enquiry['terms']>) => void;
  setRoofType: (roofType: RoofType) => void;
  setNotes: (notes: string) => void;
  setVisual: (patch: Partial<VisualConfig>) => void;
  addLine: (sku: string, qty: number, replace?: boolean) => void;
  setLineQty: (sku: string, qty: number) => void;
  removeLine: (sku: string) => void;
  replaceLines: (lines: { sku: string; qty: number }[]) => void;
}

const snap = (d: DraftQuote) => JSON.stringify(d);

export const useDraft = create<DraftStore>(set => {
  const init = emptyDraft();
  return {
    draft: init,
    savedSnapshot: snap(init),
    reset: () => {
      const fresh = emptyDraft();
      set({ draft: fresh, savedSnapshot: snap(fresh) });
    },
    load: q => {
      const loaded: DraftQuote = {
        id: q.id,
        ref: q.ref,
        customer: { ...q.customer },
        enquiry: structuredClone(q.enquiry),
        notes: q.notes ?? '',
        visual: { ...q.visual },
      };
      set({ draft: loaded, savedSnapshot: snap(loaded) });
    },
    markSaved: q => {
      const loaded: DraftQuote = {
        id: q.id,
        ref: q.ref,
        customer: { ...q.customer },
        enquiry: structuredClone(q.enquiry),
        notes: q.notes ?? '',
        visual: { ...q.visual },
      };
      set({ draft: loaded, savedSnapshot: snap(loaded) });
    },
    setCustomer: patch => set(s => ({ draft: { ...s.draft, customer: { ...s.draft.customer, ...patch } } })),
    setEnquiry: patch => set(s => ({ draft: { ...s.draft, enquiry: { ...s.draft.enquiry, ...patch } } })),
    setSite: patch =>
      set(s => ({ draft: { ...s.draft, enquiry: { ...s.draft.enquiry, site: { ...s.draft.enquiry.site, ...patch } } } })),
    setTerms: patch =>
      set(s => ({ draft: { ...s.draft, enquiry: { ...s.draft.enquiry, terms: { ...s.draft.enquiry.terms, ...patch } } } })),
    setRoofType: roofType =>
      set(s => ({ draft: { ...s.draft, enquiry: { ...s.draft.enquiry, roofType } } })),
    setNotes: notes => set(s => ({ draft: { ...s.draft, notes } })),
    setVisual: patch => set(s => ({ draft: { ...s.draft, visual: { ...s.draft.visual, ...patch } } })),
    addLine: (sku, qty, replace = false) =>
      set(s => {
        const lines = [...s.draft.enquiry.lines];
        const idx = lines.findIndex(l => l.sku === sku);
        if (idx >= 0) {
          lines[idx] = { sku, qty: replace ? qty : lines[idx]!.qty + qty };
        } else {
          lines.push({ sku, qty });
        }
        return { draft: { ...s.draft, enquiry: { ...s.draft.enquiry, lines } } };
      }),
    setLineQty: (sku, qty) =>
      set(s => ({
        draft: {
          ...s.draft,
          enquiry: {
            ...s.draft.enquiry,
            lines: s.draft.enquiry.lines.map(l => (l.sku === sku ? { ...l, qty: Math.max(0, qty) } : l)),
          },
        },
      })),
    removeLine: sku =>
      set(s => ({
        draft: {
          ...s.draft,
          enquiry: { ...s.draft.enquiry, lines: s.draft.enquiry.lines.filter(l => l.sku !== sku) },
        },
      })),
    replaceLines: lines =>
      set(s => ({
        draft: { ...s.draft, enquiry: { ...s.draft.enquiry, lines } },
      })),
  };
});

export const useIsDirty = () => useDraft(s => snap(s.draft) !== s.savedSnapshot);
