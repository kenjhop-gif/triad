// Chord templates, frame scoring, smoothing (Viterbi) and key estimation.
import { keyPrefersFlats, pcToName } from '../music';

export interface ChordType {
  suffix: string;
  intervals: number[];
  /** Prior weight: plain triads are favoured over colour chords. */
  prior: number;
}

export const CHORD_TYPES: ChordType[] = [
  { suffix: '', intervals: [0, 4, 7], prior: 1 },
  { suffix: 'm', intervals: [0, 3, 7], prior: 1 },
  { suffix: '7', intervals: [0, 4, 7, 10], prior: 0.955 },
  { suffix: 'm7', intervals: [0, 3, 7, 10], prior: 0.955 },
  { suffix: 'maj7', intervals: [0, 4, 7, 11], prior: 0.945 },
  { suffix: 'sus4', intervals: [0, 5, 7], prior: 0.94 },
  { suffix: 'sus2', intervals: [0, 2, 7], prior: 0.935 },
  { suffix: 'dim', intervals: [0, 3, 6], prior: 0.93 },
];

export interface ChordLabel {
  rootPc: number;
  type: number; // index into CHORD_TYPES
}

/** State index → label. Index STATES.length is "no chord". */
export const STATES: ChordLabel[] = [];
for (let t = 0; t < CHORD_TYPES.length; t++) for (let r = 0; r < 12; r++) STATES.push({ rootPc: r, type: t });
export const NO_CHORD = STATES.length;

/** Template with a few harmonics per note, so overtones (octave, 5th) don't fool the match. */
function template(rootPc: number, intervals: number[]): Float32Array {
  const t = new Float32Array(12);
  const harmonics = [0, 12, 19, 24]; // h1..h4 in semitones
  intervals.forEach((iv, idx) => {
    const w = idx === 0 ? 1.15 : 1; // root is usually the strongest
    harmonics.forEach((h, hi) => (t[(rootPc + iv + h) % 12] += w * Math.pow(0.55, hi)));
  });
  return normalize(t);
}

function normalize(v: Float32Array): Float32Array {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  const n = Math.sqrt(s) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

const TEMPLATES = STATES.map((s) => template(s.rootPc, CHORD_TYPES[s.type].intervals));

export function labelName(state: number, flats = false, bassPc: number | null = null): string {
  if (state === NO_CHORD || state < 0) return 'N.C.';
  const s = STATES[state];
  const name = pcToName(s.rootPc, flats) + CHORD_TYPES[s.type].suffix;
  return bassPc !== null && bassPc !== s.rootPc ? `${name}/${pcToName(bassPc, flats)}` : name;
}

/**
 * Score every chord state for one frame. `chroma` and `bass` are 12-bin pitch-class energies (any scale).
 * Returns scores in roughly 0..1 (cosine similarity × prior, plus a bass bonus). No-chord gets `silence`.
 */
export function scoreFrame(chroma: ArrayLike<number>, bass: ArrayLike<number>, out: Float32Array, silent: boolean) {
  const c = normalize(Float32Array.from(chroma));
  let bmax = 0;
  for (let i = 0; i < 12; i++) bmax = Math.max(bmax, bass[i]);
  for (let s = 0; s < STATES.length; s++) {
    const t = TEMPLATES[s];
    let dot = 0;
    for (let i = 0; i < 12; i++) dot += c[i] * t[i];
    const st = STATES[s];
    const bassBonus = bmax > 0 ? 0.08 * (bass[st.rootPc] / bmax) : 0;
    out[s] = dot * CHORD_TYPES[st.type].prior + bassBonus;
  }
  out[NO_CHORD] = silent ? 2 : 0.35;
}

/**
 * Most likely chord sequence given per-frame scores (frames × states), with a penalty for changing chord.
 * Equal switching costs make this O(frames × states).
 */
export function viterbi(scores: Float32Array[], switchPenalty: number, sharpness = 30): number[] {
  const T = scores.length;
  if (!T) return [];
  const K = scores[0].length;
  const back = new Int16Array(T * K);
  let prev = new Float64Array(K);
  let cur = new Float64Array(K);
  for (let k = 0; k < K; k++) prev[k] = sharpness * scores[0][k];
  for (let t = 1; t < T; t++) {
    let best = 0;
    for (let k = 1; k < K; k++) if (prev[k] > prev[best]) best = k;
    const sw = prev[best] - switchPenalty;
    for (let k = 0; k < K; k++) {
      let v = prev[k];
      let from = k;
      if (sw > v) {
        v = sw;
        from = best;
      }
      cur[k] = v + sharpness * scores[t][k];
      back[t * K + k] = from;
    }
    [prev, cur] = [cur, prev];
  }
  let k = 0;
  for (let i = 1; i < K; i++) if (prev[i] > prev[k]) k = i;
  const path = new Array<number>(T);
  for (let t = T - 1; t >= 0; t--) {
    path[t] = k;
    k = back[t * K + k];
  }
  return path;
}

// Krumhansl–Kessler key profiles
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function corr(a: number[], b: number[]) {
  const ma = a.reduce((x, y) => x + y, 0) / a.length;
  const mb = b.reduce((x, y) => x + y, 0) / b.length;
  let n = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    n += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return n / Math.sqrt(da * db || 1);
}

/** Estimate the key from the chords used (weighted by how long each lasts). */
export function estimateKey(segments: { state: number; dur: number }[]): { tonic: number; minor: boolean } | null {
  const prof = new Array(12).fill(0);
  let total = 0;
  for (const s of segments) {
    if (s.state === NO_CHORD) continue;
    const st = STATES[s.state];
    CHORD_TYPES[st.type].intervals.forEach((iv, i) => (prof[(st.rootPc + iv) % 12] += s.dur * (i === 0 ? 1.5 : 1)));
    total += s.dur;
  }
  if (!total) return null;
  let best = { tonic: 0, minor: false, r: -2 };
  for (let k = 0; k < 12; k++) {
    for (const minor of [false, true]) {
      const p = minor ? MINOR : MAJOR;
      const rot = prof.map((_, i) => prof[(i + k) % 12]);
      const r = corr(rot, p);
      if (r > best.r) best = { tonic: k, minor, r };
    }
  }
  return { tonic: best.tonic, minor: best.minor };
}

export function keyName(key: { tonic: number; minor: boolean }): string {
  const sharp = pcToName(key.tonic, false) + (key.minor ? 'm' : '');
  const flat = pcToName(key.tonic, true) + (key.minor ? 'm' : '');
  return keyPrefersFlats(flat) ? flat : sharp;
}
