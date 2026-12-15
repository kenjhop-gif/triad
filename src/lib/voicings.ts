// Guitar chord voicings: curated open shapes plus a fretboard search that works for any chord and tuning.
import { parseChord, parseTuning, STANDARD_TUNING, normalizeTuning, noteToPc } from './music';

/** Fret per string, low string first. -1 = muted, 0 = open. */
export type Frets = number[];

export interface Voicing {
  frets: Frets;
  /** Lowest fretted position shown (1 = nut). */
  baseFret: number;
  barre: { fret: number; from: number; to: number } | null;
}

// Curated shapes for standard tuning, keyed by "root+suffix" with sharps normalized.
// Strings low E → high e; 'x' muted.
const CURATED: Record<string, string[]> = {
  C: ['x32010', 'x35553', '8-10-10-9-8-8'],
  Cm: ['x35543', '8-10-10-8-8-8'],
  C7: ['x32310', 'x35353'],
  Cmaj7: ['x32000', 'x35453'],
  Cm7: ['x35343', '8-10-8-8-8-8'],
  Cadd9: ['x32030'],
  Csus2: ['x30010', 'x35533'],
  Csus4: ['x33011', 'x35563'],
  'C/G': ['332010'],
  'C/E': ['032010'],
  'C/B': ['x22010'],
  D: ['xx0232', 'x57775'],
  Dm: ['xx0231', 'x57765'],
  D7: ['xx0212', 'x57575'],
  Dmaj7: ['xx0222'],
  Dm7: ['xx0211', 'x57565'],
  Dsus2: ['xx0230'],
  Dsus4: ['xx0233'],
  'D/F#': ['2x0232', '200232'],
  'D/A': ['x00232'],
  'D/C': ['x30232'],
  E: ['022100', 'x79997'],
  Em: ['022000', 'x79987'],
  E7: ['020100', '022130'],
  Emaj7: ['021100'],
  Em7: ['022030', '020000'],
  Esus4: ['022200'],
  F: ['133211', 'xx3211'],
  Fm: ['133111'],
  F7: ['131211'],
  Fmaj7: ['xx3210', '1x2210'],
  'F/C': ['x33211'],
  'F#m': ['244222'],
  'F#': ['244322'],
  'F#7': ['242322'],
  'F#m7': ['242222'],
  G: ['320003', '320033', '355433'],
  Gm: ['355333'],
  G7: ['320001'],
  Gmaj7: ['320002'],
  'G/B': ['x20003', 'x20033'],
  'G/D': ['xx0003'],
  'G/F#': ['2x0003'],
  Gsus4: ['330013'],
  Gadd9: ['300203'],
  A: ['x02220', '577655'],
  Am: ['x02210', '577555'],
  A7: ['x02020', 'x02223'],
  Amaj7: ['x02120'],
  Am7: ['x02010', '575555'],
  Asus2: ['x02200'],
  Asus4: ['x02230'],
  'Am/G': ['3x2210'],
  'Am/E': ['002210'],
  'Am/C': ['x32210'],
  'A/C#': ['x42220'],
  'A/E': ['002220'],
  A7sus4: ['x02030'],
  'G#m': ['466444'],
  'A#': ['x13331', '688766'],
  'A#m': ['x13321'],
  B: ['x24442', '799877'],
  Bm: ['x24432', '799777'],
  B7: ['x21202'],
  Bm7: ['x20202', 'x24232'],
  'C#m': ['x46654'],
  'C#m7': ['x46454'],
  'D#': ['x68886'],
};

function parseShape(s: string): Frets {
  const parts = s.includes('-') ? s.split('-') : s.split('');
  return parts.map((p) => (p === 'x' || p === 'X' ? -1 : parseInt(p, 10)));
}

