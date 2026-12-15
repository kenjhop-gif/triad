import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { saveSetting } from '../db';
import { useSettings } from '../hooks';
import { detectPitch } from '../lib/pitch';
import { TUNINGS, freqToMidi, midiToFreq, midiToNote, normalizeTuning, parseTuning, pcToName } from '../lib/music';

interface Reading {
  freq: number;
  midi: number; // nearest target midi
  cents: number;
  name: string;
}

function Needle({ cents, active }: { cents: number; active: boolean }) {
  const c = Math.max(-50, Math.min(50, cents));
  const angle = (c / 50) * 60;
  const inTune = active && Math.abs(cents) <= 3;
  return (
    <svg viewBox="0 0 300 170" width="100%" style={{ maxWidth: 420 }} aria-hidden="true">
      {Array.from({ length: 21 }, (_, i) => {
        const a = ((i - 10) / 10) * 60 * (Math.PI / 180);
        const r1 = i % 5 === 0 ? 118 : 126;
        return (
          <line
            key={i}
            x1={150 + Math.sin(a) * r1}
            y1={155 - Math.cos(a) * r1}
            x2={150 + Math.sin(a) * 136}
            y2={155 - Math.cos(a) * 136}
            stroke={i === 10 ? '#4ade80' : 'var(--muted)'}
            strokeWidth={i % 5 === 0 ? 3 : 1.5}
          />
        );
      })}
      <text x={40} y={165} fill="var(--muted)" fontSize={13} textAnchor="middle">♭</text>
      <text x={260} y={165} fill="var(--muted)" fontSize={13} textAnchor="middle">♯</text>
      <g style={{ transform: `rotate(${active ? angle : 0}deg)`, transformOrigin: '150px 155px', transition: 'transform 120ms linear' }}>
        <line x1={150} y1={155} x2={150} y2={30} stroke={inTune ? '#4ade80' : active ? 'var(--accent)' : 'var(--border)'} strokeWidth={4} strokeLinecap="round" />
      </g>
      <circle cx={150} cy={155} r={8} fill={inTune ? '#4ade80' : 'var(--accent)'} />
    </svg>
  );
}

