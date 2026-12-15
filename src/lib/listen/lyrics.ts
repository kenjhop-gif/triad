// Lyrics from audio: speech-to-text with word timings, then chords placed over the words sung when they change.
import type { TimedChord } from './analyzer';
import { chordOnlyLines } from './sheet';

export interface Word {
  word: string;
  start: number;
  end: number;
}

const KEY_STORAGE = 'triad.openaiKey';

/** The speech-to-text key lives only in this browser (never synced, backed up or committed). */
export function getSpeechKey(): string {
  try {
    return localStorage.getItem(KEY_STORAGE) ?? '';
  } catch {
    return '';
  }
}

export function setSpeechKey(key: string) {
  if (key.trim()) localStorage.setItem(KEY_STORAGE, key.trim());
  else localStorage.removeItem(KEY_STORAGE);
}

export const MAX_UPLOAD = 25 * 1024 * 1024;

/** Transcribe with OpenAI's Whisper API (word-level timestamps). */
export async function transcribe(audio: Blob, name: string, key: string, signal?: AbortSignal): Promise<Word[]> {
  if (audio.size > MAX_UPLOAD) throw new Error('The audio is larger than 25 MB, the most the speech service accepts.');
  const form = new FormData();
  form.append('file', audio, name);
  form.append('model', 'whisper-1');
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'word');
  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form,
    signal,
  });
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      msg = (await res.json())?.error?.message ?? msg;
    } catch {
      /* keep status */
    }
    if (res.status === 401) msg = 'The OpenAI key was rejected. Check it in Settings.';
    throw new Error(msg);
  }
  const data = (await res.json()) as { words?: Word[] };
  return (data.words ?? []).map((w) => ({ word: w.word.trim(), start: w.start, end: w.end })).filter((w) => w.word);
}

/** Split words into sung lines at pauses, long lines and sentence ends. */
export function splitLines(words: Word[]): Word[][] {
  const lines: Word[][] = [];
  let cur: Word[] = [];
  for (const w of words) {
    const prev = cur[cur.length - 1];
    const gap = prev ? w.start - prev.end : 0;
    const long = cur.length >= 10 || (cur.length >= 4 && w.start - cur[0].start > 6);
    if (prev && (gap > 0.7 || long || (/[.!?]$/.test(prev.word) && cur.length >= 3))) {
      lines.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) lines.push(cur);
  return lines;
}

function chordAt(chords: TimedChord[], t: number): string | null {
  let cur: string | null = null;
  for (const c of chords) {
    if (c.t <= t + 0.05) cur = c.chord;
    else break;
  }
  return cur && cur !== 'N.C.' ? cur : null;
}

/** ChordPro with lyrics: chords over the words, chord-only lines in the instrumental parts. */
export function alignLyrics(words: Word[], chords: TimedChord[], duration: number): string {
  const lines = splitLines(words);
  const out: string[] = [];
  let prevEnd = 0;
  lines.forEach((line, li) => {
    const lineStart = line[0].start;
    // Instrumental stretch before this line
    if (lineStart - prevEnd > 2.5 || li === 0) {
      const inst = chordOnlyLines(chords, prevEnd, lineStart - 0.3);
      if (out.length) out.push('');
      if (inst.length && (lineStart - prevEnd > 2.5)) {
        out.push(...inst);
        out.push('');
      }
    }
    // Chord changes during the line go on the word being sung (or about to be)
    const marks = new Map<number, string[]>();
    const add = (i: number, ch: string) => marks.set(i, [...(marks.get(i) ?? []), ch]);
    const first = chordAt(chords, lineStart);
    if (first) add(0, first);
    const nextStart = lines[li + 1]?.[0].start ?? duration;
    const lineEnd = Math.min(line[line.length - 1].end + 0.5, nextStart - 0.3);
    let last = first;
    for (const c of chords) {
      if (c.t <= lineStart + 0.05 || c.t >= lineEnd || c.chord === 'N.C.' || c.chord === last) continue;
      let idx = line.findIndex((w) => w.end > c.t);
      if (idx < 0) idx = line.length - 1;
      // A change just before a word belongs to that word
      if (idx < line.length - 1 && line[idx + 1].start - c.t < 0.25) idx++;
      add(idx, c.chord);
      last = c.chord;
    }
    out.push(
      line
        .map((w, i) => {
          const m = marks.get(i);
          return (m ? m.map((ch) => `[${ch}]`).join('') : '') + w.word;
        })
        .join(' '),
    );
    prevEnd = line[line.length - 1].end;
  });
  // Outro
  const outro = chordOnlyLines(chords, prevEnd + 0.5, duration);
  if (outro.length) out.push('', ...outro);
  return out.join('\n').replace(/^\n+/, '');
}
