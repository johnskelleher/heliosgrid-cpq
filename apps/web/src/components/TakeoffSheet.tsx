import { useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, FileText, Link2, Ruler, Sparkles, Upload, X } from 'lucide-react';
import { computeSiteAreas, sizeSystemFromAreas, type PricingConfig } from '@helios/engine';
import { api, type TakeoffFile, type TakeoffRun } from '../lib/api';
import { MAX_DETAILS, pdfDetailQuadrants, pdfToImages } from '../lib/pdfPages';
import { useDraft } from '../state/draft';
import { toast, useUi } from '../state/ui';

const SAMPLE_PLANS = [
  { file: 'warehouse-a.pdf', label: 'Warehouse A (Clean Vector · 777 m²)' },
  { file: 'distribution-hub-b.pdf', label: 'Distribution Hub B (Multi-Zone · 1,240 m²)' },
  { file: 'distribution-hub-b-scan.pdf', label: 'Hub B Field Scan (Skewed · 1,240 m²)' },
];

const readAsTakeoffFile = (f: File) =>
  new Promise<TakeoffFile>((res, rej) => {
    const r = new FileReader();
    r.onload = () =>
      res({
        name: f.name,
        mediaType: (f.type || 'application/pdf') as TakeoffFile['mediaType'],
        data: String(r.result).split(',')[1] ?? '',
      });
    r.onerror = () => rej(new Error(`Could not read ${f.name}`));
    r.readAsDataURL(f);
  });