function normalizeName(name: string): string | null {
  const p = parseChord(name);
  if (!p) return null;
  const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  let suffix = p.suffix
    .replace(/^M7$/, 'maj7')
    .replace(/^min$/, 'm')
    .replace(/^-$/, 'm')
    .replace(/^min7$/, 'm7')
    .replace(/^-7$/, 'm7')
    .replace(/^sus$/, 'sus4')
    .replace(/^Maj7$/, 'maj7');
  if (suffix === 'add2') suffix = 'add9';
  const bass = p.bassPc !== null ? '/' + SHARPS[p.bassPc] : '';
  return SHARPS[p.rootPc] + suffix + bass;
}

function detectBarre(frets: Frets): Voicing['barre'] {
  const fretted = frets.filter((f) => f > 0);
  if (fretted.length < 4) return null;
  const min = Math.min(...fretted);
  const idx = frets.map((f, i) => (f === min ? i : -1)).filter((i) => i >= 0);
  if (idx.length < 2) return null;
  const from = idx[0];
  const to = frets.length - 1 - [...frets].reverse().findIndex((f) => f >= min && f > 0);
  // Barre only valid if no open strings between from..to
  for (let i = from; i <= to; i++) if (frets[i] === 0) return null;
  // Need more fretted notes than 4 fingers could cover, or the lowest fret appears on outer strings
  const others = fretted.filter((f) => f !== min).length;
  if (others + idx.length <= 4 && idx.length < 3) return null;
  return { fret: min, from, to: Math.max(to, idx[idx.length - 1]) };
}

export function makeVoicing(frets: Frets): Voicing {
  const fretted = frets.filter((f) => f > 0);
  const max = fretted.length ? Math.max(...fretted) : 0;
  const min = fretted.length ? Math.min(...fretted) : 0;
  const baseFret = max <= 4 ? 1 : min;
  return { frets, baseFret, barre: detectBarre(frets) };
}

function fingersNeeded(frets: Frets): number {
  const fretted = frets.filter((f) => f > 0);
  if (!fretted.length) return 0;
  const min = Math.min(...fretted);
  const atMin = frets.map((f, i) => (f === min ? i : -1)).filter((i) => i >= 0);
  const plain = fretted.length;
  if (atMin.length >= 2) {
    const from = atMin[0];
    const to = atMin[atMin.length - 1];
    let ok = true;
    for (let i = from; i <= to; i++) if (frets[i] >= 0 && frets[i] < min) ok = false;
    if (ok) return Math.min(plain, 1 + fretted.filter((f) => f !== min).length);
  }
  return plain;
}

interface Scored {
  frets: Frets;
  score: number;
}

function search(rootPc: number, bassPc: number, intervals: number[], optional: number[], tuning: number[]): Scored[] {
  const pcs = new Set(intervals.map((i) => (rootPc + i) % 12));
  if (bassPc !== rootPc) pcs.add(bassPc);
  const required = new Set(
    intervals.filter((i) => !optional.includes(i)).map((i) => (rootPc + i) % 12),
  );
  required.add(bassPc);
  const n = tuning.length;
  const results = new Map<string, Scored>();
  const minStrings = Math.min(n, pcs.size <= 3 ? 3 : 4);

  for (let start = 0; start <= 12; start++) {
    // Options per string: muted, open, or fret within [start, start+3]
    const opts: number[][] = tuning.map((open) => {
      const o = [-1];
      if (pcs.has(open % 12)) o.push(0);
      for (let f = Math.max(1, start); f <= start + 3; f++) if (pcs.has((open + f) % 12)) o.push(f);
      return o;
    });
    const cur: number[] = new Array(n).fill(-1);
    const rec = (s: number) => {
      if (s === n) {
        evaluate(cur.slice());
        return;
      }
      for (const f of opts[s]) {
        cur[s] = f;
        rec(s + 1);
      }
    };
    const evaluate = (frets: Frets) => {
      const sounded = frets.map((f, i) => (f >= 0 ? i : -1)).filter((i) => i >= 0);
      if (sounded.length < minStrings) return;
      const fretted = frets.filter((f) => f > 0);
      if (fretted.length && Math.max(...fretted) - Math.min(...fretted) > 3) return;
      if (fretted.length && Math.min(...fretted) !== Math.max(start, 1) && start > 0 && fretted.every((f) => f > start)) return; // dedupe windows
      const notes = sounded.map((i) => tuning[i] + frets[i]);
      // Lowest sounding note must be the bass
      const lowest = Math.min(...notes);
      if (lowest % 12 !== bassPc) return;
      const present = new Set(notes.map((x) => x % 12));
      for (const r of required) if (!present.has(r)) return;
      // Muted strings: allowed at the bass side, plus at most one inside
      const firstSounded = sounded[0];
      let interior = 0;
      for (let i = firstSounded; i < n; i++) if (frets[i] < 0) interior++;
      if (interior > 1) return;
      const fingers = fingersNeeded(frets);
      if (fingers > 4) return;
      const pos = fretted.length ? Math.min(...fretted) : 0;
      const opens = frets.filter((f) => f === 0).length;
      let score = pos * 1.2 + interior * 4 + fingers * 0.6 - sounded.length * 1.4;
      if (pos <= 3) score -= opens * 0.5;
      else score += opens * 1.5; // open strings high up are awkward
      if (fretted.length && Math.max(...fretted) - Math.min(...fretted) === 3) score += 1;
      // Prefer all chord tones (including optional fifth)
      for (const p of pcs) if (!present.has(p)) score += 1.5;
      const key = frets.join(',');
      const prev = results.get(key);
      if (!prev || prev.score > score) results.set(key, { frets, score });
    };
    rec(0);
  }
  return [...results.values()].sort((a, b) => a.score - b.score);
}

