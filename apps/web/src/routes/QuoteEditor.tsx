import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  History,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  Ruler,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { priceEnquiry, type PricingConfig, type RoofType } from '@helios/engine';
import { api, useConfig, useQuote, useSaveQuote, type Quote, type QuoteStatus } from '../lib/api';
import { pct, shortDateTime, usd, usdWhole } from '../lib/format';
import { useDraft, useIsDirty } from '../state/draft';
import { toast, useUi } from '../state/ui';
import { IntakeSheet } from '../components/IntakeSheet';
import { ProductPalette } from '../components/ProductPalette';
import { SolarVisualiser, type SolarVisualiserHandle } from '../components/SolarVisualiser';
import { TakeoffSheet } from '../components/TakeoffSheet';

export function QuoteEditor() {
  const { id } = useParams();
  const config = useConfig();
  const quote = useQuote(id);
  const load = useDraft(s => s.load);
  const reset = useDraft(s => s.reset);
  const draftId = useDraft(s => s.draft.id);

  useEffect(() => {
    if (!id) reset();
  }, [id, reset]);

  useEffect(() => {
    if (quote.data && quote.data.id !== draftId) load(quote.data);
  }, [quote.data, draftId, load]);

  if (config.isLoading || (id && quote.isLoading)) {
    return <div className="card p-10 text-center text-[14px] text-[var(--c-ink-3)]">Loading commercial solar workspace…</div>;
  }
  if (!config.data) {
    return <div className="card p-10 text-center text-[14px] text-[var(--c-bad)]">Could not load pricing configuration.</div>;
  }
  if (id && quote.isError) {
    return (
      <div className="card p-10 text-center space-y-3">
        <p className="text-[15px] font-semibold">Quote not found</p>
        <Link to="/quotes" className="btn-ghost">
          Back to Quotes
        </Link>
      </div>
    );
  }

  return <EditorWorkspace config={config.data} saved={quote.data} />;
}

