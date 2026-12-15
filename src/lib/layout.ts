// Rebuild monospace-style text from positioned words (OCR boxes or PDF text items),
// so chords keep their column above the lyric they belong to.

export interface PositionedWord {
  text: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Group words into lines by vertical overlap. */
export function groupLines(words: PositionedWord[]): PositionedWord[][] {
  const sorted = [...words].filter((w) => w.text.trim()).sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
  const lines: PositionedWord[][] = [];
  for (const w of sorted) {
    const mid = (w.y0 + w.y1) / 2;
    const h = Math.max(1, w.y1 - w.y0);
    const line = lines.find((l) => {
      const lm = median(l.map((x) => (x.y0 + x.y1) / 2));
      return Math.abs(lm - mid) < h * 0.5;
    });
    if (line) line.push(w);
    else lines.push([w]);
  }
  for (const l of lines) l.sort((a, b) => a.x0 - b.x0);
  return lines.sort((a, b) => median(a.map((w) => w.y0)) - median(b.map((w) => w.y0)));
}

/** Lines of positioned words → text with columns preserved and blank lines for big gaps. */
export function layoutText(lines: PositionedWord[][], charPitch?: number): string {
  const all = lines.flat();
  if (!all.length) return '';
  const widths = all
    .filter((w) => w.text.replace(/\s/g, '').length >= 2)
    .map((w) => (w.x1 - w.x0) / w.text.length);
  const cw = charPitch || median(widths) || 8;
  const left = Math.min(...all.map((w) => w.x0));
  const heights = lines.map((l) => median(l.map((w) => w.y1 - w.y0)));
  const lh = median(heights) || 12;
  const out: string[] = [];
  let prevBottom: number | null = null;
  let prevTop: number | null = null;
  const pitches: number[] = [];
  for (let i = 1; i < lines.length; i++) pitches.push(median(lines[i].map((w) => w.y0)) - median(lines[i - 1].map((w) => w.y0)));
  const pitch = median(pitches.filter((p) => p > 0)) || lh * 1.4;
  for (const line of lines) {
    const top = median(line.map((w) => w.y0));
    if (prevTop !== null && prevBottom !== null) {
      const gap = top - prevTop;
      if (gap > pitch * 1.6) out.push('');
    }
    let s = '';
    for (const w of line) {
      const col = Math.max(0, Math.round((w.x0 - left) / cw));
      // OCR/PDF widths are approximate: a gap within one char of a single space is a single space
      if (s.length && col <= s.length + 2) s += s.endsWith(' ') ? '' : ' ';
      else if (s.length < col) s = s.padEnd(col, ' ');
      else if (s.length && !s.endsWith(' ')) s += ' ';
      s += w.text;
    }
    out.push(s.replace(/\s+$/, ''));
    prevTop = top;
    prevBottom = Math.max(...line.map((w) => w.y1));
  }
  return out.join('\n');
}
