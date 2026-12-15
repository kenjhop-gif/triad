import { describe, expect, it } from 'vitest';
import { ChordAnalyzer } from './analyzer';
import { buildSheet } from './sheet';
import { parseChordPro } from '../chordpro';

// Open-position guitar voicings (MIDI notes) for a synthetic "strummed guitar"
const SHAPES: Record<string, number[]> = {
  G: [43, 47, 50, 55, 59, 67],
  D: [50, 57, 62, 66],
  Em: [40, 47, 52, 55, 59, 64],
  C: [48, 52, 55, 60, 64],
  Am: [45, 52, 57, 60, 64],
  F: [41, 48, 53, 57, 60, 65],
  E7: [40, 47, 50, 56, 59, 64],
};

let seed = 1;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

/** Karplus–Strong plucked string. */
function pluck(out: Float32Array, start: number, freq: number, sr: number, amp: number, len: number) {
  const period = Math.max(2, Math.round(sr / freq));
  const buf = new Float32Array(period);
  for (let i = 0; i < period; i++) buf[i] = rand() * amp;
  let idx = 0;
  for (let i = 0; i < len && start + i < out.length; i++) {
    const next = (idx + 1) % period;
    const v = 0.996 * 0.5 * (buf[idx] + buf[next]);
    out[start + i] += buf[idx];
    buf[idx] = v;
    idx = next;
  }
}

function render(progression: string[], bpm: number, beatsPerChord: number, sr: number, noise = 0.01) {
  const beat = (60 / bpm) * sr;
  const total = Math.ceil(progression.length * beatsPerChord * beat + sr);
  const out = new Float32Array(total);
  progression.forEach((ch, ci) => {
    for (let b = 0; b < beatsPerChord; b++) {
      const t0 = Math.round((ci * beatsPerChord + b) * beat);
      SHAPES[ch].forEach((m, si) => pluck(out, t0 + si * 220, 440 * 2 ** ((m - 69) / 12), sr, b === 0 ? 0.25 : 0.15, Math.round(beat * 1.2)));
    }
  });
  for (let i = 0; i < total; i++) out[i] += rand() * noise;
  return out;
}

function analyze(samples: Float32Array, sr: number) {
  const a = new ChordAnalyzer(sr);
  // Feed in browser-sized blocks, like the mic does
  for (let i = 0; i < samples.length; i += 1024) a.push(samples.subarray(i, i + 1024));
  return a;
}

describe('chord listener', () => {
  it('hears a simple progression in order', () => {
    const sr = 22050;
    const prog = ['G', 'D', 'Em', 'C', 'G', 'D', 'C', 'C'];
    const a = analyze(render(prog, 96, 4, sr), sr);
    const r = a.finish();
    const heard = r.chords.map((c) => c.chord).filter((c) => c !== 'N.C.');
    expect(heard).toEqual(['G', 'D', 'Em', 'C', 'G', 'D', 'C']);
    // Changes land close to where they were played
    const beatSec = 60 / 96;
    const dIdx = r.chords.findIndex((c) => c.chord === 'D');
    expect(Math.abs(r.chords[dIdx].t - 4 * beatSec)).toBeLessThan(0.6);
    expect(r.key).toBe('G');
  });

  it('finds the tempo', () => {
    const sr = 22050;
    const r = analyze(render(['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'G'], 104, 4, sr), sr).finish();
    expect(r.bpm).not.toBeNull();
    expect(Math.abs((r.bpm ?? 0) - 104)).toBeLessThanOrEqual(4);
  });

  it('works at 48 kHz and with minor/7th chords', () => {
    const sr = 48000;
    const r = analyze(render(['Am', 'E7', 'Am', 'E7'], 90, 4, sr), sr).finish();
    expect(r.chords.map((c) => c.chord).filter((c) => c !== 'N.C.')).toEqual(['Am', 'E7', 'Am', 'E7']);
  });

  it('shows a live chord while playing', () => {
    const sr = 22050;
    const a = analyze(render(['C', 'C'], 100, 4, sr), sr);
    expect(a.live).toBe('C');
  });

  it('reports silence as no chord', () => {
    const sr = 22050;
    const r = analyze(new Float32Array(sr * 3), sr).finish();
    expect(r.chords.every((c) => c.chord === 'N.C.')).toBe(true);
  });
});

describe('chord sheet', () => {
  it('lays chords out in bars of four', () => {
    const s = buildSheet({
      chords: [
        { t: 0, chord: 'N.C.' },
        { t: 1, chord: 'G' },
        { t: 3, chord: 'D' },
        { t: 5, chord: 'Em' },
        { t: 6, chord: 'C' },
        { t: 7, chord: 'G' },
        { t: 9, chord: 'D' },
        { t: 11, chord: 'Em' },
        { t: 12, chord: 'C' },
      ],
      duration: 13,
      bpm: 120,
      beatOffset: 0,
    });
    const parsed = parseChordPro(s.chordpro);
    const lines = parsed.sections.flatMap((x) => x.lines).filter((l) => l.type === 'lyrics');
    // 4 bars of 2 s: G | D | Em C | G, then D | Em C
    const chords = (i: number) => (lines[i].type === 'lyrics' ? lines[i].chunks.map((c) => c.chord).filter(Boolean) : []);
    expect(chords(0)).toEqual(['G', 'D', 'Em', 'C', 'G']);
    expect(chords(1)).toEqual(['D', 'Em', 'C']);
    expect(s.chordpro.startsWith('{comment: 0:01}')).toBe(true);
    expect(s.text).toContain('G       D       Em  C   G');
  });

  it('collapses repeated lines', () => {
    const chords = [];
    for (let i = 0; i < 4; i++) chords.push({ t: i * 8, chord: 'G' }, { t: i * 8 + 2, chord: 'D' }, { t: i * 8 + 4, chord: 'Em' }, { t: i * 8 + 6, chord: 'C' });
    const s = buildSheet({ chords, duration: 32, bpm: 120, beatOffset: 0 });
    expect(s.chordpro).toContain('[x4]');
  });

  it('falls back to time spacing without a tempo', () => {
    const s = buildSheet({ chords: [{ t: 0, chord: 'A' }, { t: 2, chord: 'E' }], duration: 4, bpm: null, beatOffset: 0 });
    expect(s.chordpro).toContain('[A]');
    expect(s.chordpro).toContain('[E]');
  });
});

describe('lyrics alignment', () => {
  it('puts chords over the words sung when they change', async () => {
    const { alignLyrics, splitLines } = await import('./lyrics');
    const w = (word: string, start: number) => ({ word, start, end: start + 0.4 });
    const words = [w('Hello', 4), w('my', 4.5), w('old', 5), w('friend', 6.1), w('I', 10), w('came', 10.5), w('back', 11.1)];
    expect(splitLines(words).length).toBe(2);
    const chords = [
      { t: 0, chord: 'G' },
      { t: 2, chord: 'D' },
      { t: 6, chord: 'C' },
      { t: 8, chord: 'G' },
      { t: 11, chord: 'D' },
      { t: 13, chord: 'N.C.' },
    ];
    const cp = alignLyrics(words, chords, 14);
    const lines = cp.split('\n');
    expect(lines[0]).toContain('[G]');
    expect(cp).toContain('[D]Hello my old [C]friend');
    expect(cp).toContain('[G]I came [D]back');
  });
});
