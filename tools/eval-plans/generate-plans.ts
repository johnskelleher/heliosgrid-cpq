import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';

/*
 * Generates deterministic synthetic commercial architectural roof plans (A3 landscape)
 * with exact mathematical ground-truth areas for benchmarking AI vision models.
 *
 * Output directory: apps/web/public/sample-plans/
 */

const OUT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../apps/web/public/sample-plans');
const A3: [number, number] = [1190.55, 841.89];

const INK = rgb(0.08, 0.12, 0.18);
const MUTED = rgb(0.35, 0.42, 0.5);
const BLUE = rgb(0.11, 0.35, 0.65);
const AMBER = rgb(0.82, 0.44, 0.05);
const RED = rgb(0.75, 0.16, 0.16);
const LIGHT = rgb(0.92, 0.94, 0.97);

function drawFrame(
  page: PDFPage,
  regular: PDFFont,
  bold: PDFFont,
  title: string,
  sheet: string,
  scaleLabel: string,
  notes: string[],
  scanMode = false,
) {
  if (scanMode) {
    // Slightly yellowed scanned paper background + subtle scan noise lines.
    page.drawRectangle({ x: 0, y: 0, width: A3[0], height: A3[1], color: rgb(0.95, 0.94, 0.91) });
    for (let i = 0; i < 65; i++) {
      const y = (i * 137) % A3[1];
      page.drawLine({
        start: { x: 0, y },
        end: { x: A3[0], y: y + 3 },
        thickness: 0.35,
        color: rgb(0.86, 0.85, 0.82),
      });
    }
  }
  // Outer border
  page.drawRectangle({ x: 28, y: 28, width: A3[0] - 56, height: A3[1] - 56, borderColor: INK, borderWidth: 1.5 });
  // Title block bottom-right
  const tbW = 360;
  const tbH = 128;
  const tbX = A3[0] - 28 - tbW;
  const tbY = 28;
  page.drawRectangle({ x: tbX, y: tbY, width: tbW, height: tbH, color: rgb(0.98, 0.98, 0.99), borderColor: INK, borderWidth: 1 });
  page.drawText('SYNTHETIC ARCHITECTURAL ROOF PLAN (EVAL FIXTURE)', { x: tbX + 12, y: tbY + tbH - 20, size: 8, font: bold, color: AMBER });
  page.drawText(title, { x: tbX + 12, y: tbY + tbH - 40, size: 13, font: bold, color: INK });
  page.drawText(`SHEET: ${sheet}   ·   SCALE: ${scaleLabel}`, { x: tbX + 12, y: tbY + tbH - 58, size: 9, font: bold, color: MUTED });
  notes.forEach((n, idx) => {
    page.drawText(n, { x: tbX + 12, y: tbY + tbH - 78 - idx * 13, size: 8, font: regular, color: MUTED });
  });

  // North arrow top-right
  const nx = A3[0] - 78;
  const ny = A3[1] - 85;
  page.drawCircle({ x: nx, y: ny, size: 22, borderColor: INK, borderWidth: 1 });
  page.drawLine({ start: { x: nx, y: ny - 14 }, end: { x: nx, y: ny + 14 }, thickness: 1.8, color: INK });
  page.drawLine({ start: { x: nx, y: ny + 14 }, end: { x: nx - 6, y: ny + 4 }, thickness: 1.8, color: INK });
  page.drawLine({ start: { x: nx, y: ny + 14 }, end: { x: nx + 6, y: ny + 4 }, thickness: 1.8, color: INK });
  page.drawText('N', { x: nx - 4, y: ny + 26, size: 10, font: bold, color: INK });
}

function drawDimLine(page: PDFPage, bold: PDFFont, x1: number, y1: number, x2: number, y2: number, label: string) {
  page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 0.9, color: BLUE });
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const w = bold.widthOfTextAtSize(label, 9);
  page.drawRectangle({ x: mx - w / 2 - 4, y: my - 6, width: w + 8, height: 13, color: rgb(1, 1, 1) });
  page.drawText(label, { x: mx - w / 2, y: my - 3, size: 9, font: bold, color: BLUE });
}

