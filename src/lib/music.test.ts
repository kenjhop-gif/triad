import { describe, it, expect } from 'vitest';
import { parseChord, transposeChord, transposeKey, isChord } from './music';
import { voicingsFor } from './voicings';

describe('parseChord', () => {
  const cases: [string, number[]][] = [
    ['C', [0, 4, 7]], ['Am', [0, 3, 7]], ['G7', [0, 4, 7, 10]], ['Cmaj7', [0, 4, 7, 11]], ['CM7', [0, 4, 7, 11]],
    ['F#m7b5', [0, 3, 6, 10]], ['Bdim7', [0, 3, 6, 9]], ['Dsus4', [0, 5, 7]], ['Dsus2', [0, 2, 7]], ['Cadd9', [0, 2, 4, 7]],
    ['E5', [0, 7]], ['Caug', [0, 4, 8]], ['C6/9', [0, 2, 4, 7, 9]], ['Am(maj7)', [0, 3, 7, 11]], ['G9', [0, 2, 4, 7, 10]],
    ['C7#9', [0, 3, 4, 7, 10]], ['Bbmaj7', [0, 4, 7, 11]], ['CM', [0, 4, 7]], ['Cmaj', [0, 4, 7]], ['A7sus4', [0, 5, 7, 10]],
  ];
  for (const [n, iv] of cases) it(n, () => expect(parseChord(n)?.intervals).toEqual(iv));
  it('slash chords', () => {
    const p = parseChord('D/F#')!;
    expect(p.bass).toBe('F#');
    expect(p.bassPc).toBe(6);
  });
  it('rejects words', () => {
    for (const w of ['Hello', 'And', 'Baby', 'Go', 'Am I', 'Cat', 'Every']) expect(isChord(w)).toBe(false);
  });
});

describe('transpose', () => {
  it('moves chords', () => {
    expect(transposeChord('G', 2)).toBe('A');
    expect(transposeChord('D/F#', 2)).toBe('E/G#');
    expect(transposeChord('Bb', 2)).toBe('C');
    expect(transposeChord('Am7', -2)).toBe('Gm7');
    expect(transposeChord('C', 1, true)).toBe('Db');
    expect(transposeChord('C', 1, false)).toBe('C#');
  });
  it('keys', () => {
    expect(transposeKey('G', 3)).toBe('Bb');
    expect(transposeKey('Em', 1)).toBe('Fm');
    expect(transposeKey('A', 1)).toBe('Bb');
    expect(transposeKey('E', 2)).toBe('F#');
  });
});

describe('voicings', () => {
  it('curated open chords first', () => {
    expect(voicingsFor('C')[0].frets).toEqual([-1, 3, 2, 0, 1, 0]);
    expect(voicingsFor('D/F#')[0].frets[0]).toBe(2);
  });
  it('finds shapes for any chord', () => {
    for (const c of ['C#m7b5', 'Ebmaj9', 'G/B', 'Bb/D', 'F#7#9', 'Abdim7', 'E13', 'Dm/C', 'C6/9']) {
      const v = voicingsFor(c);
      expect(v.length, c).toBeGreaterThan(1);
    }
  });
  it('slash chord voicing has bass lowest', () => {
    const v = voicingsFor('Am/G')[1];
    const tuning = [40, 45, 50, 55, 59, 64];
    const notes = v.frets.map((f, i) => (f < 0 ? 999 : tuning[i] + f));
    expect(Math.min(...notes) % 12).toBe(7);
  });
  it('alternate tunings', () => {
    const v = voicingsFor('D', 'D2 A2 D3 F#3 A3 D4');
    expect(v[0].frets.filter((f) => f === 0).length).toBeGreaterThanOrEqual(5);
  });
});
