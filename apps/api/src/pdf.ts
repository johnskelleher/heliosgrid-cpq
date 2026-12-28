import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { PricingConfig } from '@helios/engine';
import type { Quote } from './quotes';

/*
 * Server-side commercial solar proposal PDF generator (pdf-lib).
 * Built directly from the authoritative saved Quote so emailed/downloaded
 * proposals always match the server-calculated price and optionally embed
 * a live PNG snapshot of the interactive 2D/3D roof array configurator.
 */

const LETTER: [number, number] = [612, 792];
const M = 44;
const INK = rgb(0.07, 0.1, 0.16);
const MUTED = rgb(0.35, 0.42, 0.5);
const FAINT = rgb(0.55, 0.61, 0.68);
const LINE = rgb(0.86, 0.89, 0.93);
const ACCENT = rgb(0.85, 0.47, 0.02); // solar amber
const SURFACE = rgb(0.96, 0.97, 0.99);

const usd = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateStr = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));
const safe = (s: string) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/²/g, '2')
    .replace(/×/g, 'x')
    .replace(/°/g, ' deg')
    .replace(/[^\x20-\x7E]/g, '');

export async function generateProposalPdf(
  q: Quote,
  config: PricingConfig,
  opts: { visualPng?: Uint8Array } = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`HeliosGrid Commercial Solar Proposal ${q.ref}`);
  doc.setAuthor('HeliosGrid Energy Systems');

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const r = q.result;
  const t = r.selected;

  let page = doc.addPage(LETTER);
  let y = LETTER[1] - M;

  const drawText = (
    s: string,
    x: number,
    at: number,
    o: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; right?: boolean; p?: PDFPage } = {},
  ) => {
    const size = o.size ?? 9.5;
    const font = o.font ?? regular;
    const clean = safe(s);
    const w = font.widthOfTextAtSize(clean, size);
    (o.p ?? page).drawText(clean, { x: o.right ? x - w : x, y: at, size, font, color: o.color ?? INK });
  };

  const fit = (s: string, font: PDFFont, size: number, maxW: number) => {
    const clean = safe(s);
    if (font.widthOfTextAtSize(clean, size) <= maxW) return clean;
    let out = clean;
    while (out.length > 2 && font.widthOfTextAtSize(`${out}...`, size) > maxW) out = out.slice(0, -1);
    return `${out.trimEnd()}...`;
  };

  const rule = (at: number, color = LINE, thickness = 0.6) =>
    page.drawLine({ start: { x: M, y: at }, end: { x: LETTER[0] - M, y: at }, thickness, color });
  const newPage = () => {
    page = doc.addPage(LETTER);
    y = LETTER[1] - M;
  };

  // Header
  page.drawRectangle({ x: M, y: y - 28, width: 28, height: 28, color: INK });
  page.drawRectangle({ x: M + 6, y: y - 22, width: 16, height: 16, color: ACCENT });
  drawText('HELIOSGRID ENERGY SYSTEMS', M + 38, y - 10, { size: 13.5, font: bold });
  drawText('Commercial Solar PV & Battery Storage Engineering · sales@heliosgrid.example', M + 38, y - 23, {
    size: 8.5,
    color: MUTED,
  });

  drawText('COMMERCIAL PROPOSAL', LETTER[0] - M, y - 6, { size: 8, font: bold, color: ACCENT, right: true });
  drawText(q.ref, LETTER[0] - M, y - 22, { size: 17, font: bold, right: true });
  drawText(`Issued ${dateStr(q.updatedAt)} · Valid 30 days`, LETTER[0] - M, y - 34, {
    size: 8.5,
    color: MUTED,
    right: true,
  });
  y -= 50;
  rule(y);
  y -= 20;

  // Customer & Site summary
  drawText('PREPARED FOR', M, y, { size: 7.5, font: bold, color: FAINT });
  drawText('PROJECT SITE & REGION', LETTER[0] / 2, y, { size: 7.5, font: bold, color: FAINT });
  y -= 14;
  const custLines = [q.customer.company || q.customer.name, q.customer.company ? q.customer.name : '', q.customer.email, q.customer.phone].filter(Boolean) as string[];
  custLines.forEach((line, i) =>
    drawText(fit(line, i ? regular : bold, i ? 9.5 : 11, 240), M, y - i * 13, {
      size: i ? 9.5 : 11,
      font: i ? regular : bold,
      color: i ? MUTED : INK,
    }),
  );

  const siteLines = [
    `${r.region.name}${r.zipCode ? ` (ZIP ${r.zipCode})` : ''}`,
    `Roof: ${r.metrics.roofType.replace('_', ' ')} · Cable run: ${q.enquiry.site.cableRunM}m`,
    [q.enquiry.site.craneAccess && 'Crane hoist included', q.enquiry.site.gridUpgrade && 'Switchgear upgrade included']
      .filter(Boolean)
      .join(' · ') || 'Standard roof access & interconnection',
  ];
  siteLines.forEach((line, i) =>
    drawText(fit(line, regular, 9.5, 250), LETTER[0] / 2, y - i * 13, { size: 9.5, color: i ? MUTED : INK }),
  );
  y -= Math.max(custLines.length, siteLines.length) * 13 + 16;

  // KPI strip
  const boxW = (LETTER[0] - 2 * M - 24) / 4;
  const kpis = [
    { label: 'PV ARRAY CAPACITY', val: `${r.metrics.dcKwp.toFixed(1)} kWp`, sub: `${r.metrics.panelCount} modules · ${r.metrics.acKw} kW AC` },
    { label: 'BATTERY STORAGE', val: r.metrics.storageKwh > 0 ? `${r.metrics.storageKwh} kWh` : 'PV Only', sub: r.metrics.storageKwh > 0 ? 'Commercial LFP BESS' : 'BESS-ready inverter' },
    { label: 'EST. ANNUAL YIELD', val: `${r.performance.annualMwh.toFixed(1)} MWh`, sub: `${r.performance.co2TonnesPerYear.toFixed(1)} t CO2/yr avoided` },
    { label: 'EST. PAYBACK', val: r.performance.simplePaybackYears ? `${r.performance.simplePaybackYears.toFixed(1)} yrs` : 'N/A', sub: `${usd(r.performance.annualSavingsUsd)}/yr yr-1 savings` },
  ];
  kpis.forEach((k, i) => {
    const x = M + i * (boxW + 8);
    page.drawRectangle({ x, y: y - 48, width: boxW, height: 48, color: SURFACE, borderColor: LINE, borderWidth: 0.7 });
    drawText(k.label, x + 8, y - 13, { size: 6.8, font: bold, color: FAINT });
    drawText(k.val, x + 8, y - 29, { size: 12.5, font: bold, color: INK });
    drawText(fit(k.sub, regular, 7.3, boxW - 14), x + 8, y - 41, { size: 7.3, color: MUTED });
  });
  y -= 66;

  // Line items table
  const cols = { qty: LETTER[0] - M - 175, unit: LETTER[0] - M - 88, amount: LETTER[0] - M };
  const drawTableHeader = () => {
    drawText('EQUIPMENT & ENGINEERING SCOPE', M, y, { size: 7.5, font: bold, color: FAINT });
    drawText('QTY', cols.qty, y, { size: 7.5, font: bold, color: FAINT, right: true });
    drawText('UNIT PRICE', cols.unit, y, { size: 7.5, font: bold, color: FAINT, right: true });
    drawText('AMOUNT', cols.amount, y, { size: 7.5, font: bold, color: FAINT, right: true });
    y -= 7;
    rule(y, rgb(0.75, 0.8, 0.86), 0.9);
    y -= 15;
  };
  drawTableHeader();

  const drawRow = (title: string, sub: string, qty: string, unit: string, amount: string) => {
    if (y < M + 100) {
      newPage();
      drawTableHeader();
    }
    drawText(fit(title, bold, 9.5, cols.qty - M - 40), M, y, { size: 9.5, font: bold });
    if (sub) drawText(fit(sub, regular, 8, cols.qty - M - 40), M, y - 11, { size: 8, color: MUTED });
    drawText(qty, cols.qty, y, { size: 9, right: true });
    drawText(unit, cols.unit, y, { size: 8.5, color: MUTED, right: true });
    drawText(amount, cols.amount, y, { size: 9.5, font: bold, right: true });
    y -= sub ? 21 : 14;
    rule(y + 4);
    y -= 11;
  };

  for (const l of r.lines) {
    drawRow(
      l.name,
      `${l.sku}${l.spec ? ` · ${l.spec}` : ''}`,
      `${l.qty.toLocaleString('en-US')} ${l.unit}`,
      usd(l.unitSell[r.selectedTierId] ?? 0),
      usd(l.lineSell[r.selectedTierId] ?? 0),
    );
  }
  for (const inst of r.installationItems) {
    drawRow(inst.label, inst.detail, '1', usd(inst.sell), usd(inst.sell));
  }
  if (t.warranty > 0) {
    const w = config.warranties.find(x => x.id === q.enquiry.terms.warrantyId);
    drawRow(w?.label ?? 'Extended O&M SLA', `${r.metrics.dcKwp.toFixed(1)} kWp coverage`, '1', usd(t.warranty), usd(t.warranty));
  }

  // Totals block
  if (y < M + 140) newPage();
  y -= 6;
  const tx = LETTER[0] - M - 210;
  const drawTotal = (label: string, val: string, strong = false) => {
    drawText(label, tx, y, { size: strong ? 11 : 9.5, font: strong ? bold : regular, color: strong ? INK : MUTED });
    drawText(val, LETTER[0] - M, y, { size: strong ? 14 : 9.5, font: strong ? bold : regular, right: true });
    y -= strong ? 22 : 14;
  };
  drawTotal('Equipment Subtotal', usd(t.equipmentGross));
  if (t.volumeDiscount > 0) drawTotal(`Volume Discount (${r.volumeBand.label})`, `-${usd(t.volumeDiscount)}`);
  if (t.manualDiscount > 0) drawTotal('Commercial Discount', `-${usd(t.manualDiscount)}`);
  drawTotal('Installation & Site Engineering', usd(t.installation));
  if (t.warranty > 0) drawTotal('O&M / Warranty SLA', usd(t.warranty));
  drawTotal('Subtotal (Ex. Tax)', usd(t.subtotalExTax));
  drawTotal(`Estimated Tax (${(config.taxRate * 100).toFixed(2)}%)`, usd(t.tax));
  page.drawLine({ start: { x: tx, y: y + 8 }, end: { x: LETTER[0] - M, y: y + 8 }, thickness: 1.1, color: INK });
  y -= 6;
  drawTotal('Total Turnkey Investment', usd(t.total), true);
  if (t.pricePerWattUsd) {
    drawText(`Equivalent turnkey rate: ${usd(t.pricePerWattUsd)} / Wp DC (pre-incentives)`, LETTER[0] - M, y + 4, {
      size: 8,
      color: MUTED,
      right: true,
    });
    y -= 14;
  }

  // Embedded 2D/3D Roof Array Snapshot
  if (opts.visualPng) {
    const img = await doc.embedPng(opts.visualPng);
    const maxW = LETTER[0] - 2 * M;
    const h = Math.min(250, (img.height / img.width) * maxW);
    const w = (img.width / img.height) * h;
    if (y - h - 42 < M + 40) newPage();
    y -= 12;
    drawText('PRELIMINARY ROOF ARRAY VISUALIZATION', M, y, { size: 8, font: bold, color: FAINT });
    y -= 8 + h;
    page.drawImage(img, { x: M + (maxW - w) / 2, y, width: w, height: h });
    y -= 14;
    drawText('Conceptual array layout generated from quote parameters. Final placement subject to PE structural stamp.', M, y, {
      size: 7.8,
      color: MUTED,
    });
  }

  // Footers
  const pages = doc.getPages();
  pages.forEach((p, idx) => {
    p.drawLine({ start: { x: M, y: M + 20 }, end: { x: LETTER[0] - M, y: M + 20 }, thickness: 0.6, color: LINE });
    drawText('HeliosGrid CPQ Demo Proposal · Fictional catalog & pricing rules for software engineering showcase.', M, M + 6, {
      size: 7.5,
      color: MUTED,
      p,
    });
    drawText(`${q.ref} · Page ${idx + 1} of ${pages.length}`, LETTER[0] - M, M + 6, {
      size: 7.5,
      color: FAINT,
      right: true,
      p,
    });
  });

  return doc.save();
}