const cache = new Map<string, Voicing[]>();

/** Playable voicings for a chord, best first. Empty if the chord name is not understood. */
export function voicingsFor(name: string, tuningNotes: string = STANDARD_TUNING, max = 8): Voicing[] {
  const key = `${name}|${tuningNotes}|${max}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const chord = parseChord(name);
  if (!chord) return [];
  const tuning = parseTuning(tuningNotes);
  const out: Frets[] = [];
  const seen = new Set<string>();
  const add = (f: Frets) => {
    const k = f.join(',');
    if (!seen.has(k)) {
      seen.add(k);
      out.push(f);
    }
  };
  if (normalizeTuning(tuningNotes) === normalizeTuning(STANDARD_TUNING)) {
    const norm = normalizeName(name);
    const flatAlias = norm; // curated keys use sharps
    for (const s of (norm && CURATED[flatAlias!]) || []) add(parseShape(s));
  }
  const bassPc = chord.bassPc ?? chord.rootPc;
  const found = search(chord.rootPc, bassPc, chord.intervals, chord.optional, tuning);
  // Pick a spread: best few overall, then best per neck region
  const byRegion = new Map<number, Scored>();
  for (const r of found) {
    const fretted = r.frets.filter((f) => f > 0);
    const pos = fretted.length ? Math.min(...fretted) : 0;
    const region = pos <= 3 ? 0 : Math.floor((pos - 1) / 3);
    if (!byRegion.has(region)) byRegion.set(region, r);
  }
  for (const r of found.slice(0, 2)) add(r.frets);
  for (const r of [...byRegion.values()].sort((a, b) => a.score - b.score)) add(r.frets);
  for (const r of found) {
    if (out.length >= max) break;
    add(r.frets);
  }
  // If nothing found (very complex chord), retry without optional tones requirement handled already; fall back to dropping the bass constraint
  if (!out.length && chord.bassPc !== null) {
    for (const r of search(chord.rootPc, chord.rootPc, chord.intervals, chord.optional, tuning).slice(0, max)) add(r.frets);
  }
  const res = out.slice(0, max).map(makeVoicing);
  cache.set(key, res);
  return res;
}

/** Note names sounded by a voicing (for the diagram footer). */
export function voicingNotes(v: Voicing, tuningNotes: string, flats: boolean): string[] {
  const tuning = parseTuning(tuningNotes);
  const SH = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FL = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  return v.frets.map((f, i) => (f < 0 ? '' : (flats ? FL : SH)[(tuning[i] + f) % 12]));
}

export { noteToPc };
