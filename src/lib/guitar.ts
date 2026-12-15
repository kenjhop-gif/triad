// Demo playback for acoustic mode: a plucked-string (Karplus–Strong) acoustic guitar, strumming a pattern.
import { parseTuning } from './music';
import { voicingsFor } from './voicings';
import type { StrumPattern } from './acoustic';

export interface PlayStep {
  /** Shape to play (as fingered, with the capo on). */
  shape: string;
  /** Bars this chord lasts. */
  bars: number;
  /** Index into the list of steps the UI shows (for highlighting). */
  index: number;
}

let noiseSeed = 12345;
function noise() {
  noiseSeed = (noiseSeed * 1103515245 + 12345) & 0x7fffffff;
  return noiseSeed / 0x3fffffff - 1;
}

/** Render one plucked string into a new buffer. */
export function pluckString(ctx: BaseAudioContext, freq: number, dur: number, bright: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * dur);
  const buf = ctx.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);
  const period = sr / freq;
  const n = Math.max(2, Math.floor(period));
  const frac = period - n; // fractional delay keeps it in tune
  const line = new Float32Array(n + 1);
  // Excitation: filtered noise, brighter for harder strums
  let lp = 0;
  for (let i = 0; i <= n; i++) {
    lp += bright * (noise() - lp);
    line[i] = lp;
  }
  // Half-life in seconds: lower strings ring longer
  const decay = Math.pow(0.5, 1 / (freq * Math.max(0.35, 1.5 - freq / 700))); // applied once per period
  let idx = 0;
  let prev = 0;
  for (let i = 0; i < len; i++) {
    const a = line[idx];
    const b = line[(idx + 1) % (n + 1)];
    const v = a + (b - a) * (1 - frac);
    out[i] = v;
    const nv = decay * 0.5 * (v + prev);
    prev = v;
    line[idx] = nv;
    idx = (idx + 1) % (n + 1);
  }
  // Short fade-out to avoid clicks
  const fade = Math.min(len, Math.floor(sr * 0.02));
  for (let i = 0; i < fade; i++) out[len - 1 - i] *= i / fade;
  return buf;
}

/** Recorded steel-string guitar notes (FatBoy soundfont, CC BY-SA 3.0), one every two semitones from E2 to D6. */
export const SAMPLE_NOTES = Array.from({ length: 24 }, (_, i) => 40 + i * 2);
const SAMPLE_GAIN = 3.2; // the samples peak around 0.09

let samplesPromise: Promise<Map<number, AudioBuffer> | null> | null = null;

/** Load and decode the guitar samples once per app session (the service worker caches the files for offline). */
function loadSamples(ctx: BaseAudioContext): Promise<Map<number, AudioBuffer> | null> {
  if (!samplesPromise) {
    const base = import.meta.env.BASE_URL ?? './';
    samplesPromise = Promise.all(
      SAMPLE_NOTES.map(async (m) => {
        const res = await fetch(`${base}guitar/${m}.mp3`);
        if (!res.ok) throw new Error(`guitar sample ${m}: ${res.status}`);
        return [m, await ctx.decodeAudioData(await res.arrayBuffer())] as const;
      }),
    )
      .then((pairs) => new Map(pairs))
      .catch(() => {
        samplesPromise = null; // try again next time (e.g. once back online)
        return null;
      });
  }
  return samplesPromise;
}

export type GuitarSound = 'sampled' | 'synth';

export class GuitarPlayer {
  private samples: Map<number, AudioBuffer> | null = null;
  /** Which sound is in use: the recorded guitar, or the generated fallback. */
  sound: GuitarSound = 'synth';
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private body: BiquadFilterNode | null = null;
  private highCut: BiquadFilterNode | null = null;
  private cache = new Map<string, AudioBuffer>();
  private timer = 0;
  private playing = new Set<AudioBufferSourceNode>();
  private tuning: number[];
  private tuningNotes: string;
  onStep: ((index: number) => void) | null = null;
  onEnd: (() => void) | null = null;

