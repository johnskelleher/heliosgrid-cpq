import { Command } from 'cmdk';
import { Search } from 'lucide-react';
import type { PricingConfig, ProductCategory } from '@helios/engine';
import { useDraft } from '../state/draft';
import { toast, useUi } from '../state/ui';

const CATEGORY_LABELS: Record<ProductCategory, string> = {
  panels: 'PV Modules',
  inverters: 'Commercial Inverters',
  batteries: 'Battery Storage (BESS)',
  mounting: 'Mounting & Racking',
  services: 'Engineering & Permitting',
};

const ORDER: ProductCategory[] = ['panels', 'inverters', 'batteries', 'mounting', 'services'];

export function ProductPalette({ config }: { config: PricingConfig }) {
  const open = useUi(s => s.paletteOpen);
  const setOpen = useUi(s => s.setPaletteOpen);
  const lines = useDraft(s => s.draft.enquiry.lines);
  const addLine = useDraft(s => s.addLine);

  const selectSku = (sku: string) => {
    setOpen(false);
    const p = config.products.find(x => x.sku === sku);
    if (!p) return;
    if (lines.some(l => l.sku === sku)) {
      toast(`${p.name} is already on this quote.`);
      return;
    }
    const startQty = p.category === 'panels' || p.category === 'mounting' ? 100 : p.quantityStep;
    addLine(sku, startQty);
    toast(`Added ${startQty} × ${p.name}`);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-[10vh] backdrop-blur-xs" onClick={() => setOpen(false)}>
      <div
        className="w-[min(640px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-[var(--c-line)] bg-[var(--c-panel)] shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <Command label="Search solar catalog" loop>
          <div className="flex items-center gap-3 border-b border-[var(--c-line)] px-4 py-3">
            <Search className="size-4 text-[var(--c-ink-3)]" />
            <Command.Input
              autoFocus
              placeholder="Search PV panels, 100kW inverters, 215kWh BESS, racking…"
              className="flex-1 bg-transparent text-[15px] text-[var(--c-ink)] outline-none placeholder:text-[var(--c-ink-3)]"
            />
            <span className="kbd">ESC</span>
          </div>
          <Command.List className="max-h-[60vh] overflow-y-auto p-2">
            <Command.Empty className="py-10 text-center text-[13.5px] text-[var(--c-ink-3)]">
              No equipment matches your search.
            </Command.Empty>
            {ORDER.map(cat => {
              const items = config.products.filter(p => p.active && p.category === cat);
              if (!items.length) return null;
              return (
                <Command.Group
                  key={cat}
                  heading={CATEGORY_LABELS[cat]}
                  className="[&_[cmdk-group-heading]]:eyebrow [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3"
                >
                  {items.map(p => {
                    const present = lines.some(l => l.sku === p.sku);
                    return (
                      <Command.Item
                        key={p.sku}
                        value={`${p.sku} ${p.name} ${p.manufacturer} ${p.spec} ${p.category}`}
                        onSelect={() => selectSku(p.sku)}
                        className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 transition data-[selected=true]:bg-[var(--c-panel-2)]"
                      >
                        <span
                          className="size-8 shrink-0 rounded-lg border border-black/10"
                          style={{ backgroundColor: p.swatchHex }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-medium">{p.name}</div>
                          <div className="truncate font-mono-num text-[12px] text-[var(--c-ink-3)]">
                            {p.sku} · {p.spec}
                          </div>
                        </div>
                        {present && (
                          <span className="rounded-full bg-[var(--c-good-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--c-good)]">
                            On quote
                          </span>
                        )}
                      </Command.Item>
                    );
                  })}
                </Command.Group>
              );
            })}
          </Command.List>
          <div className="flex items-center justify-between border-t border-[var(--c-line)] bg-[var(--c-panel-2)] px-4 py-2 text-[11.5px] text-[var(--c-ink-3)]">
            <span>↑ ↓ navigate · ↵ add to BOM</span>
            <span>{config.products.filter(p => p.active).length} active SKUs</span>
          </div>
        </Command>
      </div>
    </div>
  );
}
