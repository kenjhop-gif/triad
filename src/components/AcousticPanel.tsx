import { useEffect, useMemo, useRef, useState } from 'react';
import { parseChordPro } from '../lib/chordpro';
import { isChord, transposeChord } from '../lib/music';
import { PATTERNS, capoOptions, shapeFor, simplifyChord, soundingChordCounts, suggestPattern, type AcousticPrefs, type StrumPattern } from '../lib/acoustic';
import { GuitarPlayer, type PlayStep } from '../lib/guitar';
import { mapChords } from '../lib/chordpro';
import { updateSong } from '../db';
import { Icon } from './Icon';
import type { Song } from '../types';

export interface AcousticPlan {
  capo: number;
  suggestedCapo: number;
  options: { capo: number; shapeKey: string }[];
  pattern: StrumPattern;
  /** Written chord → shape to play with the acoustic capo. */
  shape: (written: string) => string;
}

/** Acoustic version of a song: `soundShift` is how far the written chords are from what sounds (transpose + capo). */
export function useAcousticPlan(song: Song | undefined | null, soundShift: number): AcousticPlan | null {
  return useMemo(() => {
    if (!song) return null;
    const prefs = (song.acoustic ?? {}) as AcousticPrefs;
    const all: string[] = [];
    mapChords(song.chordpro, (c) => {
      if (isChord(c)) all.push(c);
      return c;
    });
    const counts = soundingChordCounts(all, soundShift);
    const soundingKey = song.key ? transposeChord(song.key.replace(/\s.*$/, ''), soundShift, false) : '';
    const opts = capoOptions(counts, soundingKey);
    const suggested = opts[0]?.capo ?? 0;
    const capo = prefs.capo ?? suggested;
    const pattern = PATTERNS.find((p) => p.id === prefs.pattern) ?? suggestPattern(song.tempo, song.timeSignature);
    return {
      capo,
      suggestedCapo: suggested,
      options: opts
        .slice(0, 4)
        .concat(opts.find((o) => o.capo === capo) ?? [])
        .filter((o, i, a) => a.findIndex((x) => x.capo === o.capo) === i)
        .sort((a, b) => a.capo - b.capo)
        .map((o) => ({ capo: o.capo, shapeKey: o.shapeKey })),
      pattern,
      shape: (c: string) => (isChord(c) ? shapeFor(simplifyChord(transposeChord(c, soundShift, false)), capo) : c),
    };
  }, [song, soundShift]);
}

const SYMBOL: Record<string, string> = { D: '↓', U: '↑', '-': '·', x: '✕', b: 'B', a: '♪' };

function PatternView({ p }: { p: StrumPattern }) {
  const counts = Array.from({ length: p.slots.length }, (_, i) => (i % p.sub === 0 ? String(i / p.sub + 1) : p.sub === 2 ? '&' : i % p.sub === 1 ? '&' : 'a'));
  return (
    <div className="strum" aria-label={`Strum pattern ${p.slots}`}>
      {[...p.slots].map((s, i) => (
        <div key={i} className={'slot' + (s === '-' ? ' rest' : '')}>
          <span className="sym">{SYMBOL[s] ?? s}</span>
          <span className="count">{counts[i]}</span>
        </div>
      ))}
    </div>
  );
}

interface Section {
  label: string;
  steps: PlayStep[];
}

/** The song as a list of chords (one bar each), grouped by section, using the shapes to play. */
function buildSections(chordpro: string, shape: (c: string) => string): { all: PlayStep[]; sections: Section[] } {
  const parsed = parseChordPro(chordpro);
  const all: PlayStep[] = [];
  const sections: Section[] = [];
  const counts: Record<string, number> = {};
  for (const sec of parsed.sections) {
    const steps: PlayStep[] = [];
    for (const line of sec.lines) {
      if (line.type !== 'lyrics') continue;
      for (const ch of line.chunks) {
        if (!ch.chord || !isChord(ch.chord)) continue;
        const step = { shape: shape(ch.chord), bars: 1, index: all.length };
        all.push(step);
        steps.push(step);
      }
    }
    if (!steps.length) continue;
    const base = sec.label || (sec.kind === 'none' || sec.kind === 'other' ? 'Part' : sec.kind[0].toUpperCase() + sec.kind.slice(1));
    counts[base] = (counts[base] ?? 0) + 1;
    sections.push({ label: `${base} ${counts[base]}`.replace(/(\d) 1$/, '$1'), steps });
  }
  return { all, sections };
}

