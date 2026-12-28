import { useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AlertTriangle, CheckCircle2, Database, Download, FileSpreadsheet, RotateCcw, Save, Upload, X } from 'lucide-react';
import type { PricingConfig } from '@helios/engine';
import { api, useConfig, useSaveConfig, type WorkbookCheck } from '../lib/api';
import { shortDateTime } from '../lib/format';
import { toast, useUi } from '../state/ui';

export function Rules() {
  const config = useConfig();
  const role = useUi(s => s.role);

  if (role === 'sales') {
    return (
      <div className="card p-10 text-center space-y-2">
        <h1 className="text-[20px] font-bold">Restricted to Managers &amp; Admins</h1>
        <p className="text-[14px] text-[var(--c-ink-3)]">
          The server redacts internal wholesale costs and margin rules for the Sales role. Switch to Manager or Admin in the top bar to inspect or edit rules.
        </p>
      </div>
    );
  }
  if (!config.data) return <div className="card p-10 text-center text-[var(--c-ink-3)]">Loading pricing rules…</div>;
  return <RulesEditor key={config.data.version} saved={config.data} isAdmin={role === 'admin'} />;
}

function RulesEditor({ saved, isAdmin }: { saved: PricingConfig; isAdmin: boolean }) {
  const [cfg, setCfg] = useState<PricingConfig>(() => structuredClone(saved));
  const [check, setCheck] = useState<WorkbookCheck | null>(null);
  const save = useSaveConfig();
  const fileRef = useRef<HTMLInputElement>(null);

  const dirty = JSON.stringify(cfg) !== JSON.stringify(saved);
  const mutate = (fn: (draft: PricingConfig) => void) =>
    setCfg(prev => {
      const next = structuredClone(prev);
      fn(next);
      return next;
    });

  const handleSave = () => {
    save.mutate(cfg, {
      onSuccess: c => toast(`Saved pricing rules as Version ${c.version}.`),
      onError: e => toast((e as Error).message),
    });
  };

  const handleReset = async () => {
    if (!window.confirm('Restore seed default pricing rules as a new version?')) return;
    try {
      const next = await api.resetConfig();
      setCfg(next);
      toast(`Restored defaults as Version ${next.version}.`);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const handleUploadWorkbook = async (file?: File) => {
    if (!file) return;
    try {
      const res = await api.checkWorkbook(file);
      setCheck(res);
    } catch (err) {
      toast((err as Error).message);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const commitImport = () => {
    if (!check?.config) return;
    save.mutate(check.config, {
      onSuccess: c => {
        setCfg(c);
        setCheck(null);
        toast(`Imported Excel workbook as Pricing Rules Version ${c.version}.`);
      },
      onError: e => toast((e as Error).message),
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="eyebrow">Version {saved.version} · Updated {shortDateTime(saved.updatedAt)}</span>
          <h1 className="text-[28px] font-bold tracking-tight">Pricing Rules &amp; Catalog</h1>
          <p className="mt-1 max-w-2xl text-[14px] text-[var(--c-ink-2)]">
            Every commercial parameter is stored as versioned data. Export to Excel for Finance/Ops review, edit offline, and re-import with automated row-level validation and diff preview.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a href="/api/config/workbook" className="btn-ghost">
            <FileSpreadsheet className="size-4 text-[var(--c-good)]" />
            Export .xlsx
          </a>
          {isAdmin && (
            <>
              <button type="button" onClick={() => fileRef.current?.click()} disabled={dirty} className="btn-ghost">
                <Upload className="size-4" />
                Import .xlsx
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={e => void handleUploadWorkbook(e.target.files?.[0])}
              />
              <a href="/api/admin/backup" className="btn-ghost" title="Download atomic VACUUM INTO SQLite backup">
                <Database className="size-4" />
                SQLite Backup
              </a>
              <button type="button" onClick={() => void handleReset()} className="btn-ghost">
                <RotateCcw className="size-4" />
                Reset
              </button>
              <button type="button" onClick={handleSave} disabled={!dirty || save.isPending} className="btn btn-accent">
                <Save className="size-4" />
                Save New Version
              </button>
            </>
          )}
        </div>
      </div>

      {!isAdmin && (
        <div className="rounded-xl bg-[var(--c-warn-bg)] px-4 py-3 text-[13px] font-medium text-[var(--c-warn)]">
          Manager read-only view — switch to Admin in the header to edit rules or import Excel workbooks.
        </div>
      )}

      {/* Global Settings + Tiers */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card p-5 space-y-4">
          <span className="eyebrow">Global Governance &amp; Site Engineering</span>
          <div className="grid gap-3 sm:grid-cols-2 text-[13px]">
            <label className="grid gap-1">
              <span className="text-[var(--c-ink-3)]">Min Net Margin Floor (%)</span>
              <input
                type="number"
                disabled={!isAdmin}
                step={0.5}
                value={+(cfg.minNetMargin * 100).toFixed(2)}
                onChange={e => mutate(d => { d.minNetMargin = Math.max(0, Number(e.target.value) / 100); })}
                className="field font-mono-num"
              />
            </label>
            <label className="grid gap-1">
              <span className="text-[var(--c-ink-3)]">Sales Tax Rate (%)</span>
              <input
                type="number"
                disabled={!isAdmin}
                step={0.25}
                value={+(cfg.taxRate * 100).toFixed(2)}
                onChange={e => mutate(d => { d.taxRate = Math.max(0, Number(e.target.value) / 100); })}
                className="field font-mono-num"
              />
            </label>
            <label className="grid gap-1">
              <span className="text-[var(--c-ink-3)]">Crane Lift Sell ($)</span>
              <input
                type="number"
                disabled={!isAdmin}
                value={cfg.craneAccessSell}
                onChange={e => mutate(d => { d.craneAccessSell = Math.max(0, Number(e.target.value)); })}
                className="field font-mono-num"
              />
            </label>
            <label className="grid gap-1">
              <span className="text-[var(--c-ink-3)]">Grid Upgrade Sell ($)</span>
              <input
                type="number"
                disabled={!isAdmin}
                value={cfg.gridUpgradeSell}
                onChange={e => mutate(d => { d.gridUpgradeSell = Math.max(0, Number(e.target.value)); })}
                className="field font-mono-num"
              />
            </label>
          </div>
        </section>

        <section className="card p-5 space-y-4">
          <span className="eyebrow">Commercial Margin Tiers</span>
          <div className="space-y-2.5">
            {cfg.tiers.map((t, idx) => (
              <div key={t.id} className="flex items-center gap-3 text-[13px]">
                <span className="w-24 font-mono-num text-[12px] text-[var(--c-ink-3)]">{t.id}</span>
                <input
                  disabled={!isAdmin}
                  value={t.name}
                  onChange={e => mutate(d => { d.tiers[idx]!.name = e.target.value; })}
                  className="field flex-1"
                />
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    disabled={!isAdmin}
                    step={0.5}
                    value={+(t.margin * 100).toFixed(2)}
                    onChange={e => mutate(d => { d.tiers[idx]!.margin = Math.min(0.85, Math.max(0, Number(e.target.value) / 100)); })}
                    className="field w-20 text-right font-mono-num"
                  />
                  <span className="text-[var(--c-ink-3)]">%</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Equipment Catalog Table */}
      <section className="card overflow-hidden">
        <div className="border-b border-[var(--c-line)] px-5 py-4">
          <span className="eyebrow">Equipment &amp; Services Catalog</span>
          <h2 className="text-[17px] font-semibold">Wholesale Costs &amp; Technical Ratings</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-[var(--c-line)] bg-[var(--c-panel-2)] text-[11px] uppercase tracking-wider text-[var(--c-ink-3)]">
              <tr>
                <th className="px-4 py-2.5">SKU</th>
                <th className="px-4 py-2.5">Product</th>
                <th className="px-4 py-2.5">Category</th>
                <th className="px-4 py-2.5 text-right">Wholesale Cost ($)</th>
                <th className="px-4 py-2.5 text-center">Confirmed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--c-line)]">
              {cfg.products.map((p, idx) => (
                <tr key={p.sku}>
                  <td className="px-4 py-2.5 font-mono-num font-semibold">{p.sku}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{p.name}</div>
                    <div className="text-[11.5px] text-[var(--c-ink-3)]">{p.spec}</div>
                  </td>
                  <td className="px-4 py-2.5 capitalize text-[var(--c-ink-2)]">{p.category}</td>
                  <td className="px-4 py-2.5 text-right">
                    <input
                      type="number"
                      disabled={!isAdmin}
                      step="any"
                      value={p.unitCost}
                      onChange={e => mutate(d => { d.products[idx]!.unitCost = Math.max(0, Number(e.target.value) || 0); })}
                      className="field w-28 py-1 text-right font-mono-num text-[13px]"
                    />
                  </td>
                  <td className="px-4 py-2.5 text-center">
                    <input
                      type="checkbox"
                      disabled={!isAdmin}
                      checked={p.confirmed}
                      onChange={e => mutate(d => { d.products[idx]!.confirmed = e.target.checked; })}
                      className="size-4 accent-[var(--c-accent)]"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Regional Labor & Solar Irradiance Table */}
      <section className="card overflow-hidden">
        <div className="border-b border-[var(--c-line)] px-5 py-4">
          <span className="eyebrow">Regional Yield &amp; Installation Matrix</span>
          <h2 className="text-[17px] font-semibold">Regions, Solar Irradiance &amp; Crew Rates</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-[var(--c-line)] bg-[var(--c-panel-2)] text-[11px] uppercase tracking-wider text-[var(--c-ink-3)]">
              <tr>
                <th className="px-4 py-2.5">Region</th>
                <th className="px-4 py-2.5">ZIP Prefixes</th>
                <th className="px-4 py-2.5 text-right">Yield (kWh/kWp)</th>
                <th className="px-4 py-2.5 text-right">Utility ($/kWh)</th>
                <th className="px-4 py-2.5 text-right">Labor Cost ($/kW)</th>
                <th className="px-4 py-2.5 text-right">Labor Sell ($/kW)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--c-line)]">
              {cfg.regions.map((r, idx) => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5">
                    <div className="font-semibold">{r.name}</div>
                    <div className="text-[11.5px] text-[var(--c-ink-3)]">{r.states}</div>
                  </td>
                  <td className="px-4 py-2.5 font-mono-num">{r.zipPrefixes.join(', ')}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num">{r.irradianceKwhPerKwp}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num">${r.gridRatePerKwh.toFixed(2)}</td>
                  <td className="px-4 py-2.5 text-right">
                    <input
                      type="number"
                      disabled={!isAdmin}
                      value={r.laborCostPerKw}
                      onChange={e => mutate(d => { d.regions[idx]!.laborCostPerKw = Math.max(0, Number(e.target.value) || 0); })}
                      className="field w-24 py-1 text-right font-mono-num text-[13px]"
                    />
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <input
                      type="number"
                      disabled={!isAdmin}
                      value={r.laborSellPerKw}
                      onChange={e => mutate(d => { d.regions[idx]!.laborSellPerKw = Math.max(0, Number(e.target.value) || 0); })}
                      className="field w-24 py-1 text-right font-mono-num text-[13px]"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Excel Import Dry-Run Diff Modal */}
      <Dialog.Root open={Boolean(check)} onOpenChange={open => { if (!open) setCheck(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/55 backdrop-blur-xs" />
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed left-1/2 top-[12vh] z-50 w-[min(620px,calc(100vw-24px))] -translate-x-1/2 overflow-hidden rounded-2xl border border-[var(--c-line)] bg-[var(--c-panel)] shadow-2xl"
          >
            <header className="flex items-center justify-between border-b border-[var(--c-line)] px-5 py-4">
              <Dialog.Title className="text-[16px] font-semibold">Excel Workbook Dry-Run Check</Dialog.Title>
              <Dialog.Close className="btn-ghost px-2">
                <X className="size-4" />
              </Dialog.Close>
            </header>
            <div className="max-h-[60vh] overflow-y-auto p-5 space-y-4 text-[13px]">
              {check && check.errors.length > 0 && (
                <div className="rounded-xl bg-[var(--c-bad-bg)] p-3.5 text-[var(--c-bad)] space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="size-4" />
                    Validation Errors ({check.errors.length}) — Import Blocked
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {check.errors.map((e, i) => <li key={i}>{e}</li>)}
                  </ul>
                </div>
              )}

              {check && check.warnings.length > 0 && (
                <div className="rounded-xl bg-[var(--c-warn-bg)] p-3.5 text-[var(--c-warn)] space-y-1">
                  <div className="font-semibold">Warnings</div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {check.warnings.map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                </div>
              )}

              {check && check.changes.length > 0 && (
                <div className="rounded-xl border border-[var(--c-line)] bg-[var(--c-panel-2)] p-3.5 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="size-4 text-[var(--c-good)]" />
                    Summary of Changes
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5 text-[var(--c-ink-2)]">
                    {check.changes.map((c, i) => <li key={i}>{c}</li>)}
                  </ul>
                </div>
              )}
            </div>
            <footer className="flex justify-end gap-2 border-t border-[var(--c-line)] px-5 py-3.5">
              <button type="button" onClick={() => setCheck(null)} className="btn-ghost">
                Cancel
              </button>
              {check?.config && check.errors.length === 0 && (
                <button type="button" onClick={commitImport} className="btn btn-accent">
                  <Download className="size-4" />
                  Save as Version {saved.version + 1}
                </button>
              )}
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
