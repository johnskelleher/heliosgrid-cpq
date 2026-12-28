import { useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { CheckCircle2, ChevronDown, ChevronRight, Database, XCircle } from 'lucide-react';
import { useCrmLogs } from '../lib/api';
import { shortDateTime } from '../lib/format';

export function CrmLog() {
  const logs = useCrmLogs();
  const [expanded, setExpanded] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <div>
        <span className="eyebrow">Pluggable Enterprise Adapter</span>
        <h1 className="text-[28px] font-bold tracking-tight">CRM Synchronization Log</h1>
        <p className="mt-1 max-w-2xl text-[14px] text-[var(--c-ink-2)]">
          Every quote save and status change upserts structured <code>Account</code>, <code>Contact</code>,{' '}
          <code>Opportunity</code>, and <code>QuoteLineItem</code> records through <code>CrmAdapter</code>. Locally backed
          by <code>MockCrmAdapter</code> (or set <code>CRM_WEBHOOK_URL</code> for HMAC-signed outbound webhooks).
        </p>
      </div>

      <div className="space-y-2.5">
        {(logs.data ?? []).map(entry => {
          const isOpen = expanded === entry.id;
          return (
            <div key={entry.id} className="card overflow-hidden">
              <button
                type="button"
                onClick={() => setExpanded(isOpen ? null : entry.id)}
                className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-[var(--c-panel-2)]/60 transition cursor-pointer"
              >
                {isOpen ? <ChevronDown className="size-4 text-[var(--c-ink-3)]" /> : <ChevronRight className="size-4 text-[var(--c-ink-3)]" />}
                {entry.status === 'synced' ? (
                  <CheckCircle2 className="size-4 text-[var(--c-good)] shrink-0" />
                ) : (
                  <XCircle className="size-4 text-[var(--c-bad)] shrink-0" />
                )}
                <Link
                  to={`/quotes/${entry.quoteId}`}
                  onClick={e => e.stopPropagation()}
                  className="font-mono-num text-[13.5px] font-bold text-[var(--c-accent)] hover:underline"
                >
                  {entry.quoteRef}
                </Link>
                <span className="rounded-full bg-[var(--c-panel-2)] px-2.5 py-0.5 font-mono-num text-[11px] text-[var(--c-ink-2)]">
                  {entry.provider}
                </span>
                {entry.externalIds && (
                  <span className="hidden sm:inline font-mono-num text-[11.5px] text-[var(--c-ink-3)]">
                    {entry.externalIds.accountId} → {entry.externalIds.opportunityId} → {entry.externalIds.quoteId}
                  </span>
                )}
                <span className="ml-auto text-[12px] text-[var(--c-ink-3)]">{shortDateTime(entry.at)}</span>
              </button>

              {isOpen && (
                <div className="border-t border-[var(--c-line)] bg-[var(--c-sunk)] p-4">
                  {entry.error && (
                    <p className="mb-3 rounded-lg bg-[var(--c-bad-bg)] px-3 py-2 text-[12.5px] text-[var(--c-bad)]">
                      {entry.error}
                    </p>
                  )}
                  <pre className="max-h-[360px] overflow-auto rounded-xl border border-[var(--c-line)] bg-[var(--c-panel)] p-3.5 font-mono-num text-[11.5px] leading-relaxed">
                    {JSON.stringify(entry.payload, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          );
        })}

        {!logs.isLoading && (logs.data ?? []).length === 0 && (
          <div className="card grid place-items-center gap-2 py-12 text-center text-[var(--c-ink-3)]">
            <Database className="size-7" />
            <p className="text-[13.5px]">No CRM sync events recorded yet. Save a quote to trigger a sync.</p>
          </div>
        )}
      </div>
    </div>
  );
}
