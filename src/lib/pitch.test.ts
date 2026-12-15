import { it, expect } from 'vitest';
import { detectPitch } from './pitch';
it('detects guitar-ish tones', () => {
  for (const f of [82.41, 110, 146.83, 196, 246.94, 329.63]) {
    const sr = 44100;
    const buf = new Float32Array(4096);
    for (let i = 0; i < buf.length; i++) {
      const t = i / sr;
      buf[i] = 0.5 * Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t) + 0.15 * Math.sin(6 * Math.PI * f * t);
    }
    const r = detectPitch(buf, sr)!;
    expect(Math.abs(1200 * Math.log2(r.freq / f))).toBeLessThan(3);
  }
});
