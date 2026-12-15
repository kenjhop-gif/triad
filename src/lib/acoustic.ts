// Acoustic mode: simpler open-chord versions of a song, a capo suggestion and a strumming pattern.
import { noteToPc, parseChord, transposeChord } from './music';

export interface AcousticPrefs {
  /** Capo chosen by the user (otherwise the suggestion is used). */
  capo?: number;
  /** Strum pattern id chosen by the user (otherwise matched to tempo/feel). */
  pattern?: string;
}

/** Reduce a chord to a guitar-friendly version: triads, plain 7ths and sus chords; extensions dropped. */
export function simplifyChord(name: string): string {
  const p = parseChord(name);
  if (!p) return name;
  const iv = new Set(p.intervals);
  const has = (n: number) => iv.has(n);
  let suffix: string;
  if (has(3) && has(6) && !has(7)) suffix = has(10) ? 'm7b5' : 'dim';
  else if (has(4) && has(8) && !has(7)) suffix = 'aug';
  else if (has(3)) suffix = has(10) ? 'm7' : 'm';
  else if (has(4)) suffix = has(10) ? '7' : has(11) ? 'maj7' : '';
  else if (has(5)) suffix = 'sus4';
  else if (has(2)) suffix = 'sus2';
  else suffix = ''; // power chord → major
  // m7b5 and aug are hard to play; use the nearest common chord
  if (suffix === 'm7b5') suffix = 'm7';
  if (suffix === 'aug') suffix = '';
  // Keep slash chords that are easy open shapes (bass a chord tone); drop the rest
  let bass = '';
  if (p.bassPc !== null && p.bassPc !== p.rootPc) {
    const rel = (p.bassPc - p.rootPc + 12) % 12;
    if ([3, 4, 7].includes(rel) || (rel === 10 && suffix.includes('7'))) bass = '/' + p.bass;
  }
  return p.root + suffix + bass;
}

/** How easy a chord shape is on guitar in standard tuning: 0 (open, easy) .. 3 (hard barre). */
const EASY: Record<string, number> = {
  C: 0, A: 0, G: 0, E: 0, D: 0, Am: 0, Em: 0, Dm: 0,
  E7: 0, A7: 0, D7: 0, G7: 0.2, C7: 0.3, B7: 0.5, Am7: 0, Em7: 0, Dm7: 0.2, Cmaj7: 0, Fmaj7: 0.3, Amaj7: 0.3, Dmaj7: 0.4, Gmaj7: 0.4, Emaj7: 0.5,
  Asus4: 0, Dsus4: 0, Esus4: 0, Asus2: 0, Dsus2: 0, Csus2: 0.4, Gsus4: 0.4, Csus4: 0.5, Esus2: 0.6,
  'G/B': 0.2, 'C/G': 0.2, 'D/F#': 0.3, 'C/E': 0.2, 'Am/C': 0.3, 'Em/B': 0.2, 'A/C#': 0.5, 'D/A': 0.1, 'G/D': 0.2, 'E/G#': 0.6, 'C/B': 0.3, 'Am/G': 0.3, 'D/C': 0.4,
  F: 1, Bm: 1, 'F/C': 0.7, Fm: 1.5, Bb: 1.5, Bm7: 0.8, F7: 1.3, 'F#m': 1.3, Gm: 1.5, Cm: 1.5, B: 1.6, 'F#': 1.8, 'C#m': 1.5, 'G#m': 1.8, Eb: 1.8, Ab: 1.8, 'F#m7': 1.2, 'C#m7': 1.3, Bdim: 1, Edim: 1, Adim: 1, Ddim: 0.8,
};

/** Name a chord shape with the spelling a guitarist would use (e.g. D#m → Ebm only when that's the common name). */
function shapeName(name: string): string {
  if (EASY[name] !== undefined) return name;
  const p = parseChord(name);
  if (!p) return name;
  for (const flats of [false, true]) {
    const alt = transposeChord(name, 0, flats);
    if (EASY[alt] !== undefined) return alt;
  }
  return name;
}

export function chordDifficulty(shape: string): number {
  const n = shapeName(shape);
  if (EASY[n] !== undefined) return EASY[n];
  const p = parseChord(n);
  if (!p) return 3;
  // Unlisted shapes: drop the slash, try again, else a barre chord
  if (p.bass) return chordDifficulty(n.split('/')[0]) + 0.3;
  return 2.5;
}

