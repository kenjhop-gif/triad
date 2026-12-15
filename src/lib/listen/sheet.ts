// Turn a timed chord list into a readable chord sheet (ChordPro), laid out in bars when a tempo was found.
import type { ListenResult, TimedChord } from './analyzer';

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "0:00  G" lines: the plain timed list (shown as the original in review). */
export function timedListText(chords: TimedChord[]): string {
  return chords.map((c) => `${formatTime(c.t)}  ${c.chord}`).join('\n');
}

const isNC = (c: string) => c === 'N.C.';

/** Chords actually played: leading/trailing silence removed. */
function trimSilence(chords: TimedChord[], duration: number): { chords: TimedChord[]; end: number } {
  let a = 0;
  let b = chords.length;
  while (a < b && isNC(chords[a].chord)) a++;
  while (b > a && isNC(chords[b - 1].chord)) b--;
  const end = b < chords.length ? chords[b].t : duration;
  return { chords: chords.slice(a, b), end };
}

function chordAt(chords: TimedChord[], t: number): string | null {
  let cur: string | null = null;
  for (const c of chords) {
    if (c.t <= t) cur = c.chord;
    else break;
  }
  return cur;
}

interface Placed {
  col: number;
  chord: string;
}

/** One chord-only line as ChordPro ("[G]   [D]") so the sheet renderer keeps the spacing. */
function toChordProLine(items: Placed[]): string {
  let out = '';
  items.forEach((it, i) => {
    const next = items[i + 1];
    const gap = next ? Math.max(1, next.col - it.col - it.chord.length) + 1 : 1;
    out += `[${it.chord}]` + ' '.repeat(gap);
  });
  return out.trimEnd();
}

function toPlainLine(items: Placed[]): string {
  let out = '';
  for (const it of items) {
    if (out.length < it.col) out += ' '.repeat(it.col - out.length);
    else if (out.length) out += ' ';
    out += it.chord;
  }
  return out;
}

/** Collapse a line repeated back-to-back into one line with "x2", "x3"… */
function collapseRepeats(lines: Placed[][]): { items: Placed[]; times: number }[] {
  const key = (l: Placed[]) => l.map((p) => `${p.col}:${p.chord}`).join(' ');
  const out: { items: Placed[]; times: number }[] = [];
  for (const l of lines) {
    const last = out[out.length - 1];
    if (last && key(last.items) === key(l)) last.times++;
    else out.push({ items: l, times: 1 });
  }
  return out;
}

const BEAT_COLS = 2;
const BARS_PER_LINE = 4;
const LINES_PER_BLOCK = 4;

/** Lay chords out in bars of 4 beats. Returns lines of placed chords, with each line's start time. */
function barLines(chords: TimedChord[], end: number, bpm: number, beatOffset: number): { t: number; items: Placed[] }[] {
  const beat = 60 / bpm;
  // Downbeat: the beat phase (of 4) where most chord changes land
  const votes = [0, 0, 0, 0];
  for (const c of chords) {
    const bi = Math.round((c.t - beatOffset) / beat);
    votes[((bi % 4) + 4) % 4]++;
  }
  const phase = votes.indexOf(Math.max(...votes));
  let firstBeat = Math.floor((chords[0].t - beatOffset) / beat + 0.25);
  firstBeat -= (((firstBeat - phase) % 4) + 4) % 4;
  const lines: { t: number; items: Placed[] }[] = [];
  let line: Placed[] = [];
  let lineStart = 0;
  let prev: string | null = null;
  for (let bar = 0; ; bar++) {
    const barStart = beatOffset + (firstBeat + bar * 4) * beat;
    if (barStart >= end - beat * 0.5) break;
    const inLine = bar % BARS_PER_LINE;
    if (inLine === 0) {
      if (line.length) lines.push({ t: lineStart, items: line });
      line = [];
      lineStart = barStart;
    }
    for (let b = 0; b < 4; b++) {
      const t = barStart + b * beat + beat * 0.4; // detected changes run a little late
      const ch = chordAt(chords, t) ?? chords[0].chord;
      // Always show the chord at the start of a bar; inside a bar only when it changes
      if (b === 0 || ch !== prev) line.push({ col: (inLine * 4 + b) * BEAT_COLS, chord: ch });
      prev = ch;
    }
  }
  if (line.length) lines.push({ t: lineStart, items: line });
  return lines;
}

/** Without a tempo: chords spaced by how long they last, wrapped at ~40 columns. */
function timeLines(chords: TimedChord[], end: number): { t: number; items: Placed[] }[] {
  const lines: { t: number; items: Placed[] }[] = [];
  let line: Placed[] = [];
  let col = 0;
  let lineStart = chords[0]?.t ?? 0;
  chords.forEach((c, i) => {
    const dur = (chords[i + 1]?.t ?? end) - c.t;
    const width = Math.max(c.chord.length + 2, Math.min(16, Math.round(dur * 2)));
    if (col && col + width > 40) {
      lines.push({ t: lineStart, items: line });
      line = [];
      col = 0;
      lineStart = c.t;
    }
    line.push({ col, chord: c.chord });
    col += width;
  });
  if (line.length) lines.push({ t: lineStart, items: line });
  return lines;
}

export interface Sheet {
  chordpro: string;
  /** Same sheet as plain chord lines (editable in review and re-convertible; time markers left out). */
  text: string;
}

export function buildSheet(r: Pick<ListenResult, 'chords' | 'duration' | 'bpm' | 'beatOffset'>): Sheet {
  const { chords, end } = trimSilence(r.chords, r.duration);
  if (!chords.length) return { chordpro: '{comment: No chords were heard}', text: '' };
  const lines = r.bpm ? barLines(chords, end, r.bpm, r.beatOffset) : timeLines(chords, end);
  const cp: string[] = [];
  const tx: string[] = [];
  for (let i = 0; i < lines.length; i += LINES_PER_BLOCK) {
    const block = lines.slice(i, i + LINES_PER_BLOCK);
    if (i) {
      cp.push('');
      tx.push('');
    }
    cp.push(`{comment: ${formatTime(block[0].t)}}`);
    for (const { items, times } of collapseRepeats(block.map((b) => b.items))) {
      const suffix = times > 1 ? `  x${times}` : '';
      cp.push(toChordProLine(items) + (times > 1 ? `  [x${times}]` : ''));
      tx.push(toPlainLine(items) + suffix);
    }
  }
  return { chordpro: cp.join('\n'), text: tx.join('\n') };
}

/** Chord-only ChordPro lines for the chords between two times (used between sung lines). */
export function chordOnlyLines(chords: TimedChord[], from: number, to: number): string[] {
  const inRange = chords.filter((c, i) => c.t < to && (chords[i + 1]?.t ?? Infinity) > from && !isNC(c.chord));
  if (!inRange.length) return [];
  const clipped = inRange.map((c) => ({ t: Math.max(c.t, from), chord: c.chord }));
  return timeLines(clipped, to).map((l) => toChordProLine(l.items));
}
