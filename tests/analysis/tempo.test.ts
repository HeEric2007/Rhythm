import { describe, expect, test } from 'vitest';
import { detectOnsets, extractFeatures } from '../../src/analysis/onsets.ts';
import { trackBeats } from '../../src/analysis/tempo.ts';
import { createRng } from '../../src/analysis/util.ts';
import { SR, kick, noise, track, type TrackOptions } from './synth.ts';

function beatsOf(o: TrackOptions) {
  const x = track(o);
  const f = extractFeatures(x);
  return trackBeats(f, detectOnsets(x, f), x.length / SR);
}

/** Largest distance (ms) from a true beat to the closest tracked one. */
function worst(beats: ArrayLike<number>, truth: number[]): number {
  const list = Array.from(beats);
  return Math.max(...truth.map((t) => Math.min(...list.map((b) => Math.abs(b - t))) * 1000));
}

describe('constant tempo', () => {
  test.each([
    [87, 0.733], [100, 0.21], [120, 1.417], [128, 0.05], [140.5, 0.388], [174, 2.02], [128.37, 0.6],
  ])('%s BPM starting at %s s', (bpm, offset) => {
    const seconds = 75;
    const grid = beatsOf({ bpm, offset, seconds, noise: 0.004, melody: true });
    expect(grid.steady).toBe(true);
    expect(Math.abs(grid.bpm - bpm)).toBeLessThan(0.02);
    const truth: number[] = [];
    for (let t = offset; t < seconds - 1; t += 60 / bpm) truth.push(t);
    expect(worst(grid.beats, truth)).toBeLessThan(10);
    expect(grid.beats[0]).toBeGreaterThanOrEqual(0);
    expect(grid.beats[0]).toBeLessThan(60 / bpm);
    expect(grid.beats[grid.beats.length - 1]).toBeGreaterThan(seconds - 60 / bpm - 0.01);
  });

  test('the first downbeat falls on a kick', () => {
    const grid = beatsOf({ bpm: 120, offset: 0.5, seconds: 40 });
    const beat = (grid.beats[grid.downbeat] - 0.5) / 0.5;
    expect(Math.abs(beat - Math.round(beat))).toBeLessThan(0.03);
    expect(Math.abs(Math.round(beat)) % 2).toBe(0);
  });
});

describe('changing tempo', () => {
  test.each([[110, 130], [125, 118]])('follows a drift from %s to %s BPM', (from, to) => {
    const seconds = 80;
    const times = [0.5];
    while (times[times.length - 1] < seconds + 2) {
      const t = times[times.length - 1];
      times.push(t + 60 / (from + ((to - from) * t) / seconds));
    }
    const grid = beatsOf({ bpm: from, offset: 0.5, seconds, noise: 0.004, melody: true, beatTime: (b) => times[b] });
    expect(grid.steady).toBe(false);
    expect(worst(grid.beats, times.filter((t) => t < seconds - 1))).toBeLessThan(15);
    expect(Math.abs(grid.bpm - (from + to) / 2)).toBeLessThan(2);
  });
});

/** Beat times that follow a list of [until second, bpm]. */
function beatsAt(plan: [number, number][], start: number): number[] {
  const times = [start];
  for (const [until, bpm] of plan) while (times[times.length - 1] < until) times.push(times[times.length - 1] + 60 / bpm);
  return times;
}

/** Kick, snare and even hats at positions given in beats of a bar. */
function loop(bpm: number, kicks: number[], snares: number[], hats: number[], seconds = 60) {
  const x = new Float32Array(SR * seconds), rng = createRng(3), beat = 60 / bpm;
  for (let bar = 0; 0.4 + (bar + 1) * 4 * beat < seconds; bar++) {
    const at = (b: number) => 0.4 + (bar * 4 + b) * beat;
    for (const b of kicks) kick(x, at(b));
    for (const b of snares) noise(x, at(b), 0.3, 0.04, rng);
    for (let b = 0; b < 4; b++) for (const h of hats) noise(x, at(b + h), 0.1, 0.012, rng, true);
  }
  const f = extractFeatures(x);
  return trackBeats(f, detectOnsets(x, f), seconds);
}

describe('sections at different tempos', () => {
  test.each([
    ['a faster second half', [[40, 120], [85, 132]]],
    ['a slower bridge', [[40, 126], [70, 104], [115, 126]]],
  ] as [string, [number, number][]][])('%s', (_name, plan) => {
    const seconds = plan[plan.length - 1][0] - 2;
    const times = beatsAt(plan, 0.5);
    const grid = beatsOf({ bpm: plan[0][1], offset: 0.5, seconds, noise: 0.004, melody: true, beatTime: (b) => times[b] });
    expect(grid.steady).toBe(false);
    const list = Array.from(grid.beats);
    const off = times.filter((t) => t < seconds - 1).map((t) => Math.min(...list.map((b) => Math.abs(b - t))) * 1000);
    // Only the beats right at a change may be less exact.
    expect(off.filter((e) => e > 8).length).toBeLessThanOrEqual(2 * (plan.length - 1));
    for (let i = 1; i < list.length; i++) expect(list[i] - list[i - 1]).toBeGreaterThan(0.2);
  });
});

test('a tempo close to a whole number is not rounded into a drift', () => {
  const bpm = 119.03, seconds = 200;
  const grid = beatsOf({ bpm, offset: 0.3, seconds, melody: true });
  const truth: number[] = [];
  for (let t = 0.3; t < seconds - 1; t += 60 / bpm) truth.push(t);
  expect(worst(grid.beats, truth)).toBeLessThan(6);
});

describe('half and double tempo', () => {
  const sixteenths = [0, 0.25, 0.5, 0.75];
  test('85 BPM with busy sixteenths is not read as 170', () => {
    expect(loop(85, [0, 2, 2.5], [1, 3], sixteenths).bpm).toBeCloseTo(85, 1);
  });
  test('fast music with a backbeat keeps its tempo', () => {
    expect(loop(172, [0, 2], [1, 3], [0, 0.5]).bpm).toBeCloseTo(172, 1);
  });
  test('swung sixteenths do not pull the grid late', () => {
    const grid = loop(88, [0, 2.5], [1, 3], [0, 1 / 3, 0.5, 5 / 6]);
    // Half and double time are both fair readings of this loop.
    expect(Math.min(Math.abs(grid.bpm - 88), Math.abs(grid.bpm - 176))).toBeLessThan(0.05);
    const beat = 60 / grid.bpm;
    for (const b of grid.beats) {
      const u = (b - 0.4) / beat;
      expect(Math.abs(u - Math.round(u)) * beat).toBeLessThan(0.006);
    }
  });
});
