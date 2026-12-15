// Microphone capture: raw mono samples to a callback, plus an optional recording of the audio.

export interface Capture {
  sampleRate: number;
  stop: () => Promise<Blob | null>;
}

const WORKLET = `
class TapProcessor extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(2048); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf); this.buf = new Float32Array(2048); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('triad-tap', TapProcessor);
`;

function pickMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported?.(m));
}

export async function startCapture(onSamples: (s: Float32Array) => void, record: boolean): Promise<Capture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
  });
  const ctx = new AudioContext();
  if (ctx.state === 'suspended') await ctx.resume();
  const src = ctx.createMediaStreamSource(stream);
  // Keep the graph alive without making any sound
  const mute = ctx.createGain();
  mute.gain.value = 0;
  mute.connect(ctx.destination);

  let node: AudioNode;
  try {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const w = new AudioWorkletNode(ctx, 'triad-tap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
    w.port.onmessage = (e) => onSamples(e.data as Float32Array);
    node = w;
  } catch {
    // Older browsers: ScriptProcessor fallback
    const sp = ctx.createScriptProcessor(2048, 1, 1);
    sp.onaudioprocess = (e) => onSamples(new Float32Array(e.inputBuffer.getChannelData(0)));
    node = sp;
  }
  src.connect(node).connect(mute);

  let recorder: MediaRecorder | null = null;
  const parts: Blob[] = [];
  if (record) {
    try {
      const mimeType = pickMime();
      recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 64000 } : undefined);
      recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
      recorder.start(1000);
    } catch {
      recorder = null;
    }
  }

  return {
    sampleRate: ctx.sampleRate,
    stop: async () => {
      let blob: Blob | null = null;
      if (recorder && recorder.state !== 'inactive') {
        const r = recorder;
        await new Promise<void>((res) => {
          r.onstop = () => res();
          r.stop();
        });
        blob = parts.length ? new Blob(parts, { type: r.mimeType || parts[0].type }) : null;
      }
      stream.getTracks().forEach((t) => t.stop());
      node.disconnect();
      await ctx.close().catch(() => {});
      return blob;
    },
  };
}

/** Decode an audio file to mono samples (for listening to a recording instead of the mic). */
export async function decodeFile(file: Blob): Promise<{ samples: Float32Array; sampleRate: number }> {
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const n = buf.length;
    const out = new Float32Array(n);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) out[i] += d[i] / buf.numberOfChannels;
    }
    return { samples: out, sampleRate: buf.sampleRate };
  } finally {
    ctx.close().catch(() => {});
  }
}

/** Keep the screen on while listening (ignored where unsupported). */
export async function keepAwake(): Promise<() => void> {
  try {
    const lock = await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen');
    return () => void lock?.release().catch(() => {});
  } catch {
    return () => {};
  }
}
