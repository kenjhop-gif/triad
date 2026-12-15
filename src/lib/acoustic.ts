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

// ---- Strumming and picking ----

export type PatternGroup = 'strum44' | 'strum3' | 'pick44' | 'pick3';

export const PATTERN_GROUPS: { id: PatternGroup; label: string }[] = [
  { id: 'strum44', label: 'Strum · 4/4' },
  { id: 'strum3', label: 'Strum · 3/4 and 6/8' },
  { id: 'pick44', label: 'Fingerpick · 4/4' },
  { id: 'pick3', label: 'Fingerpick · 3/4 and 6/8' },
];

export interface StrumPattern {
  id: string;
  name: string;
  group: PatternGroup;
  /** Beats per bar. */
  beats: number;
  /** Slots per beat (2 = eighths, 3 = triplets/compound or shuffle, 4 = sixteenths). */
  sub: number;
  /**
   * One token per slot. Strums: D down, U up, x muted chop, - rest.
   * Picking: B bass (lowest string of the chord), A alternate bass (next string up),
   * 1–4 treble strings counted from the highest; tokens combine into pinches, e.g. "B1".
   */
  slots: string[];
  feel: string;
}

const P = (id: string, name: string, group: PatternGroup, beats: number, sub: number, slots: string, feel: string): StrumPattern => ({
  id,
  name,
  group,
  beats,
  sub,
  slots: slots.includes(' ') ? slots.trim().split(/\s+/) : [...slots],
  feel,
});