async function makeWarehouseA(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date("2026-01-01T00:00:00Z"));
  doc.setModificationDate(new Date("2026-01-01T00:00:00Z"));
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage(A3);

  drawFrame(page, regular, bold, 'LOGISTICS WAREHOUSE A — ROOF PLAN', 'R-01', '1:200 @ A3', [
    'Roof: Flat TPO membrane (ballasted PV suitable, 0 deg tilt).',
    'Fire code perimeter setback: 1.5m all edges (IFC 1205.3).',
    'Main Electrical Room: East wall (480V 3-phase 600A, 32m run).',
    'Unshaded exposure (1.00). No surrounding tall buildings.',
  ]);

  // Scale: 16 pt per metre => 42m = 672pt, 24m = 384pt
  const S = 16;
  const ox = 150;
  const oy = 250;
  const W = 42 * S;
  const L = 24 * S;
  const sb = 1.5 * S;

  page.drawRectangle({ x: ox, y: oy, width: W, height: L, color: LIGHT, borderColor: INK, borderWidth: 2 });
  // Fire setback dashed line
  page.drawRectangle({
    x: ox + sb,
    y: oy + sb,
    width: W - 2 * sb,
    height: L - 2 * sb,
    borderColor: RED,
    borderWidth: 1,
    borderDashArray: [6, 4],
  });
  page.drawText('1.5m FIRE SETBACK ENVELOPE (39.0m x 21.0m = 819.0 m2)', {
    x: ox + sb + 8,
    y: oy + L - sb - 14,
    size: 8.5,
    font: bold,
    color: RED,
  });

  // 4 HVAC RTUs (3.0m x 2.0m each)
  const rtus = [
    [6, 17],
    [15, 17],
    [24, 17],
    [33, 17],
  ];
  for (const [rx, ry] of rtus) {
    page.drawRectangle({
      x: ox + rx! * S,
      y: oy + ry! * S,
      width: 3 * S,
      height: 2 * S,
      color: rgb(0.75, 0.79, 0.84),
      borderColor: INK,
      borderWidth: 1,
    });
    page.drawText('RTU 3x2m', { x: ox + rx! * S + 4, y: oy + ry! * S + 11, size: 7.5, font: bold, color: INK });
  }

  // 6 Skylights (2.0m x 1.5m each)
  const sky = [
    [7, 6],
    [14, 6],
    [21, 6],
    [28, 6],
    [14, 11.5],
    [28, 11.5],
  ];
  for (const [sx, sy] of sky) {
    page.drawRectangle({
      x: ox + sx! * S,
      y: oy + sy! * S,
      width: 2 * S,
      height: 1.5 * S,
      color: rgb(0.84, 0.92, 0.98),
      borderColor: BLUE,
      borderWidth: 0.9,
    });
    page.drawText('SK 2x1.5', { x: ox + sx! * S + 2, y: oy + sy! * S + 8, size: 6.5, font: regular, color: BLUE });
  }

  // Main electrical room on east side
  page.drawRectangle({ x: ox + W, y: oy + 9 * S, width: 58, height: 6 * S, color: rgb(0.99, 0.95, 0.86), borderColor: AMBER, borderWidth: 1.3 });
  page.drawText('MAIN ELEC', { x: ox + W + 6, y: oy + 12.2 * S, size: 7.5, font: bold, color: AMBER });
  page.drawText('480V 600A', { x: ox + W + 6, y: oy + 11.2 * S, size: 7, font: regular, color: AMBER });
  page.drawText('Run: 32m', { x: ox + W + 6, y: oy + 10.2 * S, size: 7, font: bold, color: AMBER });

  // Dimension lines
  drawDimLine(page, bold, ox, oy - 24, ox + W, oy - 24, '42.0 m (E-W)');
  drawDimLine(page, bold, ox - 26, oy, ox - 26, oy + L, '24.0 m (N-S)');

  // Schedule box top-left
  page.drawRectangle({ x: 52, y: A3[1] - 165, width: 320, height: 112, color: rgb(0.99, 0.99, 1), borderColor: INK, borderWidth: 0.8 });
  page.drawText('ROOF OBSTRUCTION & ZONE SCHEDULE', { x: 64, y: A3[1] - 72, size: 9, font: bold, color: INK });
  const sched = [
    'Zone 1: Main Warehouse Roof — 42.0m x 24.0m (Flat TPO)',
    'Setback: 1.5m all sides -> 39.0m x 21.0m = 819.0 m2',
    'HVAC RTUs: 4 units @ 3.0m x 2.0m each (24.0 m2)',
    'Skylights: 6 units @ 2.0m x 1.5m each (18.0 m2)',
    'Net Usable PV Area: 777.0 m2 · Azimuth 180 deg (South)',
  ];
  sched.forEach((line, idx) =>
    page.drawText(line, { x: 64, y: A3[1] - 90 - idx * 14, size: 8, font: regular, color: MUTED }),
  );

  return doc.save();
}