  constructor(tuningNotes: string) {
    this.tuningNotes = tuningNotes;
    this.tuning = parseTuning(tuningNotes);
  }

  private ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      // A gentle resonance around 200 Hz and a high cut make it sound less "synth"
      this.body = this.ctx.createBiquadFilter();
      this.body.type = 'peaking';
      this.body.frequency.value = 210;
      this.body.Q.value = 1.2;
      this.body.gain.value = 5;
      const hc = this.ctx.createBiquadFilter();
      hc.type = 'lowpass';
      hc.frequency.value = 5200;
      this.highCut = hc;
      // Keeps full strums from clipping
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.ratio.value = 4;
      this.body.connect(hc).connect(this.master).connect(comp).connect(this.ctx.destination);
    }
    return this.ctx;
  }

  /** Load the recorded guitar; falls back to the generated sound if it can't be loaded. */
  async prepare(): Promise<GuitarSound> {
    const ctx = this.ensure();
    if (!this.samples) this.samples = await loadSamples(ctx);
    this.sound = this.samples ? 'sampled' : 'synth';
    // The recordings already sound like a guitar body; only the generated sound needs colouring
    if (this.body && this.highCut) {
      this.body.gain.value = this.samples ? 0 : 5;
      this.highCut.frequency.value = this.samples ? 16000 : 5200;
    }
    return this.sound;
  }

  private note(midi: number, bright: number): AudioBuffer {
    const key = `${midi}:${bright}`;
    let b = this.cache.get(key);
    if (!b) {
      b = pluckString(this.ctx!, 440 * Math.pow(2, (midi - 69) / 12), 3.2, bright);
      this.cache.set(key, b);
    }
    return b;
  }

  /** MIDI notes for a shape (low string first), with the capo applied. */
  notesFor(shape: string, capo: number): number[] {
    const v = voicingsFor(shape, this.tuningNotes, 1)[0];
    if (!v) return [];
    return v.frets.map((f, i) => (f < 0 ? -1 : this.tuning[i] + f + capo));
  }

  private play(midi: number, at: number, gain: number, bright: number, cutAt: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    if (this.samples) {
      // Nearest recorded note, re-pitched by at most a semitone
      const near = Math.max(SAMPLE_NOTES[0], Math.min(SAMPLE_NOTES[SAMPLE_NOTES.length - 1], 40 + Math.round((midi - 40) / 2) * 2));
      src.buffer = this.samples.get(near)!;
      src.playbackRate.value = Math.pow(2, (midi - near) / 12);
      gain *= SAMPLE_GAIN * (0.75 + 0.25 * bright);
    } else src.buffer = this.note(midi, bright);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, at);
    // Damp the string when the next strum comes (as a real string would be re-struck)
    g.gain.setTargetAtTime(0, cutAt, 0.03);
    src.connect(g).connect(this.body!);
    src.start(at);
    src.stop(cutAt + 0.3);
    this.playing.add(src);
    src.onended = () => this.playing.delete(src);
  }

  /** Notes a picking token asks for: B bass, A alternate bass, 1–4 treble strings from the top. */
  static pickNotes(token: string, sounding: number[]): number[] {
    const out: number[] = [];
    for (const ch of token) {
      let n: number | undefined;
      if (ch === 'B') n = sounding[0];
      else if (ch === 'A') n = sounding[Math.min(1, sounding.length - 1)];
      else if (ch >= '1' && ch <= '4') n = sounding[Math.max(0, sounding.length - Number(ch))];
      if (n !== undefined && !out.includes(n)) out.push(n);
    }
    return out;
  }

  /** One pattern slot: a strum (down/up/muted chop) or picked strings. */
  private slot(sym: string, notes: number[], at: number, until: number, accent: boolean) {
    const sounding = notes.filter((n) => n >= 0);
    if (!sounding.length || sym === '-') return;
    if (sym === 'D' || sym === 'U' || sym === 'x') {
      const down = sym !== 'U';
      const order = down ? sounding : [...sounding].reverse().slice(0, 4); // up-strums catch the treble strings
      const spread = down ? 0.012 : 0.009;
      const gain = (sym === 'x' ? 0.25 : down ? 0.32 : 0.22) * (accent ? 1.25 : 1);
      const end = sym === 'x' ? at + 0.06 : until;
      order.forEach((n, i) => this.play(n, at + i * spread, gain, down ? 0.75 : 0.55, end));
      return;
    }
    // Picked notes ring on (as fingerpicked strings do); bass a little stronger
    for (const n of GuitarPlayer.pickNotes(sym, sounding)) {
      const bass = n === sounding[0] || n === sounding[1];
      this.play(n, at, (bass ? 0.5 : 0.4) * (accent ? 1.1 : 1), bass ? 0.5 : 0.45, until + 1.2);
    }
  }

  /**
   * Play the steps with a strum pattern. Returns once scheduling has started; `onStep` reports progress.
   * Scheduling runs a little ahead in small chunks so tempo changes and stop are responsive.
   */
  start(steps: PlayStep[], pattern: StrumPattern, bpm: () => number, capo: number, loop: boolean) {
    this.stop();
    if (!steps.length) return;
    const ctx = this.ensure();
    if (ctx.state === 'suspended') ctx.resume();
    const slotsPerBar = pattern.beats * pattern.sub;
    const cycle = pattern.slots.length; // a pattern may span more than one bar
    // Flatten into slots; the pattern keeps running across chord changes
    const seq: { step: number; slot: number; first: boolean }[] = [];
    let n = 0;
    steps.forEach((s, si) => {
      for (let b = 0; b < s.bars; b++) for (let k = 0; k < slotsPerBar; k++) seq.push({ step: si, slot: n++ % cycle, first: b === 0 && k === 0 });
    });
    const notes = steps.map((s) => this.notesFor(s.shape, capo));
    let i = 0;
    let t = ctx.currentTime + 0.12;
    const tick = () => {
      const c = this.ctx;
      if (!c) return;
      while (t < c.currentTime + 0.25) {
        if (i >= seq.length) {
          if (!loop) {
            const endIn = Math.max(0, (t - c.currentTime) * 1000) + 600;
            this.timer = window.setTimeout(() => {
              this.timer = 0;
              this.onEnd?.();
            }, endIn);
            return;
          }
          i = 0;
        }
        const s = seq[i];
        // Slot length: beats are split into `sub` slots
        const slotDur = 60 / bpm() / pattern.sub;
        const sym = pattern.slots[s.slot];
        // Let the chord ring until the next sounding slot
        let gapSlots = 1;
        while (gapSlots < cycle && pattern.slots[(s.slot + gapSlots) % cycle] === '-') gapSlots++;
        // Accent the strong beats (1 and 3 in 4/4, 1 in 3/4 and 6/8)
        const strong = pattern.beats === 4 ? pattern.sub * 2 : slotsPerBar;
        this.slot(sym, notes[s.step], t, t + gapSlots * slotDur, s.slot % strong === 0);
        if (s.first) {
          const when = t;
          const idx = steps[s.step].index;
          window.setTimeout(() => this.onStep?.(idx), Math.max(0, (when - c.currentTime) * 1000));
        }
        t += slotDur;
        i++;
      }
      this.timer = window.setTimeout(tick, 50);
    };
    tick();
  }

  /** Strum a chord once (for previews). */
  strum(shape: string, capo: number) {
    const ctx = this.ensure();
    if (ctx.state === 'suspended') ctx.resume();
    this.slot('D', this.notesFor(shape, capo), ctx.currentTime + 0.02, ctx.currentTime + 2.5, true);
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = 0;
    const now = this.ctx?.currentTime ?? 0;
    for (const s of this.playing) {
      try {
        s.stop(now + 0.05);
      } catch {
        /* already stopped */
      }
    }
    this.playing.clear();
  }

  close() {
    this.stop();
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
