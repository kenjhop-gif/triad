import { describe, expect, it } from 'vitest';
import { pluckString } from './guitar';
import { detectPitch } from './pitch';

function fakeCtx(sr: number) {
  return { sampleRate: sr, createBuffer: (_c: number, len: number) => { const d = new Float32Array(len); return { getChannelData: () => d }; } } as unknown as BaseAudioContext;
}

describe('demo guitar', () => {
  it.each([110, 196, 329.63])('plucks in tune at %f Hz and dies away', (f) => {
    const sr = 44100;
    const d = pluckString(fakeCtx(sr), f, 3, 0.7).getChannelData(0);
    const win = d.slice(sr * 0.2, sr * 0.2 + 4096);
    const r = detectPitch(win, sr);
    expect(r).not.toBeNull();
    expect(Math.abs(1200 * Math.log2(r!.freq / f))).toBeLessThan(15);
    const rms = (a: Float32Array) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
    expect(rms(d.slice(sr * 2, sr * 2 + 4096))).toBeLessThan(rms(win) * 0.5);
    expect(d.every(Number.isFinite)).toBe(true);
  });
});