async function makeDistributionHubB(scanMode: boolean): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date("2026-01-01T00:00:00Z"));
  doc.setModificationDate(new Date("2026-01-01T00:00:00Z"));
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage(A3);

  drawFrame(
    page,
    regular,
    bold,
    scanMode ? 'DISTRIBUTION HUB B — FIELD SCAN COPY' : 'DISTRIBUTION HUB B — MULTI-ZONE CAMPUS',
    scanMode ? 'A-101 (SCAN)' : 'A-101',
    '1:250 @ A3',
    [
      'Zone 1: Main Hall 54.0x22.0m, 15 deg South pitched metal (0.98 unshaded).',
      'Zone 2: East Wing 26.0x18.0m, flat TPO membrane (0.95 unshaded).',
      'Zone 3 (OPTIONAL): North Loading Canopy 18.0x6.0m — verify structure.',
      'Switchgear: SW Room (480V 800A MDB), est. 45m conduit run.',
    ],
    scanMode,
  );

  // Scale: 10.5 pt per metre
  const S = 10.5;
  const ox = 115;
  const oy = 255;
  const rot = scanMode ? degrees(1.6) : degrees(0);

  // Zone 1: Main Distribution Hall (54m x 22m)
  const w1 = 54 * S;
  const l1 = 22 * S;
  const sb1 = 1.5 * S;
  page.drawRectangle({ x: ox, y: oy, width: w1, height: l1, color: rgb(0.91, 0.94, 0.97), borderColor: INK, borderWidth: 1.8, rotate: rot });
  page.drawRectangle({
    x: ox + sb1,
    y: oy + sb1,
    width: w1 - 2 * sb1,
    height: l1 - 2 * sb1,
    borderColor: RED,
    borderWidth: 0.9,
    borderDashArray: [5, 4],
    rotate: rot,
  });
  page.drawText('ZONE 1: MAIN DISTRIBUTION HALL (54.0m x 22.0m · PITCHED METAL 15 deg SOUTH)', {
    x: ox + 22,
    y: oy + l1 - 26,
    size: 8.5,
    font: bold,
    color: INK,
    rotate: rot,
  });

  // 4 Ridge smoke vents (1.5m x 1.5m)
  for (let i = 0; i < 4; i++) {
    page.drawRectangle({
      x: ox + (10 + i * 11) * S,
      y: oy + 11 * S,
      width: 1.5 * S,
      height: 1.5 * S,
      color: rgb(0.75, 0.78, 0.82),
      borderColor: INK,
      borderWidth: 0.8,
      rotate: rot,
    });
  }

  // Zone 2: East Logistics Wing (26m x 18m)
  const ox2 = ox + w1 + 8;
  const oy2 = oy + 20;
  const w2 = 26 * S;
  const l2 = 18 * S;
  const sb2 = 1.5 * S;
  page.drawRectangle({ x: ox2, y: oy2, width: w2, height: l2, color: LIGHT, borderColor: INK, borderWidth: 1.8, rotate: rot });
  page.drawRectangle({
    x: ox2 + sb2,
    y: oy2 + sb2,
    width: w2 - 2 * sb2,
    height: l2 - 2 * sb2,
    borderColor: RED,
    borderWidth: 0.9,
    borderDashArray: [5, 4],
    rotate: rot,
  });
  page.drawText('ZONE 2: EAST WING (26x18m FLAT)', { x: ox2 + 18, y: oy2 + l2 - 24, size: 8, font: bold, color: INK, rotate: rot });

  // Chiller (4.5x3.0), Penthouse (4.0x3.5), Hatch (1.5x1.5)
  page.drawRectangle({ x: ox2 + 4 * S, y: oy2 + 4 * S, width: 4.5 * S, height: 3 * S, color: rgb(0.74, 0.78, 0.82), borderColor: INK, borderWidth: 0.9, rotate: rot });
  page.drawText('CHILLER 4.5x3', { x: ox2 + 4.2 * S, y: oy2 + 5 * S, size: 6.5, font: bold, color: INK, rotate: rot });

  page.drawRectangle({ x: ox2 + 14 * S, y: oy2 + 9 * S, width: 4 * S, height: 3.5 * S, color: rgb(0.74, 0.78, 0.82), borderColor: INK, borderWidth: 0.9, rotate: rot });
  page.drawText('STAIR 4x3.5', { x: ox2 + 14.2 * S, y: oy2 + 10.3 * S, size: 6.5, font: bold, color: INK, rotate: rot });

  page.drawRectangle({ x: ox2 + 19 * S, y: oy2 + 4 * S, width: 1.5 * S, height: 1.5 * S, color: rgb(0.84, 0.86, 0.88), borderColor: INK, borderWidth: 0.8, rotate: rot });

  // Zone 3 (Optional): North Loading Canopy (18m x 6m)
  const ox3 = ox + 12 * S;
  const oy3 = oy + l1 + 14;
  page.drawRectangle({
    x: ox3,
    y: oy3,
    width: 18 * S,
    height: 6 * S,
    color: rgb(0.99, 0.96, 0.88),
    borderColor: AMBER,
    borderWidth: 1.2,
    borderDashArray: [4, 3],
    rotate: rot,
  });
  page.drawText('OPTIONAL: NORTH CANOPY 18x6m (VERIFY STRUCTURE)', { x: ox3 + 8, y: oy3 + 26, size: 7, font: bold, color: AMBER, rotate: rot });

  // Dimensions
  drawDimLine(page, bold, ox, oy - 22, ox + w1, oy - 22, '54.0 m');
  drawDimLine(page, bold, ox - 24, oy, ox - 24, oy + l1, '22.0 m');
  drawDimLine(page, bold, ox2, oy2 - 22, ox2 + w2, oy2 - 22, '26.0 m');
  drawDimLine(page, bold, ox2 + w2 + 22, oy2, ox2 + w2 + 22, oy2 + l2, '18.0 m');

  if (scanMode) {
    page.drawText('FIELD COPY — SCANNED 150 DPI', {
      x: 420,
      y: A3[1] - 72,
      size: 14,
      font: bold,
      color: rgb(0.7, 0.3, 0.3),
      rotate: degrees(-6),
    });
  }

  return doc.save();
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(path.join(OUT_DIR, 'warehouse-a.pdf'), await makeWarehouseA());
  writeFileSync(path.join(OUT_DIR, 'distribution-hub-b.pdf'), await makeDistributionHubB(false));
  writeFileSync(path.join(OUT_DIR, 'distribution-hub-b-scan.pdf'), await makeDistributionHubB(true));
  console.log(`Generated 3 synthetic commercial solar plans in ${OUT_DIR}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
