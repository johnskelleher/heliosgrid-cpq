import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import { motion } from 'motion/react';
import type { RoofType } from '@helios/engine';
import type { VisualConfig } from '../lib/api';

/*
 * Dynamic 2D Architectural Roof Array Plan (SVG).
 * Deterministically packs the exact quoted PV modules into south-facing rows
 * inside the fire-code perimeter setback while routing around rooftop HVAC
 * obstructions. Exports a crisp 2x PNG snapshot for the server-side proposal PDF.
 */

export interface RoofLayout2DHandle {
  snapshot: () => Promise<string>;
}

interface Props {
  visual: VisualConfig;
  roofType: RoofType;
  panelCount: number;
  dcKwp: number;
  storageKwh: number;
}

export const RoofLayout2D = forwardRef<RoofLayout2DHandle, Props>(function RoofLayout2D(
  { visual, roofType, panelCount, dcKwp, storageKwh },
  ref,
) {
  const svgRef = useRef<SVGSVGElement>(null);

  useImperativeHandle(ref, () => ({
    snapshot: async () => {
      const svg = svgRef.current;
      if (!svg) return '';
      const xml = new XMLSerializer().serializeToString(svg);
      const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = url;
        });
        const canvas = document.createElement('canvas');
        canvas.width = 1440;
        canvas.height = 840;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/png');
      } finally {
        URL.revokeObjectURL(url);
      }
    },
  }));

  const layout = useMemo(() => {
    const W = 720;
    const H = 420;
    const padX = 76;
    const padY = 58;
    const maxW = W - padX * 2 - 70; // leave space on right for BESS/Switchgear pad
    const maxH = H - padY * 2;
    const scale = Math.min(maxW / visual.roofWidthM, maxH / visual.roofLengthM);
    const rw = visual.roofWidthM * scale;
    const rl = visual.roofLengthM * scale;
    const rx = padX + (maxW - rw) / 2;
    const ry = padY + (maxH - rl) / 2;
    const sb = visual.setbackM * scale;

    // Representative rooftop HVAC RTUs placed near north edge inside envelope
    const obsCount = visual.building === 'distribution' ? 3 : visual.building === 'campus' ? 2 : 4;
    const obstructions: { x: number; y: number; w: number; h: number; label: string }[] = [];
    for (let i = 0; i < obsCount; i++) {
      const ow = 2.8 * scale;
      const oh = 2.0 * scale;
      const ox = rx + sb + ((i + 0.5) / obsCount) * (rw - 2 * sb) - ow / 2;
      const oy = ry + sb + 1.0 * scale;
      obstructions.push({ x: ox, y: oy, w: ow, h: oh, label: `RTU-${i + 1}` });
    }

    // Module geometry (1.13m x 2.28m portrait or landscape with row gap)
    const pw = 1.15 * scale;
    const ph = 2.15 * scale;
    const gapX = 0.14 * scale;
    const gapY = (roofType === 'flat_ballast' ? 0.95 : 0.25) * scale;

    const panels: { x: number; y: number; w: number; h: number }[] = [];
    const innerLeft = rx + sb + 0.4 * scale;
    const innerRight = rx + rw - sb - 0.4 * scale;
    const innerTop = ry + sb + 0.4 * scale;
    const innerBottom = ry + rl - sb - 0.4 * scale;

    outer: for (let y = innerBottom - ph; y >= innerTop; y -= ph + gapY) {
      for (let x = innerLeft; x + pw <= innerRight; x += pw + gapX) {
        if (panels.length >= panelCount) break outer;
        const collides = obstructions.some(
          o => x < o.x + o.w + 4 && x + pw > o.x - 4 && y < o.y + o.h + 4 && y + ph > o.y - 4,
        );
        if (!collides) panels.push({ x, y, w: pw, h: ph });
      }
    }

    const bessCabinets = Math.max(0, Math.min(6, Math.ceil(storageKwh / 215)));
    return { W, H, rx, ry, rw, rl, sb, obstructions, panels, bessCabinets, overflow: Math.max(0, panelCount - panels.length) };
  }, [visual, roofType, panelCount, storageKwh]);

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${layout.W} ${layout.H}`}
      xmlns="http://www.w3.org/2000/svg"
      className="block h-auto w-full rounded-xl bg-[#f8fafc] border border-[var(--c-line)]"
      role="img"
      aria-label={`2D roof array plan showing ${layout.panels.length} solar modules (${dcKwp} kWp)`}
    >
      {/* Engineering grid */}
      <defs>
        <pattern id="hg-grid" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#e2e8f0" strokeWidth="0.7" />
        </pattern>
      </defs>
      <rect width={layout.W} height={layout.H} fill="url(#hg-grid)" />

      {/* Roof footprint */}
      <rect
        x={layout.rx}
        y={layout.ry}
        width={layout.rw}
        height={layout.rl}
        rx={4}
        fill={roofType === 'pitched_metal' ? '#e2e8f0' : roofType === 'pitched_tile' ? '#ede9e3' : '#f1f5f9'}
        stroke="#0f172a"
        strokeWidth="2"
      />

      {/* Pitched ridge line */}
      {roofType !== 'flat_ballast' && (
        <line
          x1={layout.rx}
          y1={layout.ry + layout.rl / 2}
          x2={layout.rx + layout.rw}
          y2={layout.ry + layout.rl / 2}
          stroke="#64748b"
          strokeWidth="1.2"
          strokeDasharray="8 5"
        />
      )}

      {/* Fire code perimeter setback */}
      <rect
        x={layout.rx + layout.sb}
        y={layout.ry + layout.sb}
        width={Math.max(0, layout.rw - 2 * layout.sb)}
        height={Math.max(0, layout.rl - 2 * layout.sb)}
        fill="none"
        stroke="#dc2626"
        strokeWidth="1"
        strokeDasharray="5 4"
      />

      {/* Rooftop HVAC obstructions */}
      {layout.obstructions.map(o => (
        <g key={o.label}>
          <rect x={o.x} y={o.y} width={o.w} height={o.h} rx={2} fill="#cbd5e1" stroke="#475569" strokeWidth="1" />
          <text x={o.x + o.w / 2} y={o.y + o.h / 2 + 3} textAnchor="middle" fontSize="8" fontFamily="monospace" fill="#334155">
            {o.label}
          </text>
        </g>
      ))}

      {/* Dynamically packed solar modules */}
      {layout.panels.map((p, idx) => (
        <motion.rect
          key={idx}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.18, delay: Math.min(idx * 0.002, 0.35) }}
          x={p.x}
          y={p.y}
          width={p.w}
          height={p.h}
          rx={1.2}
          fill="#172554"
          stroke="#60a5fa"
          strokeWidth="0.65"
        />
      ))}

      {/* Ground-level Electrical & BESS Equipment Pad */}
      <g transform={`translate(${layout.rx + layout.rw + 18}, ${layout.ry + 16})`}>
        <rect x={0} y={0} width={58} height={Math.max(82, 46 + layout.bessCabinets * 24)} rx={5} fill="#ffffff" stroke="#94a3b8" strokeWidth="1" strokeDasharray="3 2" />
        <text x={29} y={14} textAnchor="middle" fontSize="7.5" fontWeight="700" fill="#475569">
          ELEC PAD
        </text>
        <rect x={8} y={22} width={42} height={18} rx={2} fill="#f59e0b" />
        <text x={29} y={34} textAnchor="middle" fontSize="7" fontWeight="700" fill="#ffffff">
          INV/MDB
        </text>
        {Array.from({ length: layout.bessCabinets }, (_, i) => (
          <g key={i} transform={`translate(8, ${46 + i * 22})`}>
            <rect width={42} height={17} rx={2} fill="#0e7490" />
            <text x={21} y={11} textAnchor="middle" fontSize="7" fontWeight="600" fill="#ffffff">
              BESS {i + 1}
            </text>
          </g>
        ))}
      </g>

      {/* Dimension callouts */}
      <g fontSize="10" fontWeight="600" fontFamily="monospace" fill="#1e40af">
        <line x1={layout.rx} y1={layout.ry + layout.rl + 18} x2={layout.rx + layout.rw} y2={layout.ry + layout.rl + 18} stroke="#3b82f6" strokeWidth="1" />
        <text x={layout.rx + layout.rw / 2} y={layout.ry + layout.rl + 32} textAnchor="middle">
          {visual.roofWidthM.toFixed(1)} m (E–W)
        </text>
        <line x1={layout.rx - 18} y1={layout.ry} x2={layout.rx - 18} y2={layout.ry + layout.rl} stroke="#3b82f6" strokeWidth="1" />
        <text
          x={layout.rx - 28}
          y={layout.ry + layout.rl / 2}
          textAnchor="middle"
          transform={`rotate(-90 ${layout.rx - 28} ${layout.ry + layout.rl / 2})`}
        >
          {visual.roofLengthM.toFixed(1)} m (N–S)
        </text>
      </g>

      {/* North compass */}
      <g transform="translate(668, 42)">
        <circle r="17" fill="#ffffff" stroke="#0f172a" strokeWidth="1.1" />
        <path d="M 0 10 L 0 -10 M 0 -10 L -4 -3 M 0 -10 L 4 -3" stroke="#0f172a" strokeWidth="1.6" strokeLinecap="round" fill="none" />
        <text y="-21" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#0f172a">
          N
        </text>
      </g>

      {/* Top status bar */}
      <g transform="translate(18, 22)" fontSize="10.5" fontFamily="monospace" fill="#0f172a">
        <text fontWeight="700">
          {layout.panels.length} / {panelCount} MODULES PLACED · {dcKwp.toFixed(1)} kWp DC · {visual.setbackM}m FIRE SETBACK
        </text>
        {layout.overflow > 0 && (
          <text y="15" fontSize="9.5" fill="#b45309" fontWeight="600">
            Note: +{layout.overflow} modules exceed current roof footprint — increase roof dimensions or add a second zone.
          </text>
        )}
      </g>
    </svg>
  );
});