export function AcousticPanel({ song, plan, tuning }: { song: Song; plan: AcousticPlan; tuning: string }) {
  const prefs = (song.acoustic ?? {}) as AcousticPrefs;
  const setPrefs = (p: AcousticPrefs) => updateSong(song.id, { acoustic: { ...prefs, ...p } as Record<string, unknown> });
  const [bpm, setBpm] = useState(song.tempo ?? 90);
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;
  const [part, setPart] = useState(-1);
  const [loop, setLoop] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sound, setSound] = useState<'sampled' | 'synth' | null>(null);
  const player = useRef<GuitarPlayer | null>(null);

  const { all, sections } = useMemo(() => buildSections(song.chordpro, plan.shape), [song.chordpro, plan]);
  const steps = part < 0 ? all : (sections[part]?.steps ?? all);

  useEffect(() => () => player.current?.close(), []);
  useEffect(() => {
    player.current?.close();
    player.current = null;
    setPlaying(false);
    setSound(null);
  }, [tuning]);
  // Restart on changes that alter what's played
  useEffect(() => {
    if (playing) start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [part, loop, plan.capo, plan.pattern.id]);

  const getPlayer = () => {
    if (!player.current) player.current = new GuitarPlayer(tuning);
    return player.current;
  };

  async function start() {
    const p = getPlayer();
    if (!sound) {
      setLoading(true);
      setSound(await p.prepare());
      setLoading(false);
    }
    p.onStep = (i) => setCurrent(all[i]?.shape ?? null);
    p.onEnd = () => {
      setPlaying(false);
      setCurrent(null);
    };
    p.start(steps, plan.pattern, () => bpmRef.current, plan.capo, loop);
    setPlaying(true);
  }

  const stop = () => {
    player.current?.stop();
    setPlaying(false);
    setCurrent(null);
  };

  return (
    <div className="acoustic card">
      <div className="row">
        <b>Acoustic version</b>
        <span className="muted small">open chords, simplified</span>
      </div>

      <div className="row" style={{ marginTop: 8 }}>
        <span className="small muted">Capo</span>
        {plan.options.map((o) => (
          <button key={o.capo} className={'chip' + (o.capo === plan.capo ? ' on' : '')} onClick={() => setPrefs({ capo: o.capo })} title={o.shapeKey ? `Play in ${o.shapeKey} shapes` : undefined}>
            {o.capo === 0 ? 'None' : o.capo}
            {o.shapeKey ? ` · ${o.shapeKey}` : ''}
            {o.capo === plan.suggestedCapo ? ' ★' : ''}
          </button>
        ))}
      </div>

      <div className="row" style={{ marginTop: 10 }}>
        <span className="small muted">Strum</span>
        <select value={plan.pattern.id} onChange={(e) => setPrefs({ pattern: e.target.value })} style={{ maxWidth: 220 }} aria-label="Strum pattern">
          {PATTERNS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {prefs.pattern && (
          <button className="chip" onClick={() => setPrefs({ pattern: undefined })}>
            Match the song
          </button>
        )}
      </div>
      <PatternView p={plan.pattern} />
      <div className="muted small">
        {plan.pattern.feel}. ↓ down, ↑ up, · skip{plan.pattern.slots.includes('b') ? ', B bass note' : ''}
        {plan.pattern.slots.includes('x') ? ', ✕ muted chop' : ''}
        {plan.pattern.slots.includes('a') ? ', ♪ pick a treble string' : ''}.
      </div>

      <div className="player">
        <button className={'btn' + (playing ? '' : ' primary')} onClick={() => (playing ? stop() : start())} disabled={!all.length || loading}>
          <Icon name={playing ? 'pause' : 'play'} /> {loading ? 'Loading guitar…' : playing ? 'Stop' : 'Play demo'}
        </button>
        <span className="now">{current ?? ''}</span>
        <label className="small row" style={{ gap: 6 }}>
          <span className="muted">Tempo</span>
          <input type="range" min={40} max={200} value={bpm} onChange={(e) => setBpm(parseInt(e.target.value, 10))} aria-label="Demo tempo" style={{ width: 110 }} />
          <span style={{ fontVariantNumeric: 'tabular-nums', minWidth: 34 }}>{bpm}</span>
        </label>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <select value={part} onChange={(e) => setPart(parseInt(e.target.value, 10))} aria-label="Section to play" style={{ maxWidth: 200 }}>
          <option value={-1}>Whole song</option>
          {sections.map((s, i) => (
            <option key={i} value={i}>
              {s.label} ({s.steps.length} bars)
            </option>
          ))}
        </select>
        <label className="row small" style={{ gap: 6 }}>
          <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> Loop
        </label>
      </div>
      <p className="muted small" style={{ margin: '8px 0 0' }}>
        Demo plays each chord for one bar. Guitar only, no vocals.
        {sound === 'synth' && " Couldn't load the recorded guitar, so this is a generated sound; it will try again next time you're online."}
      </p>
    </div>
  );
}
