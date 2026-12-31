import { expect, test } from 'vitest';
import { detectOnsets, extractFeatures } from '../../src/analysis/onsets.ts';
import { createRng } from '../../src/analysis/util.ts';
import { SR, click, kick, noise, tone } from './synth.ts';

const listen = (x: Float32Array) => detectOnsets(x, extractFeatures(x));

function scattered(seed: number, hit: (out: Float32Array, t: number) => void, floor = 0) {
  const rng = createRng(seed);
  const x = new Float32Array(SR * 30);
  const times: number[] = [];
  for (let t = 0.31; t < 29; t += 0.3 + rng() * 0.25) {
    times.push(t);
    hit(x, t);
  }
  if (floor) for (let i = 0; i < x.length; i++) x[i] += floor * (rng() * 2 - 1);
  return { x, times };
}

function errors(x: Float32Array, times: number[]): number[] {
  const found = listen(x);
  return times.map((t) => found.reduce((e, o) => (Math.abs(o.time - t) < Math.abs(e) ? o.time - t : e), 9) * 1000);
}

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const rng = createRng(5);

test.each([
  ['clicks', (o: Float32Array, t: number) => click(o, t), 0],
  ['clicks over noise', (o: Float32Array, t: number) => click(o, t), 0.003],
  ['kicks', (o: Float32Array, t: number) => kick(o, t), 0],
  ['snares', (o: Float32Array, t: number) => noise(o, t, 0.3, 0.04, rng), 0.003],
  ['tones', (o: Float32Array, t: number) => tone(o, t, 0.2, 67), 0],
] as const)('%s are timed within 3 ms on average', (_name, hit, floor) => {
  const { x, times } = scattered(11, hit, floor);
  const e = errors(x, times);
  expect(Math.abs(mean(e))).toBeLessThan(3);
  expect(Math.max(...e.map(Math.abs))).toBeLessThan(8);
});

test('different sounds share one timing, without a common bias', () => {
  const middle = (hit: (out: Float32Array, t: number) => void) => {
    const { x, times } = scattered(21, hit, 0.002);
    const e = errors(x, times).sort((a, b) => a - b);
    return e[Math.floor(e.length / 2)];
  };
  const all = [
    middle((o, t) => click(o, t)), middle((o, t) => kick(o, t)), middle((o, t) => noise(o, t, 0.3, 0.04, rng)),
    middle((o, t) => noise(o, t, 0.1, 0.012, rng, true)), middle((o, t) => tone(o, t, 0.2, 67)),
  ];
  for (const e of all) expect(Math.abs(e)).toBeLessThan(2.1);
  expect(Math.abs(mean(all))).toBeLessThan(1);
});

test('finds nothing extra between clean clicks', () => {
  const { x, times } = scattered(2, (o, t) => click(o, t));
  expect(listen(x).length).toBe(times.length);
});

test('vibrato does not count as new notes', () => {
  const x = new Float32Array(SR * 6);
  let phase = 0;
  for (let i = SR; i < 5 * SR; i++) {
    const t = i / SR;
    phase += (2 * Math.PI * 600 * (1 + 0.03 * Math.sin(2 * Math.PI * 6 * t))) / SR;
    x[i] = 0.4 * Math.min(1, (t - 1) / 0.005, (5 - t) / 0.05) * (Math.sin(phase) + 0.5 * Math.sin(2 * phase));
  }
  const inside = listen(x).filter((o) => o.time > 1.1 && o.time < 4.9 && o.strength > 0.3);
  expect(inside.length).toBe(0);
});

test('measures sustain and tells kicks from hats', () => {
  const x = new Float32Array(SR * 12);
  tone(x, 1, 1.5, 64, 0.2);
  tone(x, 4, 0.15, 64, 0.2);
  kick(x, 6);
  noise(x, 8, 0.2, 0.012, createRng(1), true);
  const at = (t: number) => listen(x).find((o) => Math.abs(o.time - t) < 0.02)!;
  expect(at(1).sustain).toBeGreaterThan(1.3);
  expect(at(1).sustain).toBeLessThan(1.6);
  expect(at(4).sustain).toBeLessThan(0.25);
  expect(at(6).low).toBeGreaterThan(at(6).high);
  expect(at(8).high).toBeGreaterThan(at(8).low);
});

test('pitch contour follows a melody', () => {
  const x = new Float32Array(SR * 6);
  const melody = [60, 64, 67, 72, 71, 67, 62, 59];
  melody.forEach((m, i) => tone(x, 0.5 + i * 0.4, 0.38, m));
  const found = melody.map((_, i) => listen(x).find((o) => Math.abs(o.time - 0.5 - i * 0.4) < 0.02)!.pitch);
  found.forEach((p, i) => expect(Math.abs(p - melody[i])).toBeLessThan(0.8));
});
