import { describe, expect, test } from 'vitest';
import { detectOnsets, extractFeatures } from '../../src/analysis/onsets.ts';
import { trackBeats } from '../../src/analysis/tempo.ts';
import { SR, track, type TrackOptions } from './synth.ts';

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
