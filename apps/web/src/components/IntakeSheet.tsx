import { useEffect, useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import clsx from 'clsx';
import { CheckCircle2, FileAudio, ImagePlus, Mail, Sparkles, X } from 'lucide-react';
import type { PricingConfig } from '@helios/engine';
import { api, ApiError, type IntakeResult } from '../lib/api';
import { useDraft } from '../state/draft';
import { toast, useUi } from '../state/ui';

const SAMPLE_RFQ = `Hi HeliosGrid team,

We are upgrading our cold-storage logistics facility in San Jose (ZIP 95131) and would like a turnkey quote for:
- 220 of your 550W mono bifacial solar panels with flat-roof ballasted racking
- Two 100kW commercial string inverters (actually check if 1 is enough, or quote 1)
- One 215kWh VaultCell outdoor battery cabinet for peak demand shaving
- PE structural & electrical stamp package plus utility interconnection filing

The warehouse is 10m tall so you'll need a crane lift. Main switchgear is roughly 35m from the roof drop.

Best,
Demo Buyer 04
Ops Director, Demo Cold Storage 04
orders@buyer04.example`;

const SAMPLE_RESULT: IntakeResult = {
  customer: {
    name: 'Demo Buyer 04',
    company: 'Demo Cold Storage 04',
    email: 'orders@buyer04.example',
  },
  segmentId: 'retail',
  zipCode: '95131',
  roofType: 'flat_ballast',
  site: { craneAccess: true, gridUpgrade: false, cableRunM: 35 },
  lines: [
    { sku: 'PV-550M', qty: 220, sourceText: '220 of your 550W mono bifacial solar panels', confidence: 'clear' },
    { sku: 'MNT-FLAT', qty: 220, sourceText: 'flat-roof ballasted racking', confidence: 'clear' },
    { sku: 'INV-100K', qty: 1, sourceText: 'Two 100kW commercial string inverters (or quote 1)', confidence: 'check', note: '121 kWp DC fits 1 × 100kW inverter at 1.21 DC:AC ratio' },
    { sku: 'BESS-215', qty: 1, sourceText: 'One 215kWh VaultCell outdoor battery cabinet', confidence: 'clear' },
    { sku: 'SVC-ENG', qty: 1, sourceText: 'PE structural & electrical stamp package', confidence: 'clear' },
    { sku: 'SVC-INTER', qty: 1, sourceText: 'utility interconnection filing', confidence: 'clear' },
  ],
  unmatched: [],
};

export function IntakeSheet({ config }: { config: PricingConfig }) {
  const open = useUi(s => s.intakeOpen);
  const setOpen = useUi(s => s.setIntakeOpen);
  const [text, setText] = useState(SAMPLE_RFQ);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<(IntakeResult & { demo?: boolean }) | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  const productMap = useMemo(() => new Map(config.products.map(p => [p.sku, p])), [config]);

  useEffect(() => {
    if (open) {
      setResult(null);
      setError(null);
    }
  }, [open, text, files]);

  const toB64 = (f: File) =>
    new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1] ?? '');
      r.onerror = () => rej(new Error(`Could not read ${f.name}`));
      r.readAsDataURL(f);
    });

  const runExtract = async () => {
    setError(null);
    setBusy(true);
    try {
      const images = await Promise.all(
        files
          .filter(f => /^image\/(png|jpeg|webp)$/.test(f.type))
          .slice(0, 6)
          .map(async f => ({ mediaType: f.type, data: await toB64(f) })),
      );
      const audioFile = files.find(f => f.type.startsWith('audio/'));
      const res = await api.intake(text, {
        images,
        audio: audioFile ? { mediaType: audioFile.type, data: await toB64(audioFile), name: audioFile.name } : undefined,
      });
      setResult(res);
      setPicked(Object.fromEntries(res.lines.map(l => [l.sku, true])));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'intake-not-configured') {
        if (text.trim() !== SAMPLE_RFQ.trim() || files.length) {
          setError('Offline replay supports only the original sample email without attachments.');
          return;
        }
        await new Promise(r => setTimeout(r, 450));
        setResult({ ...SAMPLE_RESULT, demo: true });
        setPicked(Object.fromEntries(SAMPLE_RESULT.lines.map(l => [l.sku, true])));
      } else {
        setError((err as Error).message);
      }
    } finally {
      setBusy(false);
    }
  };

  const applyToDraft = () => {
    if (!result) return;
    const s = useDraft.getState();
    const selected = result.lines.filter(l => picked[l.sku]);
    selected.forEach(l => s.addLine(l.sku, l.qty, true));
    if (result.customer.name) s.setCustomer({ name: result.customer.name });
    if (result.customer.company) s.setCustomer({ company: result.customer.company });
    if (result.customer.email) s.setCustomer({ email: result.customer.email });
    s.setCustomer({ source: 'email' });
    if (result.segmentId) s.setEnquiry({ segmentId: result.segmentId });
    if (result.zipCode) s.setEnquiry({ zipCode: result.zipCode });
    if (result.roofType) s.setRoofType(result.roofType);
    if (result.site) {
      s.setSite({
        ...(result.site.craneAccess !== undefined ? { craneAccess: result.site.craneAccess } : {}),
        ...(result.site.gridUpgrade !== undefined ? { gridUpgrade: result.site.gridUpgrade } : {}),
        ...(result.site.cableRunM !== undefined ? { cableRunM: result.site.cableRunM } : {}),
      });
    }
    setOpen(false);
    toast(`Applied ${selected.length} extracted BOM items — priced deterministically by @helios/engine.`);
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/55 backdrop-blur-xs" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[6vh] z-50 grid max-h-[88vh] w-[min(1040px,calc(100vw-24px))] -translate-x-1/2 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-2xl border border-[var(--c-line)] bg-[var(--c-panel)] shadow-2xl"
        >
          <header className="flex items-center justify-between gap-3 border-b border-[var(--c-line)] px-6 py-4">
            <div className="flex items-center gap-2.5">
              <Mail className="size-5 text-[var(--c-accent)]" />
              <div>
                <Dialog.Title className="text-[17px] font-semibold">Multimodal RFQ Intake</Dialog.Title>
                <p className="text-[12.5px] text-[var(--c-ink-3)]">
                  AI extracts suggested SKUs &amp; site flags from email, photos, or voice notes; you confirm, then the engine prices.
                </p>
              </div>
            </div>
            <Dialog.Close className="btn-ghost px-2.5">
              <X className="size-4" />
            </Dialog.Close>
          </header>

          <div className="grid min-h-0 overflow-y-auto md:grid-cols-2">
            {/* Left: raw RFQ input */}
            <div className="flex flex-col gap-3 border-b border-[var(--c-line)] p-5 md:border-b-0 md:border-r">
              <span className="eyebrow">Incoming Email / RFQ Text</span>
              <textarea
                value={text}
                onChange={e => setText(e.target.value)}
                rows={13}
                className="field flex-1 resize-none text-[13.5px] leading-relaxed"
              />
              <div className="flex flex-wrap items-center gap-2">
                <label className="btn-ghost cursor-pointer text-[12.5px]">
                  <ImagePlus className="size-3.5" />
                  Attach Site Photo / Voice Note
                  <input
                    type="file"
                    multiple
                    accept="image/png,image/jpeg,image/webp,audio/*"
                    className="hidden"
                    onChange={e => {
                      const added = Array.from(e.target.files ?? []);
                      setFiles(prev => [...prev, ...added].slice(0, 6));
                      e.target.value = '';
                    }}
                  />
                </label>
                {files.map(f => (
                  <span
                    key={f.name}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--c-panel-2)] px-2.5 py-1 text-[11.5px]"
                  >
                    {f.type.startsWith('audio/') && <FileAudio className="size-3" />}
                    <span className="max-w-[140px] truncate">{f.name}</span>
                    <button type="button" onClick={() => setFiles(fs => fs.filter(x => x !== f))} className="cursor-pointer">
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
              {error && <p className="rounded-xl bg-[var(--c-bad-bg)] px-3 py-2 text-[12.5px] text-[var(--c-bad)]">{error}</p>}
            </div>

            {/* Right: structured review */}
            <div className="flex flex-col gap-4 bg-[var(--c-panel-2)] p-5">
              {!result ? (
                <div className="my-auto grid place-items-center gap-3 py-12 text-center">
                  <Sparkles className="size-8 text-[var(--c-accent)]" />
                  <p className="max-w-xs text-[13.5px] text-[var(--c-ink-2)]">
                    Click <strong>Extract Structured BOM</strong> to parse SKUs, quantities, ZIP code, and roof/crane constraints.
                  </p>
                  <p className="max-w-xs text-[12px] text-[var(--c-ink-3)]">
                    Works offline with built-in demo extraction when <code>INTAKE_API_KEY</code> is not set.
                  </p>
                </div>
              ) : (
                <>
                  {result.demo && (
                    <div className="rounded-xl bg-[var(--c-sky-bg)] px-3.5 py-2 text-[12px] text-[var(--c-sky)] font-medium">
                      Demo extraction mode (no <code>INTAKE_API_KEY</code> configured). Set an OpenAI-compatible key for live parsing.
                    </div>
                  )}

                  <div className="rounded-xl border border-[var(--c-line)] bg-[var(--c-panel)] p-3.5 text-[12.5px] space-y-1">
                    <span className="eyebrow">Extracted Site &amp; Customer</span>
                    <div className="font-semibold">
                      {result.customer.company || result.customer.name} {result.customer.company && result.customer.name ? `· ${result.customer.name}` : ''}
                    </div>
                    <div className="text-[var(--c-ink-3)]">
                      ZIP {result.zipCode || '—'} · Roof: {result.roofType?.replace('_', ' ') || '—'} · Cable: {result.site.cableRunM ?? 25}m
                      {result.site.craneAccess ? ' · Crane lift required' : ''}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <span className="eyebrow">Suggested Lines (Human Review)</span>
                    {result.lines.map(l => {
                      const prod = productMap.get(l.sku);
                      return (
                        <label
                          key={l.sku}
                          className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--c-line)] bg-[var(--c-panel)] p-3"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(picked[l.sku])}
                            onChange={e => setPicked(p => ({ ...p, [l.sku]: e.target.checked }))}
                            className="mt-1 size-4 accent-[var(--c-accent)]"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[13.5px] font-semibold">
                                {l.qty} × {prod?.name ?? l.sku}
                              </span>
                              <span
                                className={clsx(
                                  'rounded-full px-2 py-0.5 text-[11px] font-semibold',
                                  l.confidence === 'clear'
                                    ? 'bg-[var(--c-good-bg)] text-[var(--c-good)]'
                                    : 'bg-[var(--c-warn-bg)] text-[var(--c-warn)]',
                                )}
                              >
                                {l.confidence === 'clear' ? 'Clear match' : 'Check'}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[12px] text-[var(--c-ink-3)]">“{l.sourceText}”</p>
                            {l.note && <p className="mt-1 text-[12px] font-medium text-[var(--c-warn)]">{l.note}</p>}
                          </div>
                        </label>
                      );
                    })}
                  </div>

                  {result.unmatched.length > 0 && (
                    <div className="rounded-xl bg-[var(--c-warn-bg)] p-3 text-[12.5px] text-[var(--c-warn)]">
                      <strong>Unmatched items:</strong>{' '}
                      {result.unmatched.map(u => `${u.text} (${u.reason})`).join('; ')}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          <footer className="flex items-center justify-between border-t border-[var(--c-line)] px-6 py-3.5">
            <span className="text-[12px] text-[var(--c-ink-3)]">
              Probabilistic extraction stops here — pricing stays 100% deterministic.
            </span>
            <div className="flex gap-2">
              <button type="button" onClick={() => void runExtract()} disabled={busy || text.trim().length < 10} className="btn-ghost">
                <Sparkles className="size-4" />
                {busy ? 'Extracting…' : result ? 'Re-extract' : 'Extract Structured BOM'}
              </button>
              {result && (
                <button type="button" onClick={applyToDraft} className="btn btn-accent">
                  <CheckCircle2 className="size-4" />
                  Apply to Quote
                </button>
              )}
            </div>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
