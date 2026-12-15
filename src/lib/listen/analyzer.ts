// Streaming chord analysis: feed raw mono samples, get a live chord and, at the end, a timed chord list.
import { FFT } from './fft';
import { NO_CHORD, STATES, estimateKey, keyName, labelName, scoreFrame, viterbi } from './chords';
import { keyPrefersFlats } from '../music';

export interface TimedChord {
  /** Start time in seconds. */
  t: number;
  chord: string;
}

export interface ListenResult {
  chords: TimedChord[];
  /** Duration in seconds. */
  duration: number;
  key: string;
  /** Estimated tempo, or null when no steady beat was found. */
  bpm: number | null;
  /** Time of the first beat (seconds), for laying out bars. */
  beatOffset: number;
}

interface Bin {
  k: number;
  pc: number;
  w: number;
}

const A4 = 440;
const SHARPNESS = 30;

function midiOf(f: number) {
  return 69 + 12 * Math.log2(f / A4);
}

export class ChordAnalyzer {
  readonly sampleRate: number;
  readonly fftSize: number;
  readonly hop: number;
  private fft: FFT;
  /** Short FFT for onsets (the long one smears them in time). */
  private onsetFft: FFT;
  private onsetMag: Float32Array;
  private ring: Float32Array;
  private ringPos = 0;
  private filled = 0;
  private sinceHop = 0;
  private frameBuf: Float32Array;
  private mag: Float32Array;
  private prevLogMag: Float32Array;
  private trebleBins: Bin[] = [];
  private bassBins: Bin[] = [];
  private ema = new Float32Array(12);
  private emaBass = new Float32Array(12);
  private liveScores = new Float32Array(STATES.length + 1);
  private liveState = NO_CHORD;
  private candidate = NO_CHORD;
  private candidateCount = 0;
  /** Running loudness estimate, to tell music from room noise. */
  private level = 0;
  private peakLevel = 0;