export const PATTERNS: StrumPattern[] = [
  // Strum, 4/4
  P('quarters', 'Down on every beat', 'strum44', 4, 2, 'D-D-D-D-', 'The simplest strum; good for learning a new song'),
  P('folk', 'Folk / pop', 'strum44', 4, 2, 'D-DU-UDU', 'The all-purpose pattern for mid-tempo songs'),
  P('ballad', 'Slow ballad', 'strum44', 4, 2, 'D-D-DUDU', 'Gentle, lets the chords ring'),
  P('halftime', 'Half-time ballad', 'strum44', 4, 2, 'D---D-U-', 'Very open and slow; big, ringing chords'),
  P('syncopated', 'Syncopated pop', 'strum44', 4, 2, 'D-DU-U-U', 'Skips beat 3 for a pushing, modern pop feel'),
  P('island', 'Island strum', 'strum44', 4, 2, 'D-DUxUDU', 'Bouncy calypso feel with a chop on beat 3'),
  P('chuck', 'Pop with chuck', 'strum44', 4, 2, 'D-xUD-xU', 'Muted chop on 2 and 4 works like a snare drum'),
  P('driving', 'Driving eighths', 'strum44', 4, 2, 'DUDUDUDU', 'Steady eighths for fast, energetic songs'),
  P('rock', 'Rock / country (bass-strum)', 'strum44', 4, 2, 'B-DUA-DU', 'Bass note on 1 and 3, alternating, with strums between'),
  P('boomchicka', 'Boom-chicka', 'strum44', 4, 2, 'B-D-A-D-', 'Classic country/folk: bass, strum, other bass, strum'),
  P('reggae', 'Off-beat skank', 'strum44', 4, 2, '-x-x-x-x', 'Short chops on the off-beats'),
  P('shuffle', 'Shuffle / swing', 'strum44', 4, 3, 'D-UD-UD-UD-U', 'Swung eighths for blues, swing and shuffles'),
  P('gallop', 'Gallop', 'strum44', 4, 4, 'D-DUD-DUD-DUD-DU', 'Galloping sixteenths for driving folk-rock'),
  P('funk', 'Funk sixteenths', 'strum44', 4, 4, 'D-xUD-DU-UxUD-DU', 'Busy, choppy sixteenths with muted hits'),
  P('sixteenths', 'Folk sixteenths', 'strum44', 4, 4, 'D-D-D-DUD-DUD-DU', 'Builds energy through the bar; good for choruses'),
  // Strum, 3/4 and 6/8
  P('waltz', 'Waltz', 'strum3', 3, 2, 'D-DUDU', 'For songs in three'),
  P('waltzbass', 'Waltz bass-strum', 'strum3', 3, 2, 'B-D-D-', 'Oom-pah-pah: bass then two strums'),
  P('waltzalt', 'Waltz alternating bass', 'strum3', 3, 2, 'B-DUDUA-DUDU', 'Two-bar waltz with the bass alternating'),
  P('six8', '6/8 ballad', 'strum3', 2, 3, 'D-UD-U', 'Rolling compound feel'),
  P('six8full', '6/8 full', 'strum3', 2, 3, 'DUDDUD', 'Strums every eighth in 6/8; fuller and stronger'),
  P('six8bass', '6/8 bass-strum', 'strum3', 2, 3, 'B-UA-U', 'Bass on each big beat, light up-strums between'),
  // Fingerpick, 4/4
  P('arpeggio', 'Simple arpeggio', 'pick44', 4, 2, 'B 3 2 1 2 3 2 3', 'Bass then up and down the treble strings; for slow songs'),
  P('rolling', 'Rolling up', 'pick44', 4, 2, 'B 3 2 1 B 3 2 1', 'Bass then the top three strings, twice per bar'),
  P('updown', 'Up and down', 'pick44', 4, 2, 'B 4 3 2 1 2 3 4', 'Climbs and falls across all the strings'),
  P('broken', 'Broken chord', 'pick44', 4, 2, 'B 3 2 3 A 3 2 3', 'Alternating bass with a steady inner pattern'),
  P('pinch', 'Pinch pattern', 'pick44', 4, 2, 'B1 3 2 3 B1 3 2 3', 'Bass and top string together, then fill'),
  P('travis', 'Travis picking', 'pick44', 4, 2, 'B1 - A 2 B 1 A 2', 'Thumb alternates bass on every beat, fingers on the off-beats'),
  P('travis2', 'Travis with melody', 'pick44', 4, 2, 'B1 2 A 1 B 2 A 3', 'Travis picking with a moving top line'),
  P('descending', 'Descending', 'pick44', 4, 2, 'B 1 2 3 A 1 2 3', 'Treble strings fall from the top each half bar'),
  P('ballad16', 'Ballad sixteenths', 'pick44', 4, 4, 'B 3 2 3 1 3 2 3 A 3 2 3 1 3 2 3', 'Flowing sixteenths for slow, tender songs'),
  P('bossa', 'Bossa-style', 'pick44', 4, 2, 'B 21 - 21 A - 21 -', 'Bass on the beat with syncopated chord pinches'),
  // Fingerpick, 3/4 and 6/8
  P('waltzpick', 'Waltz arpeggio', 'pick3', 3, 2, 'B 3 2 1 2 3', 'Picked waltz: bass then up and back'),
  P('waltzpinch', 'Waltz pinch', 'pick3', 3, 2, 'B1 - 32 - 32 -', 'Bass and melody, then two soft chord plucks'),
  P('six8pick', '6/8 arpeggio', 'pick3', 2, 3, 'B 3 2 1 2 3', 'Gently rolling 6/8'),
  P('six8roll', '6/8 rolling bass', 'pick3', 2, 3, 'B 2 1 A 2 1', 'Bass on both big beats, treble rolls between'),
  P('six8wide', '6/8 wide arpeggio', 'pick3', 2, 3, 'B 4 3 1 3 4', 'Spreads across all the strings; very open sound'),
];

export function isPicking(p: StrumPattern) {
  return p.group === 'pick44' || p.group === 'pick3';
}

/** A fingerpicking pattern to match the song (used when switching to picking). */
export function suggestPick(tempo: number | null, timeSignature = ''): StrumPattern {
  const by = (id: string) => PATTERNS.find((p) => p.id === id)!;
  if (/^3\/4/.test(timeSignature)) return by('waltzpick');
  if (/^(6|12)\/8/.test(timeSignature)) return by('six8pick');
  const bpm = tempo ?? 100;
  if (bpm < 70) return by('arpeggio');
  if (bpm < 100) return by('pinch');
  return by('travis');
}

/** A strumming pattern to match the song (used when switching to strumming). */
export function suggestStrum(tempo: number | null, timeSignature = ''): StrumPattern {
  const p = suggestPattern(tempo, timeSignature);
  if (!isPicking(p)) return p;
  return PATTERNS.find((x) => x.id === (/^3\/4/.test(timeSignature) ? 'waltz' : 'ballad'))!;
}

/** Pick a strumming pattern from tempo and time signature. */
export function suggestPattern(tempo: number | null, timeSignature = ''): StrumPattern {
  const by = (id: string) => PATTERNS.find((p) => p.id === id)!;
  if (/^3\/4/.test(timeSignature)) return by((tempo ?? 100) < 80 ? 'waltzpick' : 'waltz');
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

