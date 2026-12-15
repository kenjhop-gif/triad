// PDF text extraction with pdf.js, falling back to OCR for scanned pages.
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { groupLines, layoutText, type PositionedWord } from './layout';
import { ocrImage, stitchPages } from './ocr';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfResult {
  text: string;
  /** Rendered page images (for the side-by-side review). */
  pageImages: Blob[];
  usedOcr: boolean;
}

export async function extractPdf(file: Blob, onStatus?: (msg: string) => void): Promise<PdfResult> {
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  const pages: string[] = [];
  const pageImages: Blob[] = [];
  let usedOcr = false;
  for (let n = 1; n <= doc.numPages; n++) {
    onStatus?.(`Reading page ${n} of ${doc.numPages}`);
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise;
    const blob = await new Promise<Blob>((res) => canvas.toBlob((b) => res(b!), 'image/png'));
    pageImages.push(blob);

    const content = await page.getTextContent();
    const words: PositionedWord[] = [];
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const [, , , , x, y] = item.transform as number[];
      const h = item.height || Math.abs((item.transform as number[])[3]) || 10;
      // pdf y grows upward; flip so larger = lower on page
      const top = viewport.height / 2 - y;
      // Trim leading spaces into x offset
      const lead = item.str.length - item.str.trimStart().length;
      const cw = item.str.length ? item.width / item.str.length : 0;
      words.push({ text: item.str.trim(), x0: x + lead * cw, x1: x + item.width, y0: top - h, y1: top });
    }
    if (words.length >= 3) {
      pages.push(layoutText(groupLines(words)));
    } else {
      usedOcr = true;
      onStatus?.(`Page ${n} is a scan, running OCR…`);
      pages.push(await ocrImage(canvas, (p) => onStatus?.(`OCR page ${n}: ${Math.round(p * 100)}%`)));
    }
  }
  return { text: stitchPages(pages), pageImages, usedOcr };
}

/** Render each page of a PDF to a PNG blob (for showing the original next to the parsed song). */
export async function renderPdfPages(file: Blob, scale = 1.5): Promise<Blob[]> {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const out: Blob[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise;
    out.push(await new Promise<Blob>((res) => canvas.toBlob((b) => res(b!), 'image/png')));
  }
  return out;
}