export function TunerPage() {
  const settings = useSettings();
  const [tuning, setTuning] = useState(settings.defaultTuning);
  const [a4, setA4] = useState(440);
  const [chromatic, setChromatic] = useState(false);
  const [target, setTarget] = useState<number | null>(null); // string index locked
  const [running, setRunning] = useState(false);
  const [reading, setReading] = useState<Reading | null>(null);
  const [done, setDone] = useState<Set<number>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const strings = parseTuning(tuning);

  useEffect(() => setTuning(settings.defaultTuning), [settings.defaultTuning]);
  useEffect(() => setDone(new Set()), [tuning]);

  const stop = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    ctxRef.current?.close().catch(() => {});
    streamRef.current = null;
    ctxRef.current = null;
    setRunning(false);
    setReading(null);
  };

  useEffect(() => stop, []);

  const stateRef = useRef({ strings, a4, chromatic, target });
  stateRef.current = { strings, a4, chromatic, target };

  const start = async () => {
    setErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 55;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 4096;
      src.connect(hp).connect(analyser);
      streamRef.current = stream;
      ctxRef.current = ctx;
      setRunning(true);
      const buf = new Float32Array(analyser.fftSize);
      const history: number[] = [];
      let inTuneSince = 0;
      let silent = 0;
      const tick = () => {
        if (ctxRef.current !== ctx) return;
        analyser.getFloatTimeDomainData(buf);
        const r = detectPitch(buf, ctx.sampleRate);
        const { strings: st, a4: ref, chromatic: chrom, target: tgt } = stateRef.current;
        if (r && r.clarity > 0.85) {
          silent = 0;
          history.push(r.freq);
          if (history.length > 5) history.shift();
          const f = [...history].sort((a, b) => a - b)[Math.floor(history.length / 2)];
          const m = freqToMidi(f, ref);
          let targetMidi: number;
          let idx = -1;
          if (chrom) targetMidi = Math.round(m);
          else if (tgt !== null) {
            idx = tgt;
            targetMidi = st[tgt];
          } else {
            idx = st.reduce((best, s, i) => (Math.abs(s - m) < Math.abs(st[best] - m) ? i : best), 0);
            targetMidi = st[idx];
          }
          // Way off any string (e.g. tuning from scratch): show the actual note instead
          if (idx >= 0 && tgt === null && Math.abs(m - targetMidi) > 1) {
            targetMidi = Math.round(m);
            idx = -1;
          }
          const cents = (m - targetMidi) * 100;
          setReading({ freq: f, midi: targetMidi, cents, name: midiToNote(targetMidi) });
          if (idx >= 0 && Math.abs(cents) <= 3) {
            if (!inTuneSince) inTuneSince = performance.now();
            else if (performance.now() - inTuneSince > 700) setDone((d) => (d.has(idx) ? d : new Set(d).add(idx)));
          } else inTuneSince = 0;
        } else if (++silent > 40) {
          history.length = 0;
          setReading(null);
        }
        requestAnimationFrame(tick);
      };
      tick();
    } catch (e) {
      setErr(e instanceof Error && e.name === 'NotAllowedError' ? 'Microphone access was denied. Allow it in your browser settings to use the tuner.' : 'Could not start the microphone.');
    }
  };

  const playRef = (midi: number) => {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = midiToFreq(midi, a4);
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 2);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 2.1);
    o.onended = () => ctx.close();
  };

  const preset = TUNINGS.find((t) => normalizeTuning(t.notes) === normalizeTuning(tuning));
  const cents = reading?.cents ?? 0;
  const inTune = reading && Math.abs(cents) <= 3;

  return (
    <div className="page tuner">
      <h1 style={{ textAlign: 'left' }}>Tuner</h1>
      <div className="row" style={{ justifyContent: 'center' }}>
        <select value={preset ? preset.notes : tuning} onChange={(e) => setTuning(e.target.value)} style={{ maxWidth: 260 }} aria-label="Tuning">
          {TUNINGS.map((t) => (
            <option key={t.name} value={t.notes}>
              {t.name}
            </option>
          ))}
          {!preset && <option value={tuning}>Custom: {tuning}</option>}
        </select>
        <button className={'btn' + (chromatic ? ' on' : '')} onClick={() => setChromatic(!chromatic)}>
          Chromatic
        </button>
      </div>

      <div style={{ marginTop: 16 }}>
        <div className={'note' + (inTune ? ' in' : '')}>{reading ? (chromatic ? pcToName(reading.midi % 12, false) : reading.name.replace(/-?\d+$/, '')) : '–'}</div>
        <Needle cents={cents} active={!!reading} />
        <div className="cents">{reading ? `${cents > 0 ? '+' : ''}${cents.toFixed(0)} cents` : running ? 'Play a string…' : ' '}</div>
        <div className="freq">{reading ? `${reading.freq.toFixed(1)} Hz → ${midiToFreq(reading.midi, a4).toFixed(1)} Hz` : ' '}</div>
        {reading && !inTune && <div className="small muted">{cents < 0 ? 'Tune up ↑' : 'Tune down ↓'}</div>}
      </div>

      {!chromatic && (
        <div className="strings" role="group" aria-label="Strings">
          {strings.map((m, i) => (
            <button
              key={i}
              className={(target === i ? 'target ' : '') + (done.has(i) ? 'done' : '')}
              onClick={() => {
                setTarget(target === i ? null : i);
                playRef(m);
              }}
              title={`${midiToNote(m)}: tap to lock and hear it`}
            >
              {pcToName(m % 12, tuning.includes('b'))}
            </button>
          ))}
        </div>
      )}
      <p className="muted small">{target === null ? 'Auto-detects the nearest string. Tap a string to lock it and hear a reference tone.' : 'Locked to one string. Tap it again for auto.'}</p>

      <div className="row" style={{ justifyContent: 'center', marginTop: 8 }}>
        {running ? (
          <button className="btn" onClick={stop}>
            Stop
          </button>
        ) : (
          <button className="btn primary" onClick={start}>
            <Icon name="mic" /> Start tuner
          </button>
        )}
      </div>
      {err && <div className="notice warn" style={{ marginTop: 12, textAlign: 'left' }}>{err}</div>}

      <div className="row" style={{ justifyContent: 'center', marginTop: 20 }}>
        <label className="small muted">
          A4 ={' '}
          <input type="number" min={415} max={466} value={a4} onChange={(e) => setA4(parseFloat(e.target.value) || 440)} style={{ width: 80, display: 'inline-block' }} /> Hz
        </label>
        <button className="btn ghost small" onClick={() => saveSetting('defaultTuning', tuning)}>
          Make default
        </button>
      </div>
    </div>
  );
}
