// ChordPro parsing (for display) and metadata handling.
import type { Song } from '../types';
import { STANDARD_TUNING, normalizeTuning, tuningLabel } from './music';

export interface Chunk {
  chord?: string;
  text: string;
}

export type Line =
  | { type: 'lyrics'; chunks: Chunk[] }
  | { type: 'comment'; text: string; style: 'normal' | 'italic' | 'box' }
  | { type: 'tab'; text: string }
  | { type: 'empty' };

export type SectionKind = 'verse' | 'chorus' | 'bridge' | 'tab' | 'grid' | 'none' | 'other';

export interface Section {
  kind: SectionKind;
  label: string;
  lines: Line[];
}

export interface ParsedSong {
  meta: Record<string, string>;
  sections: Section[];
}

const DIRECTIVE_RE = /^\s*\{\s*([a-zA-Z_-]+)\s*(?:[:\s]\s*(.*?))?\s*\}\s*$/;

const ALIASES: Record<string, string> = {
  t: 'title',
  st: 'subtitle',
  c: 'comment',
  ci: 'comment_italic',
  cb: 'comment_box',
  soc: 'start_of_chorus',
  eoc: 'end_of_chorus',
  sov: 'start_of_verse',
  eov: 'end_of_verse',
  sob: 'start_of_bridge',
  eob: 'end_of_bridge',
  sot: 'start_of_tab',
  eot: 'end_of_tab',
  sog: 'start_of_grid',
  eog: 'end_of_grid',
  highlight: 'comment',
};

export function parseDirective(line: string): { name: string; value: string } | null {
  const m = DIRECTIVE_RE.exec(line);
  if (!m) return null;
  const raw = m[1].toLowerCase();
  return { name: ALIASES[raw] ?? raw, value: (m[2] ?? '').trim() };
}

/** Split "[G]Hello [C]world" into chunks. */
export function parseLyricLine(line: string): Chunk[] {
  const chunks: Chunk[] = [];
  const re = /\[([^\]]*)\]/g;
  let last = 0;
  let pendingChord: string | undefined;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const text = line.slice(last, m.index);
    if (text || pendingChord !== undefined) chunks.push({ chord: pendingChord, text });
    pendingChord = m[1].trim();
    last = m.index + m[0].length;
  }
  const rest = line.slice(last);
  if (rest || pendingChord !== undefined) chunks.push({ chord: pendingChord, text: rest });
  return chunks;
}

const META_KEYS = new Set(['title', 'subtitle', 'artist', 'key', 'capo', 'tempo', 'time', 'tuning', 'tag', 'tags', 'album', 'year', 'composer', 'lyricist', 'duration', 'source']);

export function parseChordPro(text: string): ParsedSong {
  const meta: Record<string, string> = {};
  const sections: Section[] = [];
  let current: Section = { kind: 'none', label: '', lines: [] };
  const lastChorus: { section: Section | null } = { section: null };

  const pushCurrent = () => {
    if (current.lines.length || current.kind !== 'none') sections.push(current);
  };
  const start = (kind: SectionKind, label: string) => {
    pushCurrent();
    current = { kind, label, lines: [] };
  };
  const end = () => {
    if (current.kind === 'chorus') lastChorus.section = current;
    pushCurrent();
    current = { kind: 'none', label: '', lines: [] };
  };

  for (const rawLine of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.replace(/\s+$/, '');
    if (line.trimStart().startsWith('#')) continue; // ChordPro comment
    const d = parseDirective(line);
    if (d) {
      const { name, value } = d;
      if (META_KEYS.has(name) || name === 'meta') {
        if (name === 'meta') {
          const [k, ...v] = value.split(/\s+/);
          if (k) meta[k.toLowerCase()] = v.join(' ');
        } else meta[name] = value;
        continue;
      }
      const so = /^start_of_(\w+)$/.exec(name);
      const eo = /^end_of_(\w+)$/.exec(name);
      if (so) {
        const k = so[1];
        const kind: SectionKind = (['verse', 'chorus', 'bridge', 'tab', 'grid'] as const).includes(k as never)
          ? (k as SectionKind)
          : 'other';
        const label = value.replace(/^label\s*=\s*"?([^"]*)"?$/, '$1') || (kind === 'other' ? cap(k) : kind === 'verse' || kind === 'tab' || kind === 'grid' ? '' : cap(k));
        start(kind, label);
        continue;
      }
      if (eo) {
        end();
        continue;
      }
      if (name === 'chorus') {
        const label = value || 'Chorus';
        const src = lastChorus.section;
        pushCurrent();
        sections.push({ kind: 'chorus', label, lines: src ? src.lines : [] });
        current = { kind: 'none', label: '', lines: [] };
        continue;
      }
      if (name === 'comment' || name === 'comment_italic' || name === 'comment_box') {
        current.lines.push({
          type: 'comment',
          text: value,
          style: name === 'comment' ? 'normal' : name === 'comment_italic' ? 'italic' : 'box',
        });
        continue;
      }
      // Unknown directive: ignore (new_page, columns, textfont...)
      continue;
    }
    if (current.kind === 'tab' || current.kind === 'grid') {
      current.lines.push({ type: 'tab', text: line });
      continue;
    }
    if (!line.trim()) {
      current.lines.push({ type: 'empty' });
      continue;
    }
    current.lines.push({ type: 'lyrics', chunks: parseLyricLine(line) });
  }
  if (current.kind === 'chorus') lastChorus.section = current;
  pushCurrent();
  // Trim empty lines at section edges and collapse runs
  for (const s of sections) s.lines = tidy(s.lines);
  return { meta, sections: sections.filter((s) => s.lines.length || s.label) };
}

