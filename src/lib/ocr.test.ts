import { describe, it, expect } from 'vitest';
import { stitchPages } from './ocr';
import { groupLines, layoutText } from './layout';

describe('stitch', () => {
  it('drops overlapping lines', () => {
    expect(stitchPages(['a\nline two here\nline three here', 'line two here\nline three here\nfour'])).toBe('a\nline two here\nline three here\nfour');
    expect(stitchPages(['a', 'b'])).toBe('a\n\nb');
  });
});
describe('layout', () => {
  it('keeps chord columns', () => {
    const cw = 10;
    const w = (t: string, col: number, row: number) => ({ text: t, x0: 20 + col * cw, x1: 20 + (col + t.length) * cw, y0: row * 30, y1: row * 30 + 20 });
    const lines = groupLines([w('G', 0, 0), w('C', 9, 0), w('Hello', 0, 1), w('my', 6, 1), w('friend', 9, 1)]);
    expect(layoutText(lines)).toBe('G        C\nHello my friend');
  });
});
describe('stitch with phone chrome', () => {
  it('skips status bar and finds overlap', () => {
    const a = '9:41\nTitle here\nG    C\nline one words\nAm   D';
    const b = '9:42 ●●● 100%\n\nG    C\nline one words\nAm   D\nline two words';
    expect(stitchPages([a, b])).toBe('Title here\nG    C\nline one words\nAm   D\nline two words');
  });
});