function EditorWorkspace({ config, saved }: { config: PricingConfig; saved?: Quote }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const draft = useDraft(s => s.draft);
  const dirty = useIsDirty();
  const markSaved = useDraft(s => s.markSaved);
  const setCustomer = useDraft(s => s.setCustomer);
  const setEnquiry = useDraft(s => s.setEnquiry);
  const setSite = useDraft(s => s.setSite);
  const setTerms = useDraft(s => s.setTerms);
  const setRoofType = useDraft(s => s.setRoofType);
  const setNotes = useDraft(s => s.setNotes);
  const setVisual = useDraft(s => s.setVisual);
  const setLineQty = useDraft(s => s.setLineQty);
  const removeLine = useDraft(s => s.removeLine);

  const role = useUi(s => s.role);
  const customerView = useUi(s => s.customerView);
  const setPaletteOpen = useUi(s => s.setPaletteOpen);
  const setIntakeOpen = useUi(s => s.setIntakeOpen);
  const setTakeoffOpen = useUi(s => s.setTakeoffOpen);

  const saveQuote = useSaveQuote();
  const visRef = useRef<SolarVisualiserHandle>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [approvalReason, setApprovalReason] = useState('');
  const [decisionNote, setDecisionNote] = useState('');

  // Server-enforced RBAC boundary: Sales never receives wholesale costs, so
  // live pricing falls back automatically to POST /api/price (redacted response).
  const isSales = role === 'sales';
  const showMargins = !isSales && !customerView;

  const localResult = useMemo(
    () => (isSales ? null : priceEnquiry(draft.enquiry, config)),
    [isSales, draft.enquiry, config],
  );
  const remoteResult = useQuery({
    queryKey: ['remote-price', draft.enquiry],
    queryFn: () => api.price(draft.enquiry),
    enabled: isSales,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const result = localResult ?? remoteResult.data;

  const doSave = async () => {
    if (!draft.customer.name.trim()) {
      toast('Enter a customer contact name before saving.');
      return;
    }
    try {
      const q = await saveQuote.mutateAsync({
        id: draft.id,
        customer: { ...draft.customer, email: draft.customer.email || undefined },
        enquiry: draft.enquiry,
        notes: draft.notes,
        visual: draft.visual,
      });
      markSaved(q);
      toast(`Saved ${q.ref} (v${q.configVersion} rules · synced to ${q.crm.provider}).`);
      if (!draft.id) navigate(`/quotes/${q.id}`, { replace: true });
    } catch (err) {
      toast((err as Error).message);
    }
  };

  // Keyboard shortcuts: Cmd+K opens catalog, Cmd+S saves
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (dirty) void doSave();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const handleDownloadPdf = async () => {
    if (!saved) {
      toast('Save the quote first to generate an authoritative server PDF.');
      return;
    }
    setPdfBusy(true);
    try {
      const png = await visRef.current?.capturePng();
      await api.downloadPdf(saved.id, saved.ref, png);
      toast(`Downloaded HeliosGrid-Proposal-${saved.ref}.pdf${png ? ' (with live array snapshot)' : ''}.`);
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setPdfBusy(false);
    }
  };

  const handleStatus = async (status: QuoteStatus) => {
    if (!saved || dirty) return;
    try {
      const updated = await api.setStatus(saved.id, status);
      qc.setQueryData(['quote', saved.id], updated);
      void qc.invalidateQueries({ queryKey: ['quotes'] });
      void qc.invalidateQueries({ queryKey: ['crm-logs'] });
      toast(`Quote ${saved.ref} marked as ${status}.`);
    } catch (err) {
      toast((err as Error).message);
    }
  };

  const handleRequestApproval = async () => {
    if (!saved || dirty) return;
    try {
      const updated = await api.requestApproval(saved.id, approvalReason.trim() || undefined);
      qc.setQueryData(['quote', saved.id], updated);
      void qc.invalidateQueries({ queryKey: ['quotes'] });
      setApprovalReason('');
      toast('Approval request submitted to Sales Manager.');
    } catch (err) {
      toast((err as Error).message);
    }
  };

  const handleDecision = async (decision: 'approved' | 'rejected') => {
    if (!saved || dirty) return;
    try {
      const updated = await api.decideApproval(saved.id, saved.revision, decision, decisionNote.trim() || undefined);
      qc.setQueryData(['quote', saved.id], updated);
      void qc.invalidateQueries({ queryKey: ['quotes'] });
      setDecisionNote('');
      toast(decision === 'approved' ? 'Below-floor quote approved.' : 'Below-floor quote rejected.');
    } catch (err) {
      toast((err as Error).message);
    }
  };

  const handleManualSync = async () => {
    if (!saved || dirty) return;
    try {
      const updated = await api.syncQuote(saved.id);
      qc.setQueryData(['quote', saved.id], updated);
      void qc.invalidateQueries({ queryKey: ['crm-logs'] });
      toast(`Synced ${saved.ref} to ${updated.crm.provider}.`);
    } catch (err) {
      toast((err as Error).message);
    }
  };

  if (!result) {
    return <div className="card p-10 text-center text-[14px] text-[var(--c-ink-3)]">Calculating system price…</div>;
  }

  const sel = result.selected;
  const approvedRevision =
    !dirty && saved?.approval?.status === 'approved' && saved.approval.revision === saved.revision && saved.configVersion === config.version && Math.abs(saved.approval.total - sel.total) < 0.005;
  const blockedByFloor = sel.belowFloor && !approvedRevision;

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to="/quotes" className="btn-ghost px-2.5">
            <ArrowLeft className="size-4" />
            All Quotes
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-[22px] font-bold tracking-tight">
                {saved ? `${saved.ref} · ${draft.customer.company || draft.customer.name}` : 'New Commercial Solar Quote'}
              </h1>
              {dirty && (
                <span className="rounded-full bg-[var(--c-warn-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--c-warn)]">
                  Unsaved
                </span>
              )}
              {isSales && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--c-sky-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--c-sky)]">
                  <Lock className="size-3" />
                  Server-Redacted Sales View
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setTakeoffOpen(true)} className="btn-ghost">
            <Ruler className="size-4 text-[var(--c-accent)]" />
            AI Site-Plan Takeoff
          </button>
          <button type="button" onClick={() => setIntakeOpen(true)} className="btn-ghost">
            <Mail className="size-4 text-[var(--c-sky)]" />
            AI RFQ Intake
          </button>
          {saved && (
            <>
              <button type="button" onClick={() => void handleDownloadPdf()} disabled={pdfBusy || dirty || blockedByFloor} className="btn-ghost">
                <Download className="size-4" />
                {pdfBusy ? 'Building PDF…' : 'Proposal PDF'}
              </button>
              <button type="button" onClick={() => void handleManualSync()} className="btn-ghost" title="Upsert quote to CRM adapter">
                <RefreshCw className="size-4" />
                Sync CRM
              </button>
            </>
          )}
          <button type="button" onClick={() => void doSave()} disabled={saveQuote.isPending} className="btn btn-accent">
            <Save className="size-4" />
            {saveQuote.isPending ? 'Saving…' : 'Save Quote'}
          </button>
        </div>
      </div>

      {/* Main 2-column layout */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] items-start">
        {/* Left Column */}
        <div className="space-y-6">
          {/* Customer & Site Conditions */}
          <section className="card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <span className="eyebrow">Account &amp; Site Engineering</span>
                <h2 className="text-[17px] font-semibold">Customer &amp; Location</h2>
              </div>
              <span className="rounded-lg bg-[var(--c-panel-2)] px-2.5 py-1 font-mono-num text-[12px] text-[var(--c-ink-2)]">
                {result.region.name} · {result.region.irradianceKwhPerKwp} kWh/kWp/yr
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-[13px]">
              <label className="grid gap-1">
                <span className="text-[var(--c-ink-3)] font-medium">Company / Facility</span>
                <input
                  value={draft.customer.company ?? ''}
                  onChange={e => setCustomer({ company: e.target.value })}
                  placeholder="e.g. Demo Warehouse 01"
                  className="field"
                />
              </label>
              <label className="grid gap-1">
                <span className="text-[var(--c-ink-3)] font-medium">Contact Name *</span>
                <input
                  value={draft.customer.name}
                  onChange={e => setCustomer({ name: e.target.value })}
                  placeholder="e.g. Demo Buyer 01"
                  className="field"
                />
              </label>
              <label className="grid gap-1">
                <span className="text-[var(--c-ink-3)] font-medium">Contact Email</span>
                <input
                  type="email"
                  value={draft.customer.email ?? ''}
                  onChange={e => setCustomer({ email: e.target.value })}
                  placeholder="name@company.example"
                  className="field"
                />
              </label>
              <label className="grid gap-1">
                <span className="text-[var(--c-ink-3)] font-medium">Customer Segment</span>
                <select
                  value={draft.enquiry.segmentId}
                  onChange={e => setEnquiry({ segmentId: e.target.value })}
                  className="field"
                >
                  {config.segments.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-3 text-[13px] pt-1">
              <label className="grid gap-1">
                <span className="text-[var(--c-ink-3)] font-medium">Site ZIP Code</span>
                <input
                  value={draft.enquiry.zipCode}
                  onChange={e => setEnquiry({ zipCode: e.target.value })}
                  placeholder="e.g. 95131"
                  maxLength={10}
                  className="field font-mono-num"
                />
              </label>
              <label className="grid gap-1">
                <span className="text-[var(--c-ink-3)] font-medium">Roof Construction</span>
                <select
                  value={draft.enquiry.roofType}
                  onChange={e => setRoofType(e.target.value as RoofType)}
                  className="field"
                >
                  <option value="flat_ballast">Flat TPO / Ballasted ({config.roofMultipliers.flat_ballast}× labor)</option>
                  <option value="pitched_metal">Pitched Standing-Seam Metal ({config.roofMultipliers.pitched_metal}×)</option>
                  <option value="pitched_tile">Pitched Commercial Tile ({config.roofMultipliers.pitched_tile}×)</option>
                </select>
              </label>
              <label className="grid gap-1">
                <span className="text-[var(--c-ink-3)] font-medium">Cable / Conduit Run (m)</span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={draft.enquiry.site.cableRunM}
                  onChange={e => setSite({ cableRunM: Math.max(0, Number(e.target.value) || 0) })}
                  className="field font-mono-num"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-5 pt-1 text-[13px]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.enquiry.site.craneAccess}
                  onChange={e => setSite({ craneAccess: e.target.checked })}
                  className="size-4 accent-[var(--c-accent)]"
                />
                <span>Crane / rooftop hoist lift (+{usdWhole(config.craneAccessSell)})</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.enquiry.site.gridUpgrade}
                  onChange={e => setSite({ gridUpgrade: e.target.checked })}
                  className="size-4 accent-[var(--c-accent)]"
                />
                <span>Main switchgear / interconnection upgrade (+{usdWhole(config.gridUpgradeSell)})</span>
              </label>
            </div>
          </section>

          {/* Bill of Materials */}
          <section className="card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="eyebrow">Bill of Materials &amp; Electrical Balance</span>
                <h2 className="text-[17px] font-semibold">Equipment &amp; Engineering Scope</h2>
              </div>
              <button type="button" onClick={() => setPaletteOpen(true)} className="btn-ghost">
                <Plus className="size-4" />
                Add Equipment
                <span className="kbd">⌘K</span>
              </button>
            </div>

            {/* Warnings banner */}
            {result.warnings.length > 0 && (
              <div className="space-y-1.5">
                {result.warnings.map((w, idx) => (
                  <div
                    key={idx}
                    className={clsx(
                      'flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-[12.5px] font-medium',
                      w.code === 'below-margin-floor'
                        ? 'bg-[var(--c-bad-bg)] text-[var(--c-bad)]'
                        : 'bg-[var(--c-warn-bg)] text-[var(--c-warn)]',
                    )}
                  >
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                    <span>{w.message}</span>
                  </div>
                ))}
              </div>
            )}

            {result.lines.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--c-line-2)] bg-[var(--c-panel-2)] p-8 text-center space-y-3">
                <p className="text-[14px] text-[var(--c-ink-2)]">No equipment added yet.</p>
                <div className="flex flex-wrap justify-center gap-2">
                  <button type="button" onClick={() => setTakeoffOpen(true)} className="btn btn-accent">
                    <Ruler className="size-4" />
                    Size from Site Plan
                  </button>
                  <button type="button" onClick={() => setIntakeOpen(true)} className="btn-ghost">
                    <Mail className="size-4" />
                    Parse RFQ Email
                  </button>
                  <button type="button" onClick={() => setPaletteOpen(true)} className="btn-ghost">
                    <Plus className="size-4" />
                    Search Catalog (⌘K)
                  </button>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-[var(--c-line)] rounded-xl border border-[var(--c-line)]">
                {result.lines.map(line => (
                  <div key={line.sku} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13.5px]">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold flex items-center gap-2">
                        <span className="truncate">{line.name}</span>
                        {!line.confirmed && (
                          <span className="rounded bg-[var(--c-warn-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--c-warn)]">
                            Cost TBC
                          </span>
                        )}
                      </div>
                      <div className="font-mono-num text-[12px] text-[var(--c-ink-3)]">
                        {line.sku} · {line.spec}
                        {line.dcKwp > 0 ? ` · ${line.dcKwp.toFixed(1)} kWp` : ''}
                        {line.acKw > 0 ? ` · ${line.acKw} kW AC` : ''}
                        {line.storageKwh > 0 ? ` · ${line.storageKwh} kWh` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        value={line.qty}
                        onChange={e => setLineQty(line.sku, Math.max(0, Number(e.target.value) || 0))}
                        className="field w-24 py-1 text-right font-mono-num text-[13px]"
                      />
                      <span className="w-16 text-[12px] text-[var(--c-ink-3)]">{line.unit}</span>
                    </div>

                    <div className="w-28 text-right font-mono-num">
                      <div className="font-semibold">{usd(line.lineSell[result.selectedTierId] ?? 0)}</div>
                      {showMargins && (
                        <div className="text-[11px] text-[var(--c-ink-3)]">Cost {usd(line.cost)}</div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => removeLine(line.sku)}
                      className="text-[var(--c-ink-3)] hover:text-[var(--c-bad)] transition cursor-pointer"
                      aria-label={`Remove ${line.sku}`}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                ))}

                {/* Auto-calculated Installation & Site Engineering lines */}
                {result.installationItems.map(inst => (
                  <div key={inst.code} className="flex items-center justify-between gap-3 bg-[var(--c-panel-2)]/50 px-4 py-2.5 text-[13px]">
                    <div>
                      <div className="font-medium">{inst.label}</div>
                      <div className="text-[11.5px] text-[var(--c-ink-3)]">{inst.detail}</div>
                    </div>
                    <div className="text-right font-mono-num">
                      <div className="font-semibold">{usd(inst.sell)}</div>
                      {showMargins && <div className="text-[11px] text-[var(--c-ink-3)]">Cost {usd(inst.cost)}</div>}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Commercial Terms */}
            <div className="grid gap-3 pt-2 sm:grid-cols-3 text-[13px]">
              <label className="grid gap-1">
                <span className="text-[var(--c-ink-3)] font-medium">O&amp;M / Warranty SLA</span>
                <select
                  value={draft.enquiry.terms.warrantyId ?? config.warranties[0]!.id}
                  onChange={e => setTerms({ warrantyId: e.target.value })}
                  className="field"
                >
                  {config.warranties.map(w => (
                    <option key={w.id} value={w.id}>
                      {w.label} {w.sellPerKw > 0 ? `(+$${w.sellPerKw}/kWp)` : '(Included)'}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1">
                <span className="text-[var(--c-ink-3)] font-medium">Negotiated Equipment Discount (%)</span>
                <input
                  type="number"
                  min={0}
                  max={25}
                  step={0.5}
                  value={+(draft.enquiry.terms.discount * 100).toFixed(2)}
                  onChange={e =>
                    setTerms({ discount: Math.min(0.25, Math.max(0, (Number(e.target.value) || 0) / 100)) })
                  }
                  className="field font-mono-num"
                />
              </label>
              <label className="grid gap-1">
                <span className="text-[var(--c-ink-3)] font-medium">Customer Utility Rate ($/kWh)</span>
                <input
                  type="number"
                  min={0.05}
                  max={1.5}
                  step={0.01}
                  value={draft.enquiry.terms.utilityRatePerKwh ?? result.region.gridRatePerKwh}
                  onChange={e => setTerms({ utilityRatePerKwh: Math.max(0.05, Number(e.target.value) || result.region.gridRatePerKwh) })}
                  className="field font-mono-num"
                />
              </label>
            </div>
          </section>

          {/* 2D / 3D Visual Configurator */}
          <SolarVisualiser
            ref={visRef}
            visual={draft.visual}
            onChange={setVisual}
            roofType={draft.enquiry.roofType}
            panelCount={result.metrics.panelCount}
            dcKwp={result.metrics.dcKwp}
            storageKwh={result.metrics.storageKwh}
          />

          {/* Notes */}
          <section className="card p-5 space-y-2">
            <span className="eyebrow">Engineering &amp; Handoff Notes</span>
            <textarea
              value={draft.notes}
              onChange={e => setNotes(e.target.value)}
              rows={3}
              placeholder="Assumptions, interconnection study notes, crane access window…"
              className="field w-full resize-none text-[13.5px]"
            />
          </section>
        </div>

        {/* Right Sticky Commercial Summary Sidebar */}
        <aside className="space-y-5 lg:sticky lg:top-20">
          {/* Technical & ROI Card */}
          <div className="card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="eyebrow">System Performance &amp; ROI</span>
              {result.metrics.dcAcRatio !== null && (
                <span
                  className={clsx(
                    'rounded-full px-2 py-0.5 font-mono-num text-[11px] font-semibold',
                    result.metrics.dcAcRatio >= 0.95 && result.metrics.dcAcRatio <= 1.35
                      ? 'bg-[var(--c-good-bg)] text-[var(--c-good)]'
                      : 'bg-[var(--c-warn-bg)] text-[var(--c-warn)]',
                  )}
                >
                  DC:AC {result.metrics.dcAcRatio.toFixed(2)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 font-mono-num">
              <div className="rounded-xl bg-[var(--c-panel-2)] p-3">
                <div className="text-[11px] text-[var(--c-ink-3)]">DC Capacity</div>
                <div className="text-[18px] font-bold">{result.metrics.dcKwp.toFixed(1)} kWp</div>
                <div className="text-[11px] text-[var(--c-ink-3)]">{result.metrics.panelCount} modules</div>
              </div>
              <div className="rounded-xl bg-[var(--c-panel-2)] p-3">
                <div className="text-[11px] text-[var(--c-ink-3)]">Battery Storage</div>
                <div className="text-[18px] font-bold text-[var(--c-sky)]">{result.metrics.storageKwh} kWh</div>
                <div className="text-[11px] text-[var(--c-ink-3)]">{result.metrics.acKw} kW AC inv.</div>
              </div>
              <div className="rounded-xl bg-[var(--c-panel-2)] p-3">
                <div className="text-[11px] text-[var(--c-ink-3)]">Est. Annual Yield</div>
                <div className="text-[17px] font-bold text-[var(--c-good)]">{result.performance.annualMwh.toFixed(1)} MWh</div>
                <div className="text-[11px] text-[var(--c-ink-3)]">{result.performance.co2TonnesPerYear.toFixed(1)} t CO₂/yr</div>
              </div>
              <div className="rounded-xl bg-[var(--c-panel-2)] p-3">
                <div className="text-[11px] text-[var(--c-ink-3)]">Simple Payback</div>
                <div className="text-[17px] font-bold">
                  {result.performance.simplePaybackYears ? `${result.performance.simplePaybackYears.toFixed(1)} yrs` : '—'}
                </div>
                <div className="text-[11px] text-[var(--c-ink-3)]">{usdWhole(result.performance.annualSavingsUsd)}/yr</div>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-[var(--c-line)] px-3 py-2 text-[12px]">
              <span className="text-[var(--c-ink-3)]">25-Year Est. Savings</span>
              <span className="font-mono-num font-bold text-[var(--c-good)]">
                {usdWhole(result.performance.twentyFiveYearSavingsUsd)}
              </span>
            </div>
          </div>

          {/* Commercial Pricing & Tier Comparison */}
          <div className="card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="eyebrow">Commercial Pricing Tiers</span>
              <span className="text-[11.5px] font-mono-num text-[var(--c-ink-3)]">Rules v{result.configVersion}</span>
            </div>

            <div className="grid gap-1.5">
              {result.tiers.map(t => {
                const active = t.tierId === result.selectedTierId;
                return (
                  <button
                    key={t.tierId}
                    type="button"
                    onClick={() => setEnquiry({ tierId: t.tierId })}
                    className={clsx(
                      'flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition cursor-pointer',
                      active
                        ? 'border-[var(--c-accent)] bg-[var(--c-accent-bg)]'
                        : 'border-[var(--c-line)] hover:bg-[var(--c-panel-2)]',
                    )}
                  >
                    <div>
                      <div className="text-[13px] font-semibold flex items-center gap-1.5">
                        {t.name}
                        {t.tierId === result.suggestedTierId && (
                          <span className="rounded bg-[var(--c-panel)] px-1.5 py-0.5 text-[10px] text-[var(--c-ink-3)]">
                            Suggested
                          </span>
                        )}
                      </div>
                      {showMargins && (
                        <div className="font-mono-num text-[11px] text-[var(--c-ink-3)]">
                          Net margin {pct(t.netMarginPct)} {t.belowFloor ? '· BELOW FLOOR' : ''}
                        </div>
                      )}
                    </div>
                    <div className="text-right font-mono-num">
                      <div className="text-[14px] font-bold">{usdWhole(t.total)}</div>
                      {t.pricePerWattUsd && (
                        <div className="text-[11px] text-[var(--c-ink-3)]">${t.pricePerWattUsd.toFixed(2)}/Wp</div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Price Breakdown */}
            <div className="space-y-1.5 border-t border-[var(--c-line)] pt-3 text-[13px]">
              <div className="flex justify-between">
                <span className="text-[var(--c-ink-3)]">Equipment Gross</span>
                <span className="font-mono-num">{usd(sel.equipmentGross)}</span>
              </div>
              {sel.volumeDiscount > 0 && (
                <div className="flex justify-between text-[var(--c-good)]">
                  <span>Volume Discount ({result.volumeBand.label})</span>
                  <span className="font-mono-num">-{usd(sel.volumeDiscount)}</span>
                </div>
              )}
              {sel.manualDiscount > 0 && (
                <div className="flex justify-between text-[var(--c-warn)]">
                  <span>Negotiated Discount</span>
                  <span className="font-mono-num">-{usd(sel.manualDiscount)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-[var(--c-ink-3)]">Installation &amp; Site Works</span>
                <span className="font-mono-num">{usd(sel.installation)}</span>
              </div>
              {sel.warranty > 0 && (
                <div className="flex justify-between">
                  <span className="text-[var(--c-ink-3)]">O&amp;M SLA Warranty</span>
                  <span className="font-mono-num">{usd(sel.warranty)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-[var(--c-ink-3)]">Tax ({pct(config.taxRate, 2)})</span>
                <span className="font-mono-num">{usd(sel.tax)}</span>
              </div>
              <div className="flex justify-between border-t border-[var(--c-line)] pt-2 text-[16px] font-bold">
                <span>Total Turnkey</span>
                <span className="font-mono-num">{usd(sel.total)}</span>
              </div>
            </div>

            {/* Internal Margin Panel (Server-Redacted for Sales & hidden in Client View) */}
            {showMargins && (
              <div
                className={clsx(
                  'rounded-xl p-3.5 text-[12.5px] space-y-1',
                  sel.belowFloor ? 'bg-[var(--c-bad-bg)] text-[var(--c-bad)]' : 'bg-[var(--c-panel-2)] text-[var(--c-ink-2)]',
                )}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>Internal Economics (Hidden from Sales)</span>
                  <span className="font-mono-num">{pct(sel.netMarginPct)} Net</span>
                </div>
                <div className="flex justify-between font-mono-num text-[12px]">
                  <span>Total Cost: {usdWhole(sel.totalCost)}</span>
                  <span>Gross Profit: {usdWhole(sel.grossMargin)}</span>
                </div>
                <div className="text-[11px] opacity-80">Floor threshold: {pct(config.minNetMargin)}</div>
              </div>
            )}

            {/* Below-Floor Manager Approval Workflow */}
            {saved && !dirty && sel.belowFloor && (
              <div className="rounded-xl border border-[var(--c-line)] bg-[var(--c-panel-2)] p-3.5 space-y-2.5 text-[12.5px]">
                <div className="flex items-center gap-2 font-semibold">
                  {approvedRevision ? (
                    <>
                      <CheckCircle2 className="size-4 text-[var(--c-good)]" />
                      <span className="text-[var(--c-good)]">Approved by {saved.approval?.decidedBy}</span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="size-4 text-[var(--c-bad)]" />
                      <span className="text-[var(--c-bad)]">
                        {saved.approval?.status === 'pending'
                          ? `Approval pending (${saved.approval.requestedBy})`
                          : saved.approval?.status === 'rejected'
                            ? `Rejected by ${saved.approval.decidedBy}`
                            : 'Below Margin Floor — Approval Required'}
                      </span>
                    </>
                  )}
                </div>

                {!approvedRevision && role === 'sales' && saved.approval?.status !== 'pending' && (
                  <div className="space-y-2">
                    <input
                      value={approvalReason}
                      onChange={e => setApprovalReason(e.target.value)}
                      placeholder="Commercial justification for manager…"
                      className="field w-full py-1.5 text-[12px]"
                    />
                    <button type="button" onClick={() => void handleRequestApproval()} className="btn w-full py-1.5 text-[12.5px]">
                      Request Manager Approval
                    </button>
                  </div>
                )}

                {!approvedRevision && (role === 'manager' || role === 'admin') && (
                  <div className="space-y-2">
                    <input
                      value={decisionNote}
                      onChange={e => setDecisionNote(e.target.value)}
                      placeholder="Manager approval/rejection note…"
                      className="field w-full py-1.5 text-[12px]"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDecision('approved')}
                        className="btn bg-[var(--c-good)] text-white py-1.5 text-[12px]"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDecision('rejected')}
                        className="btn bg-[var(--c-bad)] text-white py-1.5 text-[12px]"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Quote Status Transitions */}
            {saved && (
              <div className="space-y-2 border-t border-[var(--c-line)] pt-3">
                <span className="eyebrow">Workflow Status</span>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['draft', 'sent', 'accepted', 'lost'] as QuoteStatus[]).map(st => (
                    <button
                      key={st}
                      type="button"
                      disabled={dirty || ((st === 'sent' || st === 'accepted') && blockedByFloor)}
                      title={(st === 'sent' || st === 'accepted') && blockedByFloor ? 'Manager approval required before sending' : undefined}
                      onClick={() => void handleStatus(st)}
                      className={clsx(
                        'rounded-lg border py-1.5 text-[12px] font-semibold capitalize transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
                        saved.status === st
                          ? 'border-[var(--c-ink)] bg-[var(--c-ink)] text-[var(--c-bg)]'
                          : 'border-[var(--c-line)] text-[var(--c-ink-2)] hover:bg-[var(--c-panel-2)]',
                      )}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Audit History */}
          {saved && saved.history.length > 0 && (
            <div className="card p-4 space-y-2.5">
              <div className="flex items-center gap-1.5 text-[var(--c-ink-3)]">
                <History className="size-3.5" />
                <span className="eyebrow">Audit Trail</span>
              </div>
              <ul className="space-y-2 text-[12px]">
                {[...saved.history].reverse().slice(0, 8).map((h, i) => (
                  <li key={i} className="flex justify-between gap-2 border-b border-[var(--c-line)] pb-1.5 last:border-0 last:pb-0">
                    <div>
                      <span className="font-semibold">{h.what}</span>
                      <div className="text-[11px] text-[var(--c-ink-3)]">{h.by}</div>
                    </div>
                    <span className="shrink-0 font-mono-num text-[11px] text-[var(--c-ink-3)]">{shortDateTime(h.at)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>

      {/* Modals */}
      <ProductPalette config={config} />
      <IntakeSheet config={config} />
      <TakeoffSheet config={config} />
    </div>
  );
}