function tidy(lines: Line[]): Line[] {
  const out: Line[] = [];
  for (const l of lines) {
    if (l.type === 'empty' && (out.length === 0 || out[out.length - 1].type === 'empty')) continue;
    out.push(l);
  }
  while (out.length && out[out.length - 1].type === 'empty') out.pop();
  return out;
}

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
}

/** All chord names used in a ChordPro body, in order of first appearance. */
export function chordsInSong(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  let inTab = false;
  for (const line of text.split('\n')) {
    const d = parseDirective(line);
    if (d) {
      if (d.name === 'start_of_tab') inTab = true;
      if (d.name === 'end_of_tab') inTab = false;
      continue;
    }
    if (inTab) continue;
    const re = /\[([^\]]+)\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      const c = m[1].trim();
      if (c && !seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
  }
  return out;
}

/** Map over every chord in a ChordPro body (outside tab blocks and directives). */
export function mapChords(text: string, fn: (chord: string) => string): string {
  let inTab = false;
  return text
    .split('\n')
    .map((line) => {
      const d = parseDirective(line);
      if (d) {
        if (d.name === 'start_of_tab') inTab = true;
        if (d.name === 'end_of_tab') inTab = false;
        return line;
      }
      if (inTab) return line;
      return line.replace(/\[([^\]]+)\]/g, (_, c: string) => `[${fn(c.trim())}]`);
    })
    .join('\n');
}

export interface ExtractedMeta {
  title?: string;
  artist?: string;
  key?: string;
  capo?: number;
  tempo?: number;
  tuning?: string;
  tags?: string[];
  time?: string;
  sourceUrl?: string;
}

/** Pull metadata directives out of a ChordPro text, returning remaining body. */
export function extractMeta(text: string): { meta: ExtractedMeta; body: string } {
  const meta: ExtractedMeta = {};
  const keep: string[] = [];
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const d = parseDirective(line);
    if (d) {
      const v = d.value;
      switch (d.name) {
        case 'title':
          meta.title = v;
          continue;
        case 'subtitle':
        case 'artist':
          if (!meta.artist || d.name === 'artist') meta.artist = v;
          continue;
        case 'key':
          meta.key = v;
          continue;
        case 'capo': {
          const n = parseInt(v, 10);
          if (!isNaN(n)) meta.capo = n;
          continue;
        }
        case 'tempo': {
          const n = parseFloat(v);
          if (!isNaN(n)) meta.tempo = n;
          continue;
        }
        case 'time':
          meta.time = v;
          continue;
        case 'tuning':
          meta.tuning = v;
          continue;
        case 'meta': {
          const [k, ...rest] = v.split(/\s+/);
          const val = rest.join(' ');
          if (/^tags?$/i.test(k)) meta.tags = [...(meta.tags ?? []), ...val.split(/[,;]/).map((t) => t.trim()).filter(Boolean)];
          else if (/^source$/i.test(k)) meta.sourceUrl = val;
          else if (/^artist$/i.test(k)) meta.artist = val;
          else break;
          continue;
        }
        case 'tag':
        case 'tags':
          meta.tags = [...(meta.tags ?? []), ...v.split(/[,;]/).map((t) => t.trim()).filter(Boolean)];
          continue;
      }
    }
    keep.push(line);
  }
  return { meta, body: keep.join('\n').replace(/^\n+/, '').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n' };
}

/** Full ChordPro file for export: metadata directives + body. */
export function songToChordPro(song: Song): string {
  const head: string[] = [];
  head.push(`{title: ${song.title || 'Untitled'}}`);
  if (song.artist) head.push(`{artist: ${song.artist}}`);
  if (song.key) head.push(`{key: ${song.key}}`);
  if (song.capo) head.push(`{capo: ${song.capo}}`);
  if (song.tempo) head.push(`{tempo: ${song.tempo}}`);
  if (song.timeSignature) head.push(`{time: ${song.timeSignature}}`);
  if (song.tuning && normalizeTuning(song.tuning) !== normalizeTuning(STANDARD_TUNING)) head.push(`{tuning: ${song.tuning}}`);
  if (song.tags.length) head.push(`{meta: tags ${song.tags.join(', ')}}`);
  if (song.sourceUrl) head.push(`{meta: source ${song.sourceUrl}}`);
  return head.join('\n') + '\n\n' + song.chordpro.trim() + '\n';
}

export { tuningLabel };

/** Render a ChordPro body back to chords-above-lyrics plain text. */
export function chordProToPlainText(text: string): string {
  const out: string[] = [];
  let inTab = false;
  for (const line of text.split('\n')) {
    const d = parseDirective(line);
    if (d) {
      if (d.name === 'start_of_tab') inTab = true;
      else if (d.name === 'end_of_tab') inTab = false;
      const so = /^start_of_(\w+)$/.exec(d.name);
      if (so && so[1] !== 'tab') out.push(`[${d.value || so[1].charAt(0).toUpperCase() + so[1].slice(1)}]`);
      else if (/^comment/.test(d.name)) out.push(d.value);
      else if (d.name === 'chorus') out.push('[Chorus]');
      continue;
    }
    if (inTab || !line.includes('[')) {
      out.push(line);
      continue;
    }
    const chunks = parseLyricLine(line);
    let chords = '';
    let lyric = '';
    for (const c of chunks) {
      if (c.chord !== undefined) {
        if (chords.length > lyric.length) lyric = lyric.padEnd(chords.length, ' ');
        chords = chords.padEnd(lyric.length, ' ') + c.chord + ' ';
      }
      lyric += c.text;
    }
    out.push(chords.trimEnd());
    if (lyric.trim()) out.push(lyric.trimEnd());
  }
  return out.join('\n');
}