  // Per-frame features kept for the final pass (small: ~25 floats per frame)
  readonly chroma: Float32Array[] = [];
  readonly bass: Float32Array[] = [];
  readonly rms: number[] = [];
  readonly flux: number[] = [];

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    // ~0.35 s window gives enough resolution to separate low notes; hop ~21 ms.
    this.fftSize = sampleRate > 30000 ? 16384 : 8192;
    this.hop = this.fftSize / 16;
    this.fft = new FFT(this.fftSize);
    this.ring = new Float32Array(this.fftSize);
    this.frameBuf = new Float32Array(this.fftSize);
    this.mag = new Float32Array(this.fftSize / 2);
    this.onsetFft = new FFT(this.fftSize / 8);
    this.onsetMag = new Float32Array(this.fftSize / 16);
    this.prevLogMag = new Float32Array(this.fftSize / 16);
    const binHz = sampleRate / this.fftSize;
    for (let k = 1; k < this.fftSize / 2; k++) {
      const f = k * binHz;
      if (f < 38 || f > 2100) continue;
      const m = midiOf(f);
      const near = Math.round(m);
      const dev = Math.abs(m - near);
      // Bins between two semitones are ambiguous: give them little weight.
      const w = Math.cos(Math.min(dev, 0.5) * Math.PI) ** 2;
      if (w < 0.1) continue;
      const pc = ((near % 12) + 12) % 12;
      if (f >= 80) this.trebleBins.push({ k, pc, w: w * (f > 1000 ? 0.6 : 1) });
      if (f <= 260) this.bassBins.push({ k, pc, w });
    }
  }

  get frameRate() {
    return this.sampleRate / this.hop;
  }

  get frames() {
    return this.chroma.length;
  }

  /** Current input level 0..1 (for a meter). */
  get inputLevel() {
    return Math.min(1, this.level * 8);
  }

  /** The chord shown live (smoothed), or null for none yet / silence. */
  get live(): string | null {
    return this.liveState === NO_CHORD ? null : labelName(this.liveState);
  }

  push(samples: Float32Array) {
    for (let i = 0; i < samples.length; i++) {
      this.ring[this.ringPos] = samples[i];
      this.ringPos = (this.ringPos + 1) % this.fftSize;
      if (this.filled < this.fftSize) this.filled++;
      if (++this.sinceHop >= this.hop) {
        this.sinceHop = 0;
        if (this.filled >= this.fftSize / 2) this.analyzeFrame();
      }
    }
  }

  private analyzeFrame() {
    const n = this.fftSize;
    const buf = this.frameBuf;
    for (let i = 0; i < n; i++) buf[i] = this.ring[(this.ringPos + i) % n];
    // Loudness over the newest hop only (responsive meter)
    let e = 0;
    for (let i = n - this.hop; i < n; i++) e += buf[i] * buf[i];
    const rms = Math.sqrt(e / this.hop);
    this.level = this.level * 0.7 + rms * 0.3;
    this.peakLevel = Math.max(this.peakLevel * 0.9995, rms);

    this.fft.magnitudes(buf, this.mag);
    const mag = this.mag;

    // Spectral flux (onset strength) on log magnitudes of the newest samples, 30 Hz–5 kHz
    const on = this.onsetFft.n;
    this.onsetFft.magnitudes(buf.subarray(n - on), this.onsetMag);
    const obinHz = this.sampleRate / on;
    let flux = 0;
    const k1 = Math.min(this.onsetMag.length - 1, Math.floor(5000 / obinHz));
    for (let k = Math.ceil(30 / obinHz); k <= k1; k++) {
      const l = Math.log1p(this.onsetMag[k] * 10);
      const d = l - this.prevLogMag[k];
      if (d > 0) flux += d;
      this.prevLogMag[k] = l;
    }

    // Peak picking with a local-mean threshold keeps tonal peaks and drops noise/percussion
    const chroma = new Float32Array(12);
    const bass = new Float32Array(12);
    let maxMag = 0;
    for (const b of this.trebleBins) maxMag = Math.max(maxMag, mag[b.k]);
    for (const b of this.bassBins) maxMag = Math.max(maxMag, mag[b.k]);
    const floor = maxMag * 0.01;
    const isPeak = (k: number) => {
      const v = mag[k];
      if (v < floor || v < mag[k - 1] || v < mag[k + 1]) return false;
      let s = 0;
      for (let j = -12; j <= 12; j++) s += mag[k + j] ?? 0;
      return v > (s / 25) * 1.6;
    };
    for (const b of this.trebleBins) if (isPeak(b.k)) chroma[b.pc] += b.w * Math.sqrt(mag[b.k]);
    for (const b of this.bassBins) if (isPeak(b.k)) bass[b.pc] += b.w * Math.sqrt(mag[b.k]);

    this.chroma.push(chroma);
    this.bass.push(bass);
    this.rms.push(rms);
    this.flux.push(flux);

    // Live: smooth over ~0.4 s, then require the new chord to hold for ~0.25 s before showing it
    const a = 1 - Math.exp(-1 / (0.4 * this.frameRate));
    let cs = 0;
    for (let i = 0; i < 12; i++) cs += chroma[i];
    for (let i = 0; i < 12; i++) {
      this.ema[i] = this.ema[i] * (1 - a) + (cs ? chroma[i] / cs : 0) * a;
      this.emaBass[i] = this.emaBass[i] * (1 - a) + bass[i] * a;
    }
    const silent = this.level < Math.max(0.002, this.peakLevel * 0.03);
    scoreFrame(this.ema, this.emaBass, this.liveScores, silent);
    let best = 0;
    for (let s = 1; s < this.liveScores.length; s++) if (this.liveScores[s] > this.liveScores[best]) best = s;
    if (best === this.liveState) this.candidateCount = 0;
    else if (best === this.candidate) {
      if (++this.candidateCount >= Math.round(0.25 * this.frameRate)) {
        this.liveState = best;
        this.candidateCount = 0;
      }
    } else {
      this.candidate = best;
      this.candidateCount = 1;
    }
  }

  /** Full analysis of everything heard so far. */
  finish(): ListenResult {
    const T = this.frames;
    const fr = this.frameRate;
    const duration = T / fr;
    if (T < 5) return { chords: [], duration, key: '', bpm: null, beatOffset: 0 };

    // Silence threshold relative to the loudest part of the recording
    const sortedRms = [...this.rms].sort((x, y) => x - y);
    const loud = sortedRms[Math.floor(T * 0.95)] || 0;
    const silentThr = Math.max(0.0015, loud * 0.06);

    // Average features over ~0.2 s windows before scoring (steadier, cheaper)
    const half = Math.max(1, Math.round(0.1 * fr));
    const scores: Float32Array[] = [];
    const c = new Float32Array(12);
    const b = new Float32Array(12);
    for (let t = 0; t < T; t++) {
      c.fill(0);
      b.fill(0);
      let r = 0;
      for (let u = Math.max(0, t - half); u <= Math.min(T - 1, t + half); u++) {
        let s = 0;
        for (let i = 0; i < 12; i++) s += this.chroma[u][i];
        for (let i = 0; i < 12; i++) {
          c[i] += s ? this.chroma[u][i] / s : 0;
          b[i] += this.bass[u][i];
        }
        r = Math.max(r, this.rms[u]);
      }
      const out = new Float32Array(STATES.length + 1);
      scoreFrame(c, b, out, r < silentThr);
      scores.push(out);
    }
    // A change must be backed by roughly 0.4 s of clearly better matches
    const path = viterbi(scores, SHARPNESS * 0.1 * 0.4 * fr, SHARPNESS);

    // Segments, with very short ones merged into the previous chord
    type Seg = { state: number; start: number; end: number };
    let segs: Seg[] = [];
    for (let t = 0; t < T; t++) {
      const last = segs[segs.length - 1];
      if (last && last.state === path[t]) last.end = t + 1;
      else segs.push({ state: path[t], start: t, end: t + 1 });
    }
    const minLen = Math.round(0.35 * fr);
    segs = segs.reduce<Seg[]>((acc, s) => {
      const prev = acc[acc.length - 1];
      if (prev && (s.end - s.start < minLen || prev.state === s.state)) prev.end = s.end;
      else acc.push({ ...s });
      return acc;
    }, []);
    // Merging can create neighbours with the same chord
    segs = segs.reduce<Seg[]>((acc, s) => {
      const prev = acc[acc.length - 1];
      if (prev && prev.state === s.state) prev.end = s.end;
      else acc.push(s);
      return acc;
    }, []);

    const key = estimateKey(segs.map((s) => ({ state: s.state, dur: s.end - s.start })));
    const kName = key ? keyName(key) : '';
    const flats = kName ? keyPrefersFlats(kName) === true : false;

    const chords: TimedChord[] = segs.map((s) => {
      let bassPc: number | null = null;
      if (s.state !== NO_CHORD) {
        // Slash chord when the bass sits steadily on another chord tone
        const sum = new Float32Array(12);
        for (let t = s.start; t < s.end; t++) for (let i = 0; i < 12; i++) sum[i] += this.bass[t][i];
        let bp = 0;
        for (let i = 1; i < 12; i++) if (sum[i] > sum[bp]) bp = i;
        const st = STATES[s.state];
        const tones = [0, 4, 7, 3, 10, 11].map((iv) => (st.rootPc + iv) % 12);
        const total = sum.reduce((x, y) => x + y, 0);
        if (bp !== st.rootPc && total > 0 && sum[bp] > 2.2 * sum[st.rootPc] && sum[bp] / total > 0.35 && tones.includes(bp)) bassPc = bp;
      }
      return { t: Math.round((s.start / fr) * 100) / 100, chord: labelName(s.state, flats, bassPc) };
    });

    const tempo = estimateTempo(this.flux, fr);
    // Frame times are window centres; onset frames lag by the gap between the two windows' centres
    const onsetDelay = (this.fftSize / 2 - this.onsetFft.n / 2) / this.sampleRate;
    const beatOffset = tempo ? (tempo.offset + onsetDelay) % (60 / tempo.bpm) : 0;
    return { chords, duration, key: kName, bpm: tempo?.bpm ?? null, beatOffset };
  }
}

