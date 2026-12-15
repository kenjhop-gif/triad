// Turn any imported text (chords-over-lyrics, tab-site markup, or ChordPro) into ChordPro.
import { extractMeta, parseDirective, type ExtractedMeta } from './chordpro';
import { isChord, parseChord, pcToName } from './music';

export interface ConvertResult {
  chordpro: string;
  meta: ExtractedMeta;
  /** Chord-like tokens that could not be understood (likely OCR errors). */
  unknownChords: string[];
}

const SECTION_WORDS =
  'intro|verse|chorus|pre-?chorus|post-?chorus|bridge|outro|solo|guitar solo|interlude|instrumental|refrain|hook|coda|tag|riff|breakdown|ending|middle 8|break|turnaround|vamp';
const HEADER_RE = new RegExp(
  `^\\s*[\\[(]?\\s*((?:${SECTION_WORDS})(?:\\s*\\d+)?(?:\\s*[-:]?\\s*\\w+)?)\\s*[\\])]?\\s*:?\\s*(?:\\(?x?\\d+x?\\)?)?\\s*$`,
  'i',
);
const HEADER_WITH_CHORDS_RE = new RegExp(`^\\s*[\\[(]?\\s*((?:${SECTION_WORDS})(?:\\s*\\d+)?)\\s*[\\])]?\\s*:\\s*(.+)$`, 'i');

const IGNORABLE = /^(\||\|\||\/|\\|-+|–|—|\.+|%|\*|x\d+|\d+x|\(x?\d+x?\)|n\.?c\.?|\(n\.?c\.?\)|:\|\|?|\|\|?:|\(|\))$/i;