export function TakeoffSheet({ config }: { config: PricingConfig }) {
  const open = useUi(s => s.takeoffOpen);
  const setOpen = useUi(s => s.setTakeoffOpen);
  const modelsQuery = useQuery({ queryKey: ['takeoff-models'], queryFn: api.takeoffModels, enabled: open });

  const [files, setFiles] = useState<File[]>([]);
  const [linkUrl, setLinkUrl] = useState('');
  const [fetchingLink, setFetchingLink] = useState(false);
  const [note, setNote] = useState('');
  const [detailTiling, setDetailTiling] = useState(true);
  const [modelKey, setModelKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runs, setRuns] = useState<(TakeoffRun & { id: number })[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [includeOptional, setIncludeOptional] = useState(false);

  // Deterministic sizing equipment choices
  const panels = useMemo(() => config.products.filter(p => p.active && p.category === 'panels'), [config]);
  const inverters = useMemo(() => config.products.filter(p => p.active && p.category === 'inverters'), [config]);
  const batteries = useMemo(() => config.products.filter(p => p.active && p.category === 'batteries'), [config]);
  const [panelSku, setPanelSku] = useState('PV-550M');
  const [inverterSku, setInverterSku] = useState('INV-100K');
  const [batterySku, setBatterySku] = useState('BESS-215');
  const [batteryQty, setBatteryQty] = useState(1);

  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (modelsQuery.data && !modelKey) setModelKey(modelsQuery.data.defaultModel);
  }, [modelsQuery.data, modelKey]);

  const loadSample = async (fileName: string) => {
    setError(null);
    setSelectedRunId(null);
    try {
      const res = await fetch(`/sample-plans/${fileName}`);
      if (!res.ok) throw new Error(`Sample plan ${fileName} not found.`);
      const blob = await res.blob();
      const f = new File([blob], fileName, { type: 'application/pdf' });
      setFiles([f]);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const addFromUrl = async () => {
    if (!linkUrl.trim()) return;
    setError(null);
    setFetchingLink(true);
    try {
      const f = await api.fetchRemotePlan(linkUrl.trim());
      setFiles(prev => [...prev.filter(x => x.name !== f.name), f].slice(0, 6));
      setLinkUrl('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setFetchingLink(false);
    }
  };

  const runVision = async () => {
    if (!files.length) return;
    setError(null);
    setBusy(true);
    try {
      const modelInfo = modelsQuery.data?.models.find(m => m.key === modelKey);
      const encoded = await Promise.all(files.map(readAsTakeoffFile));
      let payload: TakeoffFile[] = [];
      let detailBudget = modelInfo?.provider === 'demo' ? 0 : MAX_DETAILS;

      for (const f of encoded) {
        const isPdf = f.mediaType === 'application/pdf';
        if (isPdf && modelInfo && !modelInfo.pdf) {
          payload.push(...(await pdfToImages(f, 1800)));
        } else {
          payload.push(f);
        }
        if (isPdf && detailTiling && detailBudget >= 4 && modelInfo?.pdf) {
          const tiles = await pdfDetailQuadrants(f, detailBudget);
          detailBudget -= tiles.length;
          payload.push(...tiles);
        }
      }
      payload = payload.slice(0, 80);

      const res = await api.runTakeoffJob({ model: modelKey, files: payload, note: note.trim() || undefined });
      const id = Date.now();
      setRuns(prev => [...prev, { ...res, id }]);
      setSelectedRunId(id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const currentRun = runs.find(r => r.id === selectedRunId) ?? null;
  useEffect(() => {
    setRuns([]);
    setSelectedRunId(null);
  }, [files]);
  const areas = useMemo(
    () => (currentRun ? computeSiteAreas(currentRun.extraction, { includeOptional }) : null),
    [currentRun, includeOptional],
  );
  const sized = useMemo(() => {
    if (!areas || currentRun?.extraction.confidence === 'low') return null;
    const panel = panels.find(p => p.sku === panelSku) ?? panels[0]!;
    const inverter = inverters.find(i => i.sku === inverterSku) ?? inverters[0]!;
    const mounting = config.products.find(p => p.active && p.category === 'mounting' && p.compatibleRoof === areas.dominantRoofType);
    const battery = batteries.find(b => b.sku === batterySku);
    const eng = config.products.find(p => p.sku === 'SVC-ENG');
    return sizeSystemFromAreas(areas, {
      panel,
      inverter,
      mounting,
      battery,
      batteryQty,
      includeEngineering: eng,
    });
  }, [currentRun, areas, panels, panelSku, inverters, inverterSku, batteries, batterySku, batteryQty, config.products]);

  const applySizedToQuote = () => {
    if (!sized || !currentRun || !areas) return;
    const s = useDraft.getState();
    s.replaceLines(sized.lines.map(l => ({ sku: l.sku, qty: l.qty })));
    s.setRoofType(sized.roofType);
    s.setSite({ cableRunM: sized.cableRunM });
    s.setCustomer({ source: 'site-plan' });

    const primary = currentRun.extraction.roofZones[0];
    if (primary) {
      s.setVisual({
        building: currentRun.extraction.roofZones.length > 1 ? 'distribution' : 'warehouse',
        roofWidthM: Math.max(12, Math.min(120, Math.round(primary.widthM))),
        roofLengthM: Math.max(10, Math.min(80, Math.round(primary.lengthM))),
        setbackM: Math.max(0.5, Math.min(4, primary.setbackM || 1.5)),
      });
    }
    const summaryNote = `Auto-sized from site plan (${currentRun.files[0]}) via ${currentRun.model.label}: ${areas.usableM2} m² usable area -> ${sized.dcKwp} kWp DC / ${sized.acKw} kW AC.`;
    s.setNotes(summaryNote);
    setOpen(false);
    toast(`Applied ${sized.dcKwp} kWp system (${sized.panelCount} modules) and synced 2D/3D roof dimensions.`);
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/55 backdrop-blur-xs" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[4vh] z-50 grid max-h-[92vh] w-[min(1180px,calc(100vw-24px))] -translate-x-1/2 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-2xl border border-[var(--c-line)] bg-[var(--c-panel)] shadow-2xl"
        >
          <header className="flex items-center justify-between gap-3 border-b border-[var(--c-line)] px-6 py-4">
            <div className="flex items-center gap-2.5">
              <Ruler className="size-5 text-[var(--c-accent)]" />
              <div>
                <Dialog.Title className="text-[17px] font-semibold">AI Site-Plan Vision Takeoff Studio</Dialog.Title>
                <p className="text-[12.5px] text-[var(--c-ink-3)]">
                  Vision models measure roof geometry &amp; obstructions; deterministic code packs modules &amp; sizes inverters.
                </p>
              </div>
            </div>
            <Dialog.Close className="btn-ghost px-2.5">
              <X className="size-4" />
            </Dialog.Close>
          </header>

          <div className="grid min-h-0 overflow-y-auto md:grid-cols-[380px_minmax(0,1fr)]">
            {/* Left column: drawings, sample fixtures, URL fetch, model picker */}
            <div className="flex flex-col gap-4 border-b border-[var(--c-line)] p-5 md:border-b-0 md:border-r">
              <div className="space-y-2">
                <span className="eyebrow">1-Click Ground-Truth Sample Plans</span>
                <div className="grid gap-1.5">
                  {SAMPLE_PLANS.map(sp => (
                    <button
                      key={sp.file}
                      type="button"
                      onClick={() => void loadSample(sp.file)}
                      className="flex items-center gap-2 rounded-xl border border-[var(--c-line)] bg-[var(--c-panel-2)] px-3 py-2 text-left text-[12.5px] font-medium hover:border-[var(--c-accent)] transition cursor-pointer"
                    >
                      <FileText className="size-3.5 text-[var(--c-accent)] shrink-0" />
                      <span className="truncate">{sp.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <span className="eyebrow">Upload Custom Plan or Fetch URL</span>
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--c-line-2)] bg-[var(--c-panel-2)] px-3 py-4 text-[13px] font-medium text-[var(--c-ink-2)] hover:border-[var(--c-accent)] transition cursor-pointer"
                >
                  <Upload className="size-4" />
                  Choose PDF / PNG / JPEG site plan
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  accept=".pdf,image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={e => {
                    setFiles(Array.from(e.target.files ?? []).slice(0, 6));
                    e.target.value = '';
                  }}
                />
                <form
                  className="flex gap-1.5"
                  onSubmit={e => {
                    e.preventDefault();
                    void addFromUrl();
                  }}
                >
                  <input
                    type="url"
                    value={linkUrl}
                    onChange={e => setLinkUrl(e.target.value)}
                    placeholder="https://… (SSRF-checked public plan URL)"
                    className="field min-w-0 flex-1 py-1.5 text-[12.5px]"
                  />
                  <button type="submit" disabled={!linkUrl.trim() || fetchingLink} className="btn-ghost px-2.5 text-[12px]">
                    <Link2 className="size-3.5" />
                  </button>
                </form>

                {files.length > 0 && (
                  <ul className="space-y-1">
                    {files.map(f => (
                      <li
                        key={f.name}
                        className="flex items-center gap-2 rounded-lg bg-[var(--c-panel-2)] px-2.5 py-1.5 text-[12px]"
                      >
                        <FileText className="size-3.5 shrink-0 text-[var(--c-ink-3)]" />
                        <span className="min-w-0 flex-1 truncate font-medium">{f.name}</span>
                        <button type="button" onClick={() => setFiles(fs => fs.filter(x => x !== f))} className="cursor-pointer">
                          <X className="size-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-2">
                <span className="eyebrow">Vision Provider &amp; Model</span>
                <select
                  value={modelKey}
                  onChange={e => setModelKey(e.target.value)}
                  className="field w-full text-[13px]"
                >
                  {(modelsQuery.data?.models ?? []).map(m => (
                    <option key={m.key} value={m.key}>
                      {m.label} {m.available ? '' : '(API key not set)'}
                    </option>
                  ))}
                </select>

                <label className="flex items-start gap-2 text-[12px] text-[var(--c-ink-2)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={detailTiling}
                    onChange={e => setDetailTiling(e.target.checked)}
                    className="mt-0.5 size-3.5 accent-[var(--c-accent)]"
                  />
                  <span>
                    <strong>4,000px Quadrant Tiling</strong> — slices large A3/A1 sheets into 4 overlapping crops for small dimension callouts.
                  </span>
                </label>

                <textarea
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  rows={2}
                  placeholder="Optional engineer note (e.g. ignore north canopy)…"
                  className="field w-full resize-none text-[12.5px]"
                />
              </div>

              {error && <p className="rounded-xl bg-[var(--c-bad-bg)] px-3 py-2 text-[12.5px] text-[var(--c-bad)]">{error}</p>}

              {/* Session Multi-Model Comparison Table */}
              {runs.length > 0 && (
                <div className="space-y-1.5">
                  <span className="eyebrow">Session Benchmark Comparison</span>
                  <div className="overflow-x-auto rounded-xl border border-[var(--c-line)]">
                    <table className="w-full text-left text-[11.5px]">
                      <thead className="bg-[var(--c-panel-2)] text-[var(--c-ink-3)]">
                        <tr>
                          <th className="px-2.5 py-1.5">Model</th>
                          <th className="px-2 py-1.5 text-right">Usable m²</th>
                          <th className="px-2 py-1.5 text-right">Time</th>
                          <th className="px-2.5 py-1.5 text-right">Cost</th>
                        </tr>
                      </thead>
                      <tbody>
                        {runs.map(r => {
                          const a = computeSiteAreas(r.extraction);
                          return (
                            <tr
                              key={r.id}
                              onClick={() => setSelectedRunId(r.id)}
                              className={clsx(
                                'cursor-pointer border-t border-[var(--c-line)]',
                                r.id === selectedRunId ? 'bg-[var(--c-accent-bg)] font-semibold' : 'hover:bg-[var(--c-panel-2)]',
                              )}
                            >
                              <td className="px-2.5 py-1.5 truncate max-w-[140px]">{r.model.label}</td>
                              <td className="px-2 py-1.5 text-right font-mono-num">{a.usableM2}</td>
                              <td className="px-2 py-1.5 text-right font-mono-num">{r.seconds}s</td>
                              <td className="px-2.5 py-1.5 text-right font-mono-num">${r.usage.costUsd.toFixed(4)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Right column: measured zones & deterministic sizing */}
            <div className="flex flex-col gap-4 bg-[var(--c-panel-2)] p-5">
              {busy ? (
                <div className="my-auto grid place-items-center gap-3 py-16 text-center">
                  <Sparkles className="size-8 animate-pulse text-[var(--c-accent)]" />
                  <p className="text-[14px] font-medium">Processing site plan…</p>
                  <p className="text-[12.5px] text-[var(--c-ink-3)]">Extracting roof spans, setbacks, and obstructions into strict JSON Schema.</p>
                </div>
              ) : currentRun?.extraction.confidence === "low" ? (
                <p role="alert">Review the source dimensions. Low confidence prevents automatic sizing.</p>
              ) : !currentRun || !areas || !sized ? (
                <div className="my-auto grid place-items-center gap-2 py-16 text-center">
                  <Ruler className="size-8 text-[var(--c-ink-3)]" />
                  <p className="max-w-sm text-[13.5px] text-[var(--c-ink-2)]">
                    Offline mode replays measurements for the three bundled PDFs only. Select one and click <strong>Measure Site Plan</strong>.
                  </p>
                </div>
              ) : (
                <>
                  {/* Measured Geometry Summary */}
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="rounded-xl border border-[var(--c-line)] bg-[var(--c-panel)] p-3">
                      <span className="eyebrow">Usable Roof Area</span>
                      <div className="mt-1 font-mono-num text-[20px] font-bold">{areas.usableM2.toLocaleString()} m²</div>
                      <span className="text-[11.5px] text-[var(--c-ink-3)]">Gross {areas.totalGrossM2} m² · Obs -{areas.totalObstructionsM2} m²</span>
                    </div>
                    <div className="rounded-xl border border-[var(--c-line)] bg-[var(--c-panel)] p-3">
                      <span className="eyebrow">Auto-Sized PV</span>
                      <div className="mt-1 font-mono-num text-[20px] font-bold text-[var(--c-accent)]">{sized.dcKwp} kWp</div>
                      <span className="text-[11.5px] text-[var(--c-ink-3)]">{sized.panelCount} panels · {sized.acKw} kW AC</span>
                    </div>
                    <div className="rounded-xl border border-[var(--c-line)] bg-[var(--c-panel)] p-3">
                      <span className="eyebrow">Confidence &amp; Scale</span>
                      <div className="mt-1 text-[16px] font-bold capitalize">{currentRun.extraction.confidence}</div>
                      <span className="text-[11.5px] text-[var(--c-ink-3)] truncate block">{currentRun.extraction.scale.stated}</span>
                    </div>
                  </div>

                  {/* Zones table */}
                  <div className="rounded-xl border border-[var(--c-line)] bg-[var(--c-panel)] p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="eyebrow">Measured Roof Zones (Auditable Geometry)</span>
                      {areas.optionalUsableM2 > 0 && (
                        <label className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={includeOptional}
                            onChange={e => setIncludeOptional(e.target.checked)}
                            className="accent-[var(--c-accent)]"
                          />
                          <span>Include optional zones (+{areas.optionalUsableM2} m²)</span>
                        </label>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      {areas.zones.map(z => (
                        <div
                          key={z.name}
                          className={clsx(
                            'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--c-line)] px-3 py-2 text-[12.5px]',
                            z.optional && !includeOptional && 'opacity-55',
                          )}
                        >
                          <div>
                            <span className="font-semibold">{z.name}</span>{' '}
                            {z.optional && (
                              <span className="rounded bg-[var(--c-warn-bg)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--c-warn)]">
                                Optional
                              </span>
                            )}
                            <div className="text-[11.5px] text-[var(--c-ink-3)]">
                              {z.sheet} · {z.roofType.replace('_', ' ')} · Az {z.azimuthDeg}° · Tilt {z.tiltDeg}°
                            </div>
                          </div>
                          <div className="text-right font-mono-num">
                            <div className="font-semibold">{z.usableM2} m² usable</div>
                            <div className="text-[11px] text-[var(--c-ink-3)]">
                              Gross {z.grossM2} · Obs -{z.obstructionsM2}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Deterministic Equipment Selector */}
                  <div className="rounded-xl border border-[var(--c-line)] bg-[var(--c-panel)] p-3.5 space-y-3">
                    <span className="eyebrow">Deterministic System Sizing Controls</span>
                    <div className="grid gap-2.5 sm:grid-cols-3 text-[12.5px]">
                      <label className="grid gap-1">
                        <span className="text-[var(--c-ink-3)]">PV Module</span>
                        <select value={panelSku} onChange={e => setPanelSku(e.target.value)} className="field py-1.5 text-[12.5px]">
                          {panels.map(p => (
                            <option key={p.sku} value={p.sku}>
                              {p.sku} ({p.wattPeak}W)
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="grid gap-1">
                        <span className="text-[var(--c-ink-3)]">Inverter</span>
                        <select value={inverterSku} onChange={e => setInverterSku(e.target.value)} className="field py-1.5 text-[12.5px]">
                          {inverters.map(i => (
                            <option key={i.sku} value={i.sku}>
                              {i.sku} ({i.acKw}kW)
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="grid gap-1">
                        <span className="text-[var(--c-ink-3)]">BESS Storage Cabinets</span>
                        <div className="flex gap-1.5">
                          <select value={batterySku} onChange={e => setBatterySku(e.target.value)} className="field min-w-0 flex-1 py-1.5 text-[12.5px]">
                            {batteries.map(b => (
                              <option key={b.sku} value={b.sku}>
                                {b.sku}
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min={0}
                            max={6}
                            value={batteryQty}
                            onChange={e => setBatteryQty(Math.max(0, Number(e.target.value) || 0))}
                            className="field w-14 py-1.5 font-mono-num text-center text-[12.5px]"
                          />
                        </div>
                      </label>
                    </div>

                    <div className="space-y-1 border-t border-[var(--c-line)] pt-2.5">
                      <span className="eyebrow">Traceable Arithmetic Workings</span>
                      {sized.lines.map(l => (
                        <div key={l.sku} className="flex justify-between gap-3 text-[12px]">
                          <span className="font-mono-num font-semibold shrink-0">
                            {l.qty} × {l.sku}
                          </span>
                          <span className="text-right text-[var(--c-ink-3)]">{l.workings}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {currentRun.extraction.warnings.length > 0 && (
                    <div className="flex items-start gap-2 rounded-xl bg-[var(--c-warn-bg)] p-3 text-[12px] text-[var(--c-warn)]">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                      <div>{currentRun.extraction.warnings.join(' · ')}</div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          <footer className="flex items-center justify-between border-t border-[var(--c-line)] px-6 py-3.5">
            <span className="text-[12px] text-[var(--c-ink-3)]">
              {modelKey === 'demo' ? 'Offline replay · no live AI call' : 'Check dimensions before applying.'}
            </span>
            <div className="flex gap-2">
              <button type="button" onClick={() => void runVision()} disabled={busy || !files.length} className="btn-ghost">
                <Sparkles className="size-4" />
                {busy ? 'Measuring…' : 'Measure Site Plan'}
              </button>
              {sized && sized.lines.length > 0 && (
                <button type="button" onClick={applySizedToQuote} className="btn btn-accent">
                  <CheckCircle2 className="size-4" />
                  Apply Sized System to Quote
                </button>
              )}
            </div>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