/** Tempo from the onset-strength envelope by autocorrelation (60–180 bpm, biased toward ~110). */
export function estimateTempo(flux: number[], fr: number): { bpm: number; offset: number } | null {
  const T = flux.length;
  if (T < fr * 6) return null;
  // Subtract a moving average so only the "kicks" remain
  const w = Math.round(fr * 0.5);
  const o = new Float64Array(T);
  let acc = 0;
  for (let t = 0; t < T; t++) {
    acc += flux[t];
    if (t >= w) acc -= flux[t - w];
    o[t] = Math.max(0, flux[t] - acc / Math.min(t + 1, w));
  }
  const minLag = Math.floor((60 / 180) * fr);
  const maxLag = Math.ceil((60 / 60) * fr);
  const ac = new Float64Array(maxLag + 2);
  let e0 = 0;
  for (let t = 0; t < T; t++) e0 += o[t] * o[t];
  if (!e0) return null;
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let s = 0;
    for (let t = lag; t < T; t++) s += o[t] * o[t - lag];
    ac[lag] = s / e0;
  }
  let bestLag = -1;
  let bestScore = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (!(ac[lag] >= ac[lag - 1] && ac[lag] >= ac[lag + 1])) continue;
    const bpm = (60 * fr) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 110) / 0.6) ** 2);
    // Reward periods whose double also lines up (steady meter)
    const dbl = 2 * lag < ac.length ? ac[2 * lag] : 0;
    const score = (ac[lag] + 0.5 * dbl) * prior;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  if (bestLag < 0 || ac[bestLag] < 0.08) return null;
  const a = ac[bestLag - 1];
  const b = ac[bestLag];
  const c = ac[bestLag + 1];
  const d = a - 2 * b + c;
  const lag = d ? bestLag + (a - c) / (2 * d) : bestLag;
  // Beat phase: the offset whose beat grid collects the most onset energy
  let bestOff = 0;
  let bestSum = -1;
  for (let off = 0; off < Math.ceil(lag); off++) {
    let s = 0;
    for (let t = off; t < T; t += lag) s += o[Math.round(t)] ?? 0;
    if (s > bestSum) {
      bestSum = s;
      bestOff = off;
    }
  }
  return { bpm: Math.round((60 * fr) / lag), offset: bestOff / fr };
}
