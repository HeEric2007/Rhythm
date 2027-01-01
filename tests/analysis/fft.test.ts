import { expect, test } from 'vitest';
import { RealFFT } from '../../src/analysis/fft.ts';
import { createRng, resample } from '../../src/analysis/util.ts';

test('matches a direct Fourier transform', () => {
  for (const n of [4, 8, 64, 256]) {
    const rng = createRng(n);
    const x = Float32Array.from({ length: n }, () => rng() * 2 - 1);
    const out = new Float32Array(n / 2 + 1);
    new RealFFT(n).power(x.slice(), out);
    for (let k = 0; k <= n / 2; k++) {
      let re = 0, im = 0;
      for (let i = 0; i < n; i++) {
        re += x[i] * Math.cos((2 * Math.PI * k * i) / n);
        im -= x[i] * Math.sin((2 * Math.PI * k * i) / n);
      }
      expect(Math.abs(out[k] - (re * re + im * im))).toBeLessThan(1e-3);
    }
  }
});

test('can be undone', () => {
  for (const n of [4, 8, 64, 1024]) {
    const rng = createRng(n), fft = new RealFFT(n);
    const x = Float32Array.from({ length: n }, () => rng() * 2 - 1), y = x.slice();
    fft.forward(y);
    fft.inverse(y);
    for (let i = 0; i < n; i++) expect(Math.abs(y[i] - x[i])).toBeLessThan(1e-5);
  }
});

test('rejects sizes that are not a power of two', () => {
  expect(() => new RealFFT(1000)).toThrow();
});

test('resampling keeps a tone and removes what would alias', () => {
  const tone = (hz: number) => Float32Array.from({ length: 48000 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / 48000));
  const rms = (x: Float32Array) => Math.sqrt(x.slice(500, -500).reduce((s, v) => s + v * v, 0) / (x.length - 1000));
  const kept = resample(tone(1000), 48000, 22050);
  expect(kept.length).toBe(22050);
  expect(rms(kept)).toBeCloseTo(Math.SQRT1_2, 2);
  expect(rms(resample(tone(15000), 48000, 22050))).toBeLessThan(0.01);
});
