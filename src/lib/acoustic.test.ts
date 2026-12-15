import { describe, expect, it } from 'vitest';
import { capoOptions, chordDifficulty, shapeFor, simplifyChord, soundingChordCounts, suggestPattern } from './acoustic';

describe('acoustic mode', () => {
  it('simplifies extended chords', () => {
    expect(simplifyChord('Cadd9')).toBe('C');
    expect(simplifyChord('Gmaj9')).toBe('Gmaj7');
    expect(simplifyChord('Am11')).toBe('Am7');
    expect(simplifyChord('E9')).toBe('E7');
    expect(simplifyChord('D6')).toBe('D');
    expect(simplifyChord('Bm7b5')).toBe('Bm7');
    expect(simplifyChord('A5')).toBe('A');
    expect(simplifyChord('Dsus4')).toBe('Dsus4');
    expect(simplifyChord('G/B')).toBe('G/B');
    expect(simplifyChord('C/D')).toBe('C');
  });

  it('suggests a capo that turns barre chords into open shapes', () => {
    // Song in Bb: Bb, Eb, F, Gm → capo 3 gives G, C, D, Em
    const best = capoOptions({ Bb: 4, Eb: 2, F: 3, Gm: 1 }, 'Bb')[0];
    expect(best.capo).toBe(3);
    expect(best.shapes).toEqual({ Bb: 'G', Eb: 'C', F: 'D', Gm: 'Em' });
    expect(best.shapeKey).toBe('G');
  });

  it('keeps no capo when the song is already open', () => {
    expect(capoOptions({ G: 4, C: 2, D: 3, Em: 1 })[0].capo).toBe(0);
  });

  it('names shapes the way guitarists do', () => {
    expect(shapeFor('F#m', 2)).toBe('Em');
    expect(shapeFor('Ab', 1)).toBe('G');
    expect(chordDifficulty('C')).toBeLessThan(chordDifficulty('F'));
  });

  it('counts sounding chords after capo', () => {
    expect(soundingChordCounts(['G', 'Cadd9', 'G'], 2)).toEqual({ A: 2, D: 1 });
  });

  it('matches strumming to tempo and feel', () => {
    expect(suggestPattern(60).id).toBe('arpeggio');
    expect(suggestPattern(100).id).toBe('folk');
    expect(suggestPattern(150).id).toBe('driving');
    expect(suggestPattern(90, '3/4').id).toBe('waltz');
  });
});

describe('pattern library', async () => {
  const { PATTERNS, PATTERN_GROUPS, isPicking } = await import('./acoustic');
  const { GuitarPlayer } = await import('./guitar');
  it('has well-formed patterns in every group', () => {
    const ids = new Set<string>();
    for (const p of PATTERNS) {
      expect(ids.has(p.id), p.id).toBe(false);
      ids.add(p.id);
      expect(p.slots.length % (p.beats * p.sub), p.id).toBe(0);
      for (const t of p.slots) expect(/^(-|D|U|x|[BA1-4]+)$/.test(t), `${p.id}: ${t}`).toBe(true);
      // Strums strum, picks pick
      if (isPicking(p)) expect(p.slots.some((t) => /[D U x]/.test(t)), p.id).toBe(false);
    }
    for (const g of PATTERN_GROUPS) expect(PATTERNS.filter((p) => p.group === g.id).length).toBeGreaterThanOrEqual(5);
    expect(PATTERNS.filter((p) => !isPicking(p)).length).toBeGreaterThanOrEqual(21);
    expect(PATTERNS.filter(isPicking).length).toBeGreaterThanOrEqual(13);
  });

  it('picks the right strings', () => {
    const G = [43, 47, 50, 55, 59, 67];
    expect(GuitarPlayer.pickNotes('B', G)).toEqual([43]);
    expect(GuitarPlayer.pickNotes('A', G)).toEqual([47]);
    expect(GuitarPlayer.pickNotes('1', G)).toEqual([67]);
    expect(GuitarPlayer.pickNotes('3', G)).toEqual([55]);
    expect(GuitarPlayer.pickNotes('B1', G)).toEqual([43, 67]);
    // Four-string D shape: 4 is the lowest of them
    expect(GuitarPlayer.pickNotes('4', [50, 57, 62, 66])).toEqual([50]);
  });
});