export interface CapoOption {
  capo: number;
  /** Shapes to play, by sounding chord. */
  shapes: Record<string, string>;
  score: number;
  /** Key of the shapes (as you'd call it with the capo on). */
  shapeKey: string;
}

/** Play `sounding` with a capo on fret `capo`: which shape is it? */
export function shapeFor(sounding: string, capo: number): string {
  return shapeName(transposeChord(sounding, -capo, false));
}

/**
 * Rank capo positions 0..7 for a song, given its sounding chords with how often each is played.
 * Fewer and easier barre chords win; a small cost per fret keeps the capo low when it doesn't help.
 */
export function capoOptions(sounding: Record<string, number>, key = ''): CapoOption[] {
  const total = Object.values(sounding).reduce((a, b) => a + b, 0) || 1;
  const opts: CapoOption[] = [];
  for (let capo = 0; capo <= 7; capo++) {
    const shapes: Record<string, string> = {};
    let cost = 0;
    for (const [ch, n] of Object.entries(sounding)) {
      const s = shapeFor(ch, capo);
      shapes[ch] = s;
      const d = chordDifficulty(s);
      // Any hard chord hurts, even if rare
      cost += (d * n) / total + (d >= 1 ? 0.15 : 0);
    }
    cost += capo * 0.04;
    let shapeKey = '';
    if (key) {
      const m = /^([A-G][#b]?)(m?)/.exec(key);
      if (m && noteToPc(m[1]) !== null) shapeKey = shapeName(transposeChord(m[1] + m[2], -capo, false));
    }
    opts.push({ capo, shapes, score: cost, shapeKey });
  }
  return opts.sort((a, b) => a.score - b.score || a.capo - b.capo);
}

// ---- Strumming ----

export interface StrumPattern {
  id: string;
  name: string;
  /** Beats per bar. */
  beats: number;
  /** Subdivisions per beat (2 = eighths, 3 = triplet/compound feel). */
  sub: number;
  /** One symbol per slot: D down, U up, - miss, x muted hit, b bass note (pick the root), a arpeggio note. */
  slots: string;
  feel: string;
}

export const PATTERNS: StrumPattern[] = [
  { id: 'folk', name: 'Folk / pop', beats: 4, sub: 2, slots: 'D-DU-UDU', feel: 'The all-purpose pattern for mid-tempo songs' },
  { id: 'ballad', name: 'Slow ballad', beats: 4, sub: 2, slots: 'D-D-DUDU', feel: 'Gentle, lets the chords ring' },
  { id: 'arpeggio', name: 'Fingerpick (ballad)', beats: 4, sub: 2, slots: 'babaabab', feel: 'Bass note then the treble strings; for very slow songs' },
  { id: 'driving', name: 'Driving eighths', beats: 4, sub: 2, slots: 'DUDUDUDU', feel: 'Steady eighths for fast, energetic songs' },
  { id: 'rock', name: 'Rock / country', beats: 4, sub: 2, slots: 'b-DUb-DU', feel: 'Bass note on 1 and 3, strum on 2 and 4' },
  { id: 'reggae', name: 'Off-beat skank', beats: 4, sub: 2, slots: '-x-x-x-x', feel: 'Short chops on the off-beats' },
  { id: 'waltz', name: 'Waltz (3/4)', beats: 3, sub: 2, slots: 'D-DUDU', feel: 'For songs in three' },
  { id: 'six8', name: '6/8 ballad', beats: 2, sub: 3, slots: 'D-UD-U', feel: 'Rolling compound feel' },
];

/** Pick a strumming pattern from tempo and time signature. */
export function suggestPattern(tempo: number | null, timeSignature = ''): StrumPattern {
  const by = (id: string) => PATTERNS.find((p) => p.id === id)!;
  if (/^3\/4/.test(timeSignature)) return by('waltz');
  if (/^(6|12)\/8/.test(timeSignature)) return by('six8');
  const bpm = tempo ?? 100;
  if (bpm < 66) return by('arpeggio');
  if (bpm < 86) return by('ballad');
  if (bpm < 135) return by('folk');
  return by('driving');
}

/** Sounding chords in a ChordPro body (after the song's own capo), with how often each appears. */
export function soundingChordCounts(chords: string[], semis: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of chords) {
    if (!parseChord(c)) continue;
    const s = simplifyChord(transposeChord(c, semis, false));
    out[s] = (out[s] ?? 0) + 1;
  }
  return out;
}

