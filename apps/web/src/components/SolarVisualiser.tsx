import { forwardRef, lazy, Suspense, useImperativeHandle, useRef, useState } from 'react';
import clsx from 'clsx';
import { Box, Layers, RotateCcw, Sun, ZoomIn, ZoomOut } from 'lucide-react';
import type { RoofType } from '@helios/engine';
import type { VisualConfig } from '../lib/api';
import { RoofLayout2D, type RoofLayout2DHandle } from './RoofLayout2D';
import type { SolarScene3DHandle } from './SolarScene3D';

const LazySolarScene3D = lazy(() => import('./SolarScene3D').then(m => ({ default: m.SolarScene3D })));

export interface SolarVisualiserHandle {
  capturePng: () => Promise<string | undefined>;
}

interface Props {
  visual: VisualConfig;
  onChange: (patch: Partial<VisualConfig>) => void;
  roofType: RoofType;
  panelCount: number;
  dcKwp: number;
  storageKwh: number;
}

export const SolarVisualiser = forwardRef<SolarVisualiserHandle, Props>(function SolarVisualiser(
  { visual, onChange, roofType, panelCount, dcKwp, storageKwh },
  ref,
) {
  const [mode, setMode] = useState<'2d' | '3d'>('2d');
  const ref2d = useRef<RoofLayout2DHandle>(null);
  const ref3d = useRef<SolarScene3DHandle>(null);

  useImperativeHandle(ref, () => ({
    capturePng: async () => {
      if (!visual.onProposal) return undefined;
      if (mode === '3d' && ref3d.current) {
        return ref3d.current.snapshot() || undefined;
      }
      if (ref2d.current) {
        return (await ref2d.current.snapshot()) || undefined;
      }
      return undefined;
    },
  }));

  return (
    <section className="card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="eyebrow">Interactive Array Configurator</span>
          <h2 className="text-[17px] font-semibold">Roof Layout &amp; 3D Solar Simulation</h2>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-[var(--c-line)] bg-[var(--c-panel-2)] p-1">
          <button
            type="button"
            onClick={() => setMode('2d')}
            className={clsx(
              'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition cursor-pointer',
              mode === '2d' ? 'bg-[var(--c-panel)] text-[var(--c-ink)] shadow-xs' : 'text-[var(--c-ink-3)]',
            )}
          >
            <Layers className="size-3.5" />
            2D Plan
          </button>
          <button
            type="button"
            onClick={() => setMode('3d')}
            className={clsx(
              'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition cursor-pointer',
              mode === '3d' ? 'bg-[var(--c-panel)] text-[var(--c-ink)] shadow-xs' : 'text-[var(--c-ink-3)]',
            )}
          >
            <Box className="size-3.5" />
            3D View
          </button>
        </div>
      </div>

      {/* Controls */}
      <div className="grid gap-3 sm:grid-cols-4 text-[12.5px]">
        <label className="grid gap-1">
          <span className="text-[var(--c-ink-3)] font-medium">Building Style</span>
          <select
            value={visual.building}
            onChange={e => onChange({ building: e.target.value as VisualConfig['building'] })}
            className="field py-1.5 text-[13px]"
          >
            <option value="warehouse">Logistics Warehouse</option>
            <option value="distribution">Distribution Hub</option>
            <option value="campus">Commercial Campus</option>
          </select>
        </label>
        <label className="grid gap-1">
          <span className="text-[var(--c-ink-3)] font-medium">Roof Span E–W (m)</span>
          <input
            type="number"
            min={12}
            max={120}
            value={visual.roofWidthM}
            onChange={e => onChange({ roofWidthM: Math.max(12, Math.min(120, Number(e.target.value) || 42)) })}
            className="field py-1.5 font-mono-num text-[13px]"
          />
        </label>
        <label className="grid gap-1">
          <span className="text-[var(--c-ink-3)] font-medium">Roof Depth N–S (m)</span>
          <input
            type="number"
            min={10}
            max={80}
            value={visual.roofLengthM}
            onChange={e => onChange({ roofLengthM: Math.max(10, Math.min(80, Number(e.target.value) || 24)) })}
            className="field py-1.5 font-mono-num text-[13px]"
          />
        </label>
        <label className="grid gap-1">
          <span className="text-[var(--c-ink-3)] font-medium">Fire Setback (m)</span>
          <input
            type="number"
            step={0.5}
            min={0.5}
            max={4}
            value={visual.setbackM}
            onChange={e => onChange({ setbackM: Math.max(0.5, Math.min(4, Number(e.target.value) || 1.5)) })}
            className="field py-1.5 font-mono-num text-[13px]"
          />
        </label>
      </div>

      {/* Canvas area */}
      {mode === '2d' ? (
        <RoofLayout2D
          ref={ref2d}
          visual={visual}
          roofType={roofType}
          panelCount={panelCount}
          dcKwp={dcKwp}
          storageKwh={storageKwh}
        />
      ) : (
        <div className="space-y-2.5">
          <div className="relative">
            <Suspense
              fallback={
                <div className="grid h-[390px] place-items-center rounded-xl border border-[var(--c-line)] bg-[var(--c-panel-2)] text-[13.5px] text-[var(--c-ink-3)]">
                  Loading Three.js 3D commercial solar scene…
                </div>
              }
            >
              <LazySolarScene3D
                ref={ref3d}
                visual={visual}
                roofType={roofType}
                panelCount={panelCount}
                storageKwh={storageKwh}
              />
            </Suspense>
            <div className="absolute right-3 top-3 flex gap-1.5">
              <button type="button" onClick={() => ref3d.current?.zoom(0.82)} className="btn-ghost bg-[var(--c-panel)]/90 px-2" title="Zoom in">
                <ZoomIn className="size-3.5" />
              </button>
              <button type="button" onClick={() => ref3d.current?.zoom(1.22)} className="btn-ghost bg-[var(--c-panel)]/90 px-2" title="Zoom out">
                <ZoomOut className="size-3.5" />
              </button>
              <button type="button" onClick={() => ref3d.current?.resetCamera()} className="btn-ghost bg-[var(--c-panel)]/90 px-2" title="Reset view">
                <RotateCcw className="size-3.5" />
              </button>
            </div>
          </div>

          {/* Real-time Sun Angle Slider */}
          <div className="flex items-center gap-3 rounded-xl bg-[var(--c-panel-2)] px-3.5 py-2 text-[12.5px]">
            <Sun className="size-4 text-[var(--c-accent)] shrink-0" />
            <span className="font-medium text-[var(--c-ink-2)] shrink-0">Solar Shadow Time:</span>
            <input
              type="range"
              min={7}
              max={18}
              step={0.5}
              value={visual.sunHour}
              onChange={e => onChange({ sunHour: Number(e.target.value) })}
              className="flex-1 accent-[var(--c-accent)]"
            />
            <span className="font-mono-num font-semibold w-14 text-right">
              {String(Math.floor(visual.sunHour)).padStart(2, '0')}:{visual.sunHour % 1 ? '30' : '00'}
            </span>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--c-ink-3)]">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={visual.onProposal}
            onChange={e => onChange({ onProposal: e.target.checked })}
            className="size-3.5 accent-[var(--c-accent)]"
          />
          <span>Embed live {mode.toUpperCase()} snapshot into downloaded PDF proposal</span>
        </label>
        <span>{mode === '3d' ? 'Drag to orbit · Scroll to zoom' : 'Dynamically packed from live BOM'}</span>
      </div>
    </section>
  );
});
