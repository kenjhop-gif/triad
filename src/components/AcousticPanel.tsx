import { useEffect, useMemo, useRef, useState } from 'react';
import { parseChordPro } from '../lib/chordpro';
import { isChord, transposeChord } from '../lib/music';
import { PATTERNS, PATTERN_GROUPS, isPicking, suggestPick, suggestStrum, capoOptions, shapeFor, simplifyChord, soundingChordCounts, suggestPattern, type AcousticPrefs, type StrumPattern } from '../lib/acoustic';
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

const SYMBOL: Record<string, string> = { D: '↓', U: '↑', '-': '·', x: '✕', B: 'B', A: 'B²' };

function countLabels(p: StrumPattern): string[] {
  return p.slots.map((_, i) => {
    const inBar = i % (p.beats * p.sub);
    if (p.beats === 2 && p.sub === 3) return String(inBar + 1); // 6/8: count 1–6
    const beat = Math.floor(inBar / p.sub) + 1;
    const k = inBar % p.sub;
    if (k === 0) return String(beat);
    if (p.sub === 4) return ['', 'e', '&', 'a'][k];
    if (p.sub === 3) return k === 1 ? '&' : 'a';
    return '&';
  });
}

/** Show a slot token: arrows for strums, B/B² for bass, string numbers for picked notes, "+" for pinches. */
function tokenLabel(t: string): string {
  if (SYMBOL[t]) return SYMBOL[t];
  return [...t].map((c) => SYMBOL[c] ?? c).join('+');
}

function PatternView({ p }: { p: StrumPattern }) {
  const counts = countLabels(p);
  const barLen = p.beats * p.sub;
  return (
    <div className={'strum' + (p.slots.length > 8 ? ' dense' : '')} aria-label={`${p.name} pattern ${p.slots.join(' ')}`}>
      {p.slots.map((s, i) => (
        <div key={i} className={'slot' + (s === '-' ? ' rest' : '') + (i > 0 && i % barLen === 0 ? ' bar' : '')}>
          <span className="sym">{tokenLabel(s)}</span>
          <span className="count">{counts[i]}</span>
        </div>
      ))}
    </div>
  );
}

function Legend({ p }: { p: StrumPattern }) {
  const has = (c: string) => p.slots.some((t) => t.includes(c));
  const parts: string[] = [];
  if (has('D')) parts.push('↓ down');
  if (has('U')) parts.push('↑ up');
  if (has('x')) parts.push('✕ muted chop');
  if (has('B')) parts.push('B bass note (lowest string of the chord)');
  if (has('A')) parts.push('B² the next string up');
  if (p.slots.some((t) => /[1-4]/.test(t))) parts.push('1–4 strings counted from the highest');
  if (p.slots.some((t) => t.length > 1)) parts.push('+ together');
  if (has('-')) parts.push('· let it ring');
  return <>{parts.join(', ')}.</>;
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

  const mode = isPicking(plan.pattern) ? 'pick' : 'strum';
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
        <div className="seg" role="tablist" aria-label="Strum or fingerpick">
          {(['strum', 'pick'] as const).map((m) => (
            <button
              key={m}
              role="tab"
              aria-selected={mode === m}
              className={mode === m ? 'on' : ''}
              onClick={() => mode !== m && setPrefs({ pattern: (m === 'pick' ? suggestPick : suggestStrum)(song.tempo, song.timeSignature).id })}
            >
              {m === 'strum' ? 'Strum' : 'Fingerpick'}
            </button>
          ))}
        </div>
        <select value={plan.pattern.id} onChange={(e) => setPrefs({ pattern: e.target.value })} style={{ maxWidth: 220 }} aria-label={mode === 'pick' ? 'Picking pattern' : 'Strum pattern'}>
          {PATTERN_GROUPS.filter((g) => g.id.startsWith(mode)).map((g) => (
            <optgroup key={g.id} label={g.label.replace(/^\S+ · /, '')}>
              {PATTERNS.filter((p) => p.group === g.id).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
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
        {plan.pattern.feel}. <Legend p={plan.pattern} />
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
