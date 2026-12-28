import type { TakeoffFile } from './api';

/*
 * Client-side PDF rasterization and 4,000px overlapping quadrant tiling.
 *
 * 1. Image-only vision models (e.g. SpaceXSI Grok) receive crisp 2,000px page JPEGs.
 * 2. When "Fine-detail quadrant tiling" is enabled on large A3/A1 architectural
 *    sheets, each landscape sheet is rendered at 4,000px and sliced into four
 *    overlapping quarters so small dimension callouts remain readable after
 *    provider-side image downscaling.
 */

export const MAX_PAGES = 16;
export const MAX_DETAILS = 24;
const A3_LONG_PT = 1100;

async function getPdfJs() {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  return pdfjs;
}

export async function pdfToImages(file: TakeoffFile, longSide = 2000): Promise<TakeoffFile[]> {
  const pdfjs = await getPdfJs();
  const bytes = Uint8Array.from(atob(file.data), c => c.charCodeAt(0));
  const task = pdfjs.getDocument({ data: bytes });
  const doc = await task.promise;
  const out: TakeoffFile[] = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: longSide / Math.max(base.width, base.height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      out.push({
        name: `${file.name} page ${n}`,
        mediaType: 'image/jpeg',
        data: canvas.toDataURL('image/jpeg', 0.85).split(',')[1] ?? '',
      });
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return out;
}

export async function pdfDetailQuadrants(file: TakeoffFile, budget = MAX_DETAILS): Promise<TakeoffFile[]> {
  if (budget < 4) return [];
  const pdfjs = await getPdfJs();
  const bytes = Uint8Array.from(atob(file.data), c => c.charCodeAt(0));
  const task = pdfjs.getDocument({ data: bytes });
  const doc = await task.promise;
  const out: TakeoffFile[] = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES) && out.length + 4 <= budget; n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const isLargeSheet = base.width > base.height || Math.max(base.width, base.height) >= A3_LONG_PT;
      if (!isLargeSheet) {
        page.cleanup();
        continue;
      }
      const viewport = page.getViewport({ scale: 4000 / Math.max(base.width, base.height) });
      const full = document.createElement('canvas');
      full.width = Math.round(viewport.width);
      full.height = Math.round(viewport.height);
      const ctx = full.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, full.width, full.height);
      await page.render({ canvas: full, canvasContext: ctx, viewport }).promise;
      page.cleanup();

      const overlap = 0.08;
      const w = Math.round(full.width * (0.5 + overlap / 2));
      const h = Math.round(full.height * (0.5 + overlap / 2));
      const crops: [number, number, string][] = [
        [0, 0, 'top-left'],
        [full.width - w, 0, 'top-right'],
        [0, full.height - h, 'bottom-left'],
        [full.width - w, full.height - h, 'bottom-right'],
      ];
      crops.forEach(([x, y, pos], idx) => {
        const tile = document.createElement('canvas');
        tile.width = w;
        tile.height = h;
        tile.getContext('2d')!.drawImage(full, x, y, w, h, 0, 0, w, h);
        out.push({
          name: `${file.name} page ${n} detail ${idx + 1} of 4 (${pos})`,
          mediaType: 'image/jpeg',
          data: tile.toDataURL('image/jpeg', 0.82).split(',')[1] ?? '',
        });
      });
    }
  } finally {
    await task.destroy();
  }
  return out;
}