/** Common OCR misreads of chord symbols, applied only to tokens on chord lines. */
export function fixOcrChordToken(t: string, line: string): string {
  if (t === '(' && !line.includes(')')) return 'C';
  if (t === 'c') return 'C';
  const m = /^([608])((?:m|maj|min|sus|add|dim|aug|7|9|\/|#|b)\S*)?$/.exec(t);
  if (m) return ({ '6': 'G', '0': 'D', '8': 'B' } as Record<string, string>)[m[1]] + (m[2] ?? '');
  return t;
}

function cleanToken(t: string): string {
  return t.replace(/^[([{]+/, '').replace(/[)\]},.;]+$/, '').replace(/[*]+$/, '');
}

/** Tokens of a line, with their start columns. */
function tokens(line: string): { text: string; col: number }[] {
  const out: { text: string; col: number }[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push({ text: m[0], col: m.index });
  // Only fix OCR misreads if the rest of the line is chords
  const fixed = out.map((t) => ({ ...t, text: fixOcrChordToken(t.text, line) }));
  const ok = (ts: { text: string }[]) => ts.filter((t) => !IGNORABLE.test(t.text)).every((t) => cleanToken(t.text).split(/-(?=[A-G])/).every(isChord));
  if (fixed.some((t, i) => t.text !== out[i].text) && ok(fixed) && fixed.some((t) => !IGNORABLE.test(t.text))) return fixed;
  return out;
}

export function isChordLine(line: string): boolean {
  const toks = tokens(line);
  if (!toks.length) return false;
  let chords = 0;
  let other = 0;
  for (const t of toks) {
    if (IGNORABLE.test(t.text)) continue;
    const c = cleanToken(t.text);
    // "G-C-D" style
    const parts = c.split(/-(?=[A-G])/);
    if (parts.every((p) => isChord(p))) chords += parts.length;
    else other++;
  }
  if (chords === 0) return false;
  if (other === 0) return true;
  // Tolerate one OCR-garbled token among many chords
  return chords >= 4 && other === 1;
}

export function isTabLine(line: string): boolean {
  const t = line.trim();
  if (t.length < 8) return false;
  if (!/^[A-Ga-g]?[#b]?\s*[|:]/.test(t) && !/^[-|]/.test(t)) return false;
  const dashes = (t.match(/[-–]/g) || []).length;
  return dashes >= 4 && /^[A-Ga-g#b\s|:\-–0-9hpbrsxX/\\~^().*=<>v]+$/.test(t);
}

/** Merge a chord line onto a lyric line by column. */
export function mergeChordLyric(chordLine: string, lyric: string | null): string {
  const toks = tokens(chordLine);
  let text = lyric ?? '';
  const inserts: { col: number; s: string }[] = [];
  const extras: string[] = [];
  for (const t of toks) {
    if (IGNORABLE.test(t.text)) {
      if (lyric === null) inserts.push({ col: t.col, s: t.text });
      else if (/x\d|\dx/i.test(t.text)) extras.push(t.text);
      continue;
    }
    const c = cleanToken(t.text);
    const parts = c.split(/-(?=[A-G])/);
    if (parts.length > 1 && parts.every(isChord)) {
      inserts.push({ col: t.col, s: parts.map((p) => `[${p}]`).join(' ') });
    } else inserts.push({ col: t.col, s: `[${c}]` });
  }
  if (lyric === null) {
    // Chord-only line: keep relative spacing
    let out = '';
    let pos = 0;
    for (const ins of inserts) {
      const gap = Math.max(ins.col - pos, out ? 1 : 0);
      out += ' '.repeat(gap) + ins.s;
      pos = ins.col + (ins.s.startsWith('[') ? ins.s.length - 2 : ins.s.length);
    }
    return out.trim();
  }
  const maxCol = Math.max(...inserts.map((i) => i.col), 0);
  if (text.length < maxCol) text = text.padEnd(maxCol, ' ');
  for (let i = inserts.length - 1; i >= 0; i--) {
    const { col, s } = inserts[i];
    text = text.slice(0, col) + s + text.slice(col);
  }
  text = text.replace(/\s+$/, '');
  if (extras.length) text += ' ' + extras.join(' ');
  return text;
}

function stripSiteMarkup(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/ /g, ' ')
    .replace(/\t/g, '    ')
    .replace(/\[\/?(ch|tab)\]/gi, '')
    .replace(/[​﻿]/g, '');
}

function looksLikeChordPro(text: string): boolean {
  const lines = text.split('\n');
  let directives = 0;
  let inline = 0;
  for (const l of lines) {
    if (parseDirective(l)) directives++;
    const m = l.match(/\[([^\]]+)\]/g);
    if (m && m.some((x) => isChord(x.slice(1, -1))) && l.replace(/\[[^\]]*\]/g, '').trim().length > 0) inline++;
  }
  return directives >= 1 || inline >= 2;
}

function sectionDirective(label: string): { open: string; close: string } {
  const l = label.toLowerCase();
  if (/^chorus|^refrain|^hook/.test(l)) return { open: `{start_of_chorus: ${label}}`, close: '{end_of_chorus}' };
  if (/^bridge|^middle/.test(l)) return { open: `{start_of_bridge: ${label}}`, close: '{end_of_bridge}' };
  return { open: `{start_of_verse: ${label}}`, close: '{end_of_verse}' };
}

function titleCase(s: string) {
  return s.replace(/\s+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Pull title/artist/key/capo/tuning hints from header lines. Returns indices consumed. */
function guessMeta(lines: string[], firstMusic: number): { meta: ExtractedMeta; consumed: Set<number> } {
  const meta: ExtractedMeta = {};
  const consumed = new Set<number>();
  const limit = Math.min(lines.length, Math.max(firstMusic, 0));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l) continue;
    let m: RegExpExecArray | null;
    if ((m = /^capo\s*[:\-]?\s*(?:on\s*)?(\d{1,2})(?:st|nd|rd|th)?(?:\s*fret)?\b.*$/i.exec(l)) ||
        (m = /^capo\s*[:\-]?\s*(?:on\s*)?(?:the\s*)?(\d{1,2})(?:st|nd|rd|th)\s*fret.*$/i.exec(l))) {
      meta.capo = parseInt(m[1], 10);
      consumed.add(i);
      continue;
    }
    if (/^(no capo|capo\s*[:\-]?\s*(none|no|0))\b/i.test(l)) {
      meta.capo = 0;
      consumed.add(i);
      continue;
    }
    if (i >= limit) continue;
    if ((m = /^key\s*[:\-]\s*([A-G][#b]?m?)\b/i.exec(l))) {
      meta.key = m[1];
      consumed.add(i);
      continue;
    }
    if ((m = /^tuning\s*[:\-]\s*(.+)$/i.exec(l))) {
      const t = m[1].trim();
      if (!/^(standard|e a d g b e)\b/i.test(t)) meta.tuning = t;
      consumed.add(i);
      continue;
    }
    if ((m = /^(?:tempo|bpm)\s*[:\-]?\s*(\d{2,3})/i.exec(l))) {
      meta.tempo = parseInt(m[1], 10);
      consumed.add(i);
      continue;
    }
    if ((m = /^(?:artist|band)\s*[:\-]\s*(.+)$/i.exec(l))) {
      meta.artist = m[1].trim();
      consumed.add(i);
      continue;
    }
    if ((m = /^(?:title|song)\s*[:\-]\s*(.+)$/i.exec(l))) {
      meta.title = m[1].trim();
      consumed.add(i);
      continue;
    }
    if (!meta.title && (m = /^(.+?)\s+(?:(?:acoustic\s+)?(?:chords|tabs?|ukulele chords|lyrics)\s+)?by\s+(.+)$/i.exec(l))) {
      meta.title = m[1].replace(/\s+(chords|tabs?)$/i, '').trim();
      meta.artist = m[2].trim();
      consumed.add(i);
      continue;
    }
  }
  if (!meta.title) {
    const cands: number[] = [];
    for (let i = 0; i < limit; i++) {
      const l = lines[i].trim();
      if (!l || consumed.has(i) || l.length > 60) continue;
      if (/^\d{1,2}:\d{2}/.test(l) || /^https?:/.test(l)) continue; // status bar / url
      cands.push(i);
    }
    if (cands.length) {
      const i = cands[0];
      const l = lines[i].trim();
      const dash = /^(.+?)\s+[-–—]\s+(.+)$/.exec(l);
      if (dash) {
        meta.title = dash[1].trim();
        meta.artist = meta.artist ?? dash[2].trim();
      } else meta.title = l;
      consumed.add(i);
      if (!meta.artist && cands.length > 1 && lines[cands[1]].trim().length < 40) {
        meta.artist = lines[cands[1]].trim();
        consumed.add(cands[1]);
      }
    }
  }
  return { meta, consumed };
}

export function convertToChordPro(raw: string): ConvertResult {
  const text = stripSiteMarkup(raw);
  if (looksLikeChordPro(text)) {
    const { meta, body } = extractMeta(text);
    return { chordpro: body, meta, unknownChords: unknownChordsIn(body) };
  }

  const lines = text.split('\n').map((l) => l.replace(/\s+$/, ''));
  const firstMusic = lines.findIndex((l) => isChordLine(l) || HEADER_RE.test(l) || HEADER_WITH_CHORDS_RE.test(l) || isTabLine(l));
  const { meta, consumed } = guessMeta(lines, firstMusic === -1 ? Math.min(3, lines.length) : firstMusic);

  const out: string[] = [];
  let openSection: { close: string } | null = null;
  let inTab = false;
  const closeSection = () => {
    if (openSection) {
      while (out.length && out[out.length - 1] === '') out.pop();
      out.push(openSection.close, '');
      openSection = null;
    }
  };
  const closeTab = () => {
    if (inTab) {
      out.push('{end_of_tab}');
      inTab = false;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    if (consumed.has(i)) continue;
    const line = lines[i];
    if (isTabLine(line)) {
      if (!inTab) {
        closeSection();
        out.push('{start_of_tab}');
        inTab = true;
      }
      out.push(line);
      continue;
    }
    closeTab();
    if (!line.trim()) {
      out.push('');
      continue;
    }
    let m = HEADER_RE.exec(line);
    if (m && !isChordLine(line)) {
      closeSection();
      const label = titleCase(m[1].replace(/[:\]]$/, ''));
      const d = sectionDirective(label);
      out.push(d.open);
      openSection = d;
      continue;
    }
    m = HEADER_WITH_CHORDS_RE.exec(line);
    if (m && isChordLine(m[2])) {
      closeSection();
      const label = titleCase(m[1]);
      const d = sectionDirective(label);
      out.push(d.open);
      openSection = d;
      out.push(mergeChordLyric(m[2], null));
      continue;
    }
    if (isChordLine(line)) {
      const next = lines[i + 1];
      const nextIsLyric =
        next !== undefined && next.trim() !== '' && !isChordLine(next) && !HEADER_RE.test(next) && !isTabLine(next) && !consumed.has(i + 1);
      if (nextIsLyric) {
        out.push(mergeChordLyric(line, next));
        i++;
      } else out.push(mergeChordLyric(line, null));
      continue;
    }
    out.push(line.trim() ? line.replace(/^\s+/, (s) => (s.length > 0 ? '' : s)) : '');
  }
  closeTab();
  closeSection();

  const chordpro = out.join('\n').replace(/^\n+/, '').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
  if (!meta.key) {
    const first = /\[([^\]]+)\]/.exec(chordpro);
    const pc = first ? parseChord(first[1]) : null;
    if (pc) meta.key = pcToName(pc.rootPc, pc.root.includes('b')) + (pc.intervals.includes(3) && !pc.intervals.includes(4) ? 'm' : '');
  }
  if (meta.title) meta.title = meta.title.replace(/\s+/g, ' ');
  return { chordpro, meta, unknownChords: unknownChordsIn(chordpro) };
}

export function unknownChordsIn(chordpro: string): string[] {
  const bad = new Set<string>();
  let inTab = false;
  for (const line of chordpro.split('\n')) {
    const d = parseDirective(line);
    if (d) {
      if (d.name === 'start_of_tab') inTab = true;
      if (d.name === 'end_of_tab') inTab = false;
      continue;
    }
    if (inTab) continue;
    for (const m of line.matchAll(/\[([^\]]+)\]/g)) {
      const c = m[1].trim();
      if (c && !isChord(c) && !/^(n\.?c\.?|x\d+|\|)$/i.test(c)) bad.add(c);
    }
  }
  return [...bad];
}

/** Replace every occurrence of a chord name in a ChordPro body. */
export function replaceChord(chordpro: string, from: string, to: string): string {
  const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return chordpro.replace(new RegExp(`\\[\\s*${esc}\\s*\\]`, 'g'), `[${to}]`);
}
