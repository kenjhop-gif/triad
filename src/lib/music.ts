// Note names, chord parsing and transposition.

export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function noteToPc(note: string): number | null {
  const m = /^([A-Ga-g])([#b♯♭]*)$/.exec(note.trim());
  if (!m) return null;
  let pc = LETTER_PC[m[1].toUpperCase()];
  for (const ch of m[2]) pc += ch === '#' || ch === '♯' ? 1 : -1;
  return ((pc % 12) + 12) % 12;
}

export function pcToName(pc: number, flats: boolean): string {
  const i = ((pc % 12) + 12) % 12;
  return (flats ? FLAT_NAMES : SHARP_NAMES)[i];
}

/** Parse scientific pitch like "E2", "Bb3" → MIDI number. */
export function noteToMidi(note: string): number | null {
  const m = /^([A-Ga-g][#b]?)(-?\d)$/.exec(note.trim());
  if (!m) return null;
  const pc = noteToPc(m[1]);
  if (pc === null) return null;
  // Use letter octave (so Cb4 is B3 sounding) — fine for tunings.
  return (parseInt(m[2], 10) + 1) * 12 + pc;
}

export function midiToNote(midi: number, flats = false): string {
  return pcToName(midi % 12, flats) + (Math.floor(midi / 12) - 1);
}

export function midiToFreq(midi: number, a4 = 440): number {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq: number, a4 = 440): number {
  return 69 + 12 * Math.log2(freq / a4);
}

export interface ParsedChord {
  root: string;
  rootPc: number;
  suffix: string;
  bass: string | null;
  bassPc: number | null;
  /** Pitch-class intervals above root (0..11), unique and sorted, root first. */
  intervals: number[];
  /** Intervals that may be dropped when voicing (usually the perfect 5th). */
  optional: number[];
}

interface SuffixInfo {
  intervals: number[];
  optional: number[];
}

/** Interpret a chord suffix ("m7b5", "maj9", "sus4", "add9", "6/9"...) as intervals. Returns null if unknown. */
export function parseSuffix(raw: string): SuffixInfo | null {
  let s = raw
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b')
    .replace(/[()\s,]/g, '')
    .replace(/Δ/g, 'maj')
    .replace(/^Maj/, 'maj')
    .replace(/^M(?=\d)/, 'maj')
    .replace(/^M$/, '');
  let third: number | null = 4;
  let fifth: number | null = 7;
  let seventh: number | null = null;
  const extra = new Set<number>();
  let fifthOptional = true;
  let dimSeventh = false;

  const eat = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(s);
    if (m) s = s.slice(m[0].length);
    return m;
  };

  // Triad quality
  if (eat(/^(mmaj|mMaj|minmaj|minMaj|m\+|-maj|mM)(?=\d)/)) {
    third = 3;
    seventh = 11;
    eat(/^7/);
  } else if (eat(/^(dim|°)/)) {
    third = 3;
    fifth = 6;
    fifthOptional = false;
    dimSeventh = true;
  } else if (eat(/^(ø|m7b5|min7b5|-7b5)/)) {
    third = 3;
    fifth = 6;
    seventh = 10;
    fifthOptional = false;
  } else if (eat(/^(aug|\+)/)) {
    fifth = 8;
    fifthOptional = false;
  } else if (eat(/^(min|mi|m|-)(?!aj)/)) {
    third = 3;
  }

  let guard = 0;
  while (s.length && guard++ < 20) {
    let m: RegExpExecArray | null;
    if ((m = eat(/^(maj|ma)(7|9|11|13)?/))) {
      if (!m[2] && !s.length) continue; // "Cmaj" = plain major
      seventh = 11;
      const n = m[2] ? parseInt(m[2], 10) : 7;
      if (n >= 9) extra.add(2);
      if (n >= 11) extra.add(5);
      if (n >= 13) extra.add(9);
      continue;
    }
    if ((m = eat(/^(sus)(2|4)?/))) {
      third = m[2] === '2' ? 2 : 5;
      continue;
    }
    if ((m = eat(/^(add|ad)(b|#)?(2|4|6|9|11|13)/))) {
      const base: Record<string, number> = { '2': 2, '4': 5, '6': 9, '9': 2, '11': 5, '13': 9 };
      let iv = base[m[3]];
      if (m[2] === 'b') iv -= 1;
      if (m[2] === '#') iv += 1;
      extra.add((iv + 12) % 12);
      continue;
    }
    if ((m = eat(/^(no|omit)(3|5)/))) {
      if (m[2] === '3') third = null;
      else fifth = null;
      continue;
    }
    if ((m = eat(/^(b|#|\+|-)(5|9|11|13)/))) {
      const flat = m[1] === 'b' || m[1] === '-';
      const n = m[2];
      if (n === '5') {
        fifth = flat ? 6 : 8;
        fifthOptional = false;
      } else if (n === '9') extra.add(flat ? 1 : 3);
      else if (n === '11') extra.add(flat ? 4 : 6);
      else if (n === '13') extra.add(flat ? 8 : 10);
      if (seventh === null && n !== '5') seventh = 10;
      continue;
    }
    if ((m = eat(/^6\/?9/))) {
      extra.add(9);
      extra.add(2);
      continue;
    }
    if ((m = eat(/^(13|11|9|7|6|5|4|2)/))) {
      const n = parseInt(m[1], 10);
      if (n === 5) {
        third = null;
        fifthOptional = false;
      } else if (n === 6) extra.add(9);
      else if (n === 2) extra.add(2);
      else if (n === 4) third = 5;
      else {
        if (seventh === null) seventh = dimSeventh ? 9 : 10;
        if (n >= 9) extra.add(2);
        if (n >= 11) extra.add(5);
        if (n >= 13) extra.add(9);
      }
      continue;
    }
    if ((m = eat(/^alt/))) {
      seventh = seventh ?? 10;
      extra.add(1);
      extra.add(8);
      continue;
    }
    return null;
  }
  if (s.length) return null;

  const optional: number[] = [];
  const ivs = new Set<number>([0]);
  if (third !== null) ivs.add(third);
  if (fifth !== null) {
    ivs.add(fifth);
    if (fifthOptional) optional.push(fifth);
  }
  if (seventh !== null) ivs.add(seventh);
  for (const e of extra) ivs.add(e);
  // 11th chords: 3rd clashes with 11, commonly omitted; 13ths: 11 optional
  if (extra.has(5) && seventh !== null && third === 4) optional.push(4);
  if (extra.has(9) && seventh !== null && extra.has(5)) optional.push(5);
  if (extra.has(9) && extra.has(2) && seventh !== null) optional.push(2);
  const intervals = [...ivs].sort((a, b) => a - b);
  return { intervals, optional: optional.filter((o) => ivs.has(o)) };
}

const CHORD_RE = /^([A-G])([#b♯♭]?)((?:[^/]|\/(?=\d))*)(?:\/([A-G][#b♯♭]?))?$/;

export function parseChord(name: string): ParsedChord | null {
  const t = name.trim();
  const m = CHORD_RE.exec(t);
  if (!m) return null;
  const root = m[1] + (m[2] || '').replace('♯', '#').replace('♭', 'b');
  const rootPc = noteToPc(root);
  if (rootPc === null) return null;
  const info = parseSuffix(m[3]);
  if (!info) return null;
  const bass = m[4] ? m[4].replace('♯', '#').replace('♭', 'b') : null;
  const bassPc = bass ? noteToPc(bass) : null;
  return { root, rootPc, suffix: m[3], bass, bassPc, intervals: info.intervals, optional: info.optional };
}

export function isChord(name: string): boolean {
  return parseChord(name) !== null;
}

const FLAT_KEYS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm', 'Abm']);

/** Whether a key name prefers flats. Returns null if key unknown. */
export function keyPrefersFlats(key: string): boolean | null {
  const k = key.trim();
  if (!k) return null;
  const m = /^([A-G][#b]?)(m|min|minor)?/.exec(k);
  if (!m) return null;
  const norm = m[1] + (m[2] ? 'm' : '');
  if (FLAT_KEYS.has(norm)) return true;
  return false;
}

export function transposeNote(note: string, semis: number, flats: boolean | null): string {
  const pc = noteToPc(note);
  if (pc === null) return note;
  const useFlats = flats ?? note.includes('b');
  return pcToName(pc + semis, useFlats);
}

/** Transpose a chord symbol. Unknown chords are returned unchanged. */
export function transposeChord(name: string, semis: number, flats: boolean | null = null): string {
  if (!semis && flats === null) return name;
  const m = /^([A-G][#b♯♭]?)((?:[^/]|\/(?=\d))*)(?:\/([A-G][#b♯♭]?))?$/.exec(name.trim());
  if (!m) return name;
  const root = transposeNote(m[1].replace('♯', '#').replace('♭', 'b'), semis, flats);
  const bass = m[3] ? '/' + transposeNote(m[3].replace('♯', '#').replace('♭', 'b'), semis, flats) : '';
  return root + m[2] + bass;
}

/** Transpose a key name like "Am" or "F#". */
export function transposeKey(key: string, semis: number): string {
  const m = /^([A-G][#b]?)(.*)$/.exec(key.trim());
  if (!m) return key;
  const pc = noteToPc(m[1]);
  if (pc === null) return key;
  const minor = /^m(?!aj)/.test(m[2]);
  const target = pc + semis;
  // Choose spelling by key signature
  const sharpName = pcToName(target, false) + (minor ? 'm' : '');
  const flatName = pcToName(target, true) + (minor ? 'm' : '');
  const name = keyPrefersFlats(flatName) ? flatName : sharpName;
  return name.replace(/m$/, '') + m[2];
}

/** Normalize semitone offset into -11..11 range closest to 0 (keeps sign meaningful for display). */
export function wrapSemis(n: number): number {
  let x = n % 12;
  if (x > 6) x -= 12;
  if (x < -6) x += 12;
  return x;
}

export interface Tuning {
  name: string;
  notes: string; // "E2 A2 D3 G3 B3 E4"
}

export const TUNINGS: Tuning[] = [
  { name: 'Standard', notes: 'E2 A2 D3 G3 B3 E4' },
  { name: 'Half step down', notes: 'Eb2 Ab2 Db3 Gb3 Bb3 Eb4' },
  { name: 'Full step down', notes: 'D2 G2 C3 F3 A3 D4' },
  { name: 'Drop D', notes: 'D2 A2 D3 G3 B3 E4' },
  { name: 'Drop C#', notes: 'C#2 G#2 C#3 F#3 A#3 D#4' },
  { name: 'Drop C', notes: 'C2 G2 C3 F3 A3 D4' },
  { name: 'Double drop D', notes: 'D2 A2 D3 G3 B3 D4' },
  { name: 'DADGAD', notes: 'D2 A2 D3 G3 A3 D4' },
  { name: 'Open D', notes: 'D2 A2 D3 F#3 A3 D4' },
  { name: 'Open E', notes: 'E2 B2 E3 G#3 B3 E4' },
  { name: 'Open G', notes: 'D2 G2 D3 G3 B3 D4' },
  { name: 'Open A', notes: 'E2 A2 E3 A3 C#4 E4' },
  { name: 'Open C', notes: 'C2 G2 C3 G3 C4 E4' },
  { name: 'Open Dm', notes: 'D2 A2 D3 F3 A3 D4' },
];

export const STANDARD_TUNING = TUNINGS[0].notes;

export function tuningName(notes: string): string {
  const n = normalizeTuning(notes);
  return TUNINGS.find((t) => normalizeTuning(t.notes) === n)?.name ?? notes;
}

export function normalizeTuning(notes: string): string {
  return parseTuning(notes)
    .map((m) => m.toString())
    .join(' ');
}

/** Parse tuning string to MIDI numbers (low → high). Accepts "E A D G B E" (octaves inferred) too. */
export function parseTuning(notes: string): number[] {
  const parts = notes.trim().split(/[\s,]+/).filter(Boolean);
  if (!parts.length) return parseTuning(STANDARD_TUNING);
  const out: number[] = [];
  const stdMidi = [40, 45, 50, 55, 59, 64];
  parts.forEach((p, i) => {
    const midi = noteToMidi(p);
    if (midi !== null) {
      out.push(midi);
      return;
    }
    const pc = noteToPc(p);
    if (pc === null) return;
    // Infer octave nearest to standard string pitch
    const ref = stdMidi[Math.min(i, stdMidi.length - 1)];
    let best = pc + 12;
    for (let o = 1; o < 7; o++) {
      const cand = o * 12 + pc;
      if (Math.abs(cand - ref) < Math.abs(best - ref)) best = cand;
    }
    out.push(best);
  });
  return out.length ? out : parseTuning(STANDARD_TUNING);
}

export function tuningLabel(notes: string): string {
  return parseTuning(notes)
    .map((m) => pcToName(m % 12, false))
    .join(' ');
}
