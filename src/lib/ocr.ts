// On-device OCR with Tesseract.js. Assets are served from /ocr (copied at build time) so it works offline.
import type { Worker } from 'tesseract.js';
import { groupLines, layoutText, type PositionedWord } from './layout';

let workerPromise: Promise<Worker> | null = null;

function base() {
  return new URL(import.meta.env.BASE_URL + 'ocr/', location.href).href;
}

async function getWorker(onProgress?: (p: number) => void): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      const w = await createWorker('eng', 1, {
        workerPath: base() + 'worker.min.js',
        corePath: base(),
        langPath: base(),
        gzip: true,
        logger: (m) => {
          if (m.status === 'recognizing text') progressHandler?.(m.progress);
        },
      });
      await w.setParameters({ preserve_interword_spaces: '1' });
      return w;
    })();
    workerPromise.catch(() => (workerPromise = null));
  }
  progressHandler = onProgress;
  return workerPromise;
}

let progressHandler: ((p: number) => void) | undefined;

/** Load an image, upscale small ones, convert to grayscale and invert dark-mode screenshots. */
export async function prepareImage(blob: Blob): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(blob);
  const scale = bmp.width < 1400 ? Math.min(3, 1400 / bmp.width) : 1;
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) {
    const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = d[i + 1] = d[i + 2] = g;
    sum += g;
  }
  const dark = sum / (d.length / 4) < 110;
  if (dark) for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 255 - d[i];
  ctx.putImageData(img, 0, 0);
  return c;
}

export async function ocrImage(image: Blob | HTMLCanvasElement, onProgress?: (p: number) => void): Promise<string> {
  const canvas = image instanceof Blob ? await prepareImage(image) : image;
  const worker = await getWorker(onProgress);
  const { data } = await worker.recognize(canvas, {}, { blocks: true, text: true });
  const words: PositionedWord[] = [];
  const pitches: number[] = [];
  for (const b of data.blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines)
        for (const w of l.words) {
          const sy = w.symbols ?? [];
          for (let i = 1; i < sy.length; i++) pitches.push(sy[i].bbox.x0 - sy[i - 1].bbox.x0);
          if (w.confidence < 20 && w.text.length < 2) continue;
          words.push({ text: w.text, x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1 });
        }
  if (!words.length) return data.text ?? '';
  pitches.sort((a, b) => a - b);
  const pitch = pitches.length > 10 ? pitches[Math.floor(pitches.length / 2)] : undefined;
  return layoutText(groupLines(words), pitch);
}

/** OCR several screenshots and stitch them in order, dropping lines repeated across the seam. */
export async function ocrImages(blobs: Blob[], onProgress?: (i: number, p: number) => void): Promise<string> {
  const pages: string[] = [];
  for (let i = 0; i < blobs.length; i++) {
    pages.push(await ocrImage(blobs[i], (p) => onProgress?.(i, p)));
  }
  return stitchPages(pages);
}

/** Join page texts; if a page starts with lines that ended the previous page (overlapping screenshots), drop them. */
export function stitchPages(pages: string[]): string {
  let out: string[] = [];
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  for (const page of pages) {
    const lines = stripPhoneChrome(page.split('\n'));
    while (out.length && !out[out.length - 1].trim()) out.pop();
    if (!out.length) {
      out = lines;
      continue;
    }
    // Overlapping screenshots: find the longest run at the end of what we have that reappears near the top of this page.
    const tailNE = out.map(norm).filter(Boolean);
    let cut = -1;
    for (let start = 0; start < Math.min(6, lines.length) && cut < 0; start++) {
      const headIdx: number[] = [];
      for (let i = start; i < lines.length && headIdx.length < 15; i++) if (norm(lines[i])) headIdx.push(i);
      for (let k = Math.min(15, headIdx.length, tailNE.length); k >= 2; k--) {
        const tail = tailNE.slice(-k);
        if (tail.every((t, i) => t === norm(lines[headIdx[i]])) && tail.some((t) => t.length > 3)) {
          cut = headIdx[k - 1] + 1;
          break;
        }
      }
      if (cut >= 0) break;
    }
    out = cut >= 0 ? out.concat(lines.slice(cut)) : out.concat([''], lines);
  }
  return out.join('\n');
}

/** Remove phone status-bar text (clock, battery) from the top of a screenshot's text. */
export function stripPhoneChrome(lines: string[]): string[] {
  const out = [...lines];
  for (let i = 0; i < Math.min(3, out.length); i++) {
    if (/^\s*\d{1,2}[:.]\d{2}(\s*(am|pm))?\b[\s\S]{0,25}$/i.test(out[i]) && !/[a-z]{4,}/i.test(out[i].replace(/am|pm/i, ''))) out[i] = '';
  }
  while (out.length && !out[0].trim()) out.shift();
  return out;
}

export async function terminateOcr() {
  if (workerPromise) {
    (await workerPromise).terminate();
    workerPromise = null;
  }
}
