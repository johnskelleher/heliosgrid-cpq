import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { AlertTriangle, BatteryCharging, Bot, Plus, Ruler, Search, Sun, Zap } from 'lucide-react';
import { useQuotes } from '../lib/api';
import { shortDate, usdWhole } from '../lib/format';

const STATUS_STYLE: Record<string, string> = {
  draft: 'bg-[var(--c-panel-2)] text-[var(--c-ink-2)]',
  sent: 'bg-[var(--c-sky-bg)] text-[var(--c-sky)]',
  accepted: 'bg-[var(--c-good-bg)] text-[var(--c-good)]',
  lost: 'bg-[var(--c-bad-bg)] text-[var(--c-bad)]',
};

export function QuotesList() {
  const quotes = useQuotes();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const filtered = useMemo(() => {
    const list = quotes.data ?? [];
    const q = query.trim().toLowerCase();
    return list.filter(item => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      return `${item.ref} ${item.customer} ${item.contact} ${item.region} ${item.zipCode}`.toLowerCase().includes(q);
    });
  }, [quotes.data, query, statusFilter]);

  const stats = useMemo(() => {
    const list = quotes.data ?? [];
    return {
      pipelineUsd: list.filter(q => q.status !== 'lost').reduce((s, q) => s + q.total, 0),
      totalKwp: list.reduce((s, q) => s + q.dcKwp, 0),
      totalKwh: list.reduce((s, q) => s + q.storageKwh, 0),
      pendingApproval: list.filter(q => q.needsApproval).length,
    };
  }, [quotes.data]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="eyebrow">Commercial Solar &amp; BESS Pipeline</span>
          <h1 className="text-[28px] font-bold tracking-tight">Quotes</h1>
        </div>
        <Link to="/quotes/new" className="btn btn-accent">
          <Plus className="size-4" />
          Build New Quote
        </Link>
      </div>

      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card p-4">
          <div className="flex items-center justify-between text-[var(--c-ink-3)]">
            <span className="eyebrow">Active Pipeline</span>
            <Zap className="size-4 text-[var(--c-accent)]" />
          </div>
          <div className="mt-2 font-mono-num text-[24px] font-bold">{usdWhole(stats.pipelineUsd)}</div>
          <div className="text-[12px] text-[var(--c-ink-3)]">{(quotes.data ?? []).length} commercial quotes</div>
        </div>
        <div className="card p-4">
          <div className="flex items-center justify-between text-[var(--c-ink-3)]">
            <span className="eyebrow">Quoted Solar PV</span>
            <Sun className="size-4 text-[var(--c-accent)]" />
          </div>
          <div className="mt-2 font-mono-num text-[24px] font-bold">{stats.totalKwp.toFixed(1)} kWp</div>
          <div className="text-[12px] text-[var(--c-ink-3)]">Deterministic engine output</div>
        </div>
        <div className="card p-4">
          <div className="flex items-center justify-between text-[var(--c-ink-3)]">
            <span className="eyebrow">Quoted Storage (BESS)</span>
            <BatteryCharging className="size-4 text-[var(--c-sky)]" />
          </div>
          <div className="mt-2 font-mono-num text-[24px] font-bold">{stats.totalKwh.toLocaleString()} kWh</div>
          <div className="text-[12px] text-[var(--c-ink-3)]">Peak-shaving LFP cabinets</div>
        </div>
        <div className="card p-4">
          <div className="flex items-center justify-between text-[var(--c-ink-3)]">
            <span className="eyebrow">Margin Approvals</span>
            <AlertTriangle className={clsx('size-4', stats.pendingApproval > 0 ? 'text-[var(--c-warn)]' : 'text-[var(--c-good)]')} />
          </div>
          <div className="mt-2 font-mono-num text-[24px] font-bold">{stats.pendingApproval}</div>
          <div className="text-[12px] text-[var(--c-ink-3)]">Below 18% net margin floor</div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--c-ink-3)]" />
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Filter by ref, company, region, or ZIP…"
            className="field w-full pl-9 text-[13.5px]"
          />
        </div>
        <div className="flex gap-1 rounded-xl border border-[var(--c-line)] bg-[var(--c-panel)] p-1">
          {['all', 'draft', 'sent', 'accepted', 'lost'].map(st => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={clsx(
                'rounded-lg px-3 py-1 text-[12.5px] font-medium capitalize transition cursor-pointer',
                statusFilter === st ? 'bg-[var(--c-ink)] text-[var(--c-bg)]' : 'text-[var(--c-ink-3)] hover:text-[var(--c-ink)]',
              )}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13.5px]">
            <thead className="border-b border-[var(--c-line)] bg-[var(--c-panel-2)] text-[11.5px] uppercase tracking-wider text-[var(--c-ink-3)]">
              <tr>
                <th className="px-4 py-3">Ref</th>
                <th className="px-4 py-3">Customer &amp; Site</th>
                <th className="px-4 py-3">System Size</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Turnkey Total</th>
                <th className="px-4 py-3 text-right">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--c-line)]">
              {filtered.map(q => (
                <tr key={q.id} className="hover:bg-[var(--c-panel-2)]/60 transition">
                  <td className="px-4 py-3.5 font-mono-num font-semibold">
                    <Link to={`/quotes/${q.id}`} className="text-[var(--c-accent)] hover:underline">
                      {q.ref}
                    </Link>
                  </td>
                  <td className="px-4 py-3.5">
                    <Link to={`/quotes/${q.id}`} className="block font-semibold hover:underline">
                      {q.customer}
                    </Link>
                    <span className="text-[12px] text-[var(--c-ink-3)]">
                      {q.region} {q.zipCode ? `· ${q.zipCode}` : ''} · {q.tier}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 font-mono-num">
                    <div className="font-semibold">{q.dcKwp.toFixed(1)} kWp</div>
                    {q.storageKwh > 0 && <div className="text-[11.5px] text-[var(--c-sky)]">+{q.storageKwh} kWh BESS</div>}
                  </td>
                  <td className="px-4 py-3.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--c-panel-2)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--c-ink-2)]">
                      {q.source === 'mcp-agent' && <Bot className="size-3 text-[var(--c-accent)]" />}
                      {q.source === 'site-plan' && <Ruler className="size-3 text-[var(--c-sky)]" />}
                      {q.source}
                    </span>
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={clsx('rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold capitalize', STATUS_STYLE[q.status])}>
                        {q.status}
                      </span>
                      {q.needsApproval && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--c-warn-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--c-warn)]">
                          <AlertTriangle className="size-3" />
                          Needs approval
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono-num font-bold">{usdWhole(q.total)}</td>
                  <td className="px-4 py-3.5 text-right text-[12px] text-[var(--c-ink-3)]">{shortDate(q.updatedAt)}</td>
                </tr>
              ))}
              {!quotes.isLoading && filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-[var(--c-ink-3)]">
                    No quotes match your filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
