import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { fillGaps, followCharts } from '../../src/analysis/follow.ts';
import { analyse } from '../../src/analysis/index.ts';
import type { Onset } from '../../src/analysis/onsets.ts';
import type { Beatmap, Chart, Follow } from '../../src/types.ts';
import { checkCharts } from './rules.ts';
import { score, song, type Song, type SongOptions } from './sung.ts';
import { SR, track } from './synth.ts';

const beatmapOf = ({ left, right }: Song): Beatmap => analyse(left.map((v, i) => (v + right[i]) / 2), SR);
const timesOf = (chart: Chart): number[] => [...new Set(chart.notes.map((n) => n.t / 1000))];

function follow(options: SongOptions, what: Follow) {
  const s = song({ seconds: 36, ...options }), map = beatmapOf(s);
  return { s, map, charts: followCharts(s.left, s.right, map, what).charts };
}

// Scores, replays and leaderboards hang on these. A change here needs a new BEATMAP_VERSION, and throws everyone's away.
test('the normal charts are bit for bit those of version 3', () => {
  const songs: [string, Float32Array][] = [
    ['9eeac038bc02c7d07a225da71bbb6f49', track({ bpm: 120, offset: 0.2, seconds: 40, melody: true })],
    ['0ad7de33a98309433e70aee256d137fa', track({ bpm: 174, offset: 0.1, seconds: 40, sixteenths: true, noise: 0.01 })],
    ['7cc06d1455258b2487b7b616d3d3b3bb', track({ bpm: 96, offset: 0.4, seconds: 40, triplets: true, melody: true })],
    ['ca5c4ac5338612154bf117e9890ee551', track({ bpm: 110, offset: 0.3, seconds: 40, melody: true, beatTime: (b) => 0.3 + b * 0.545 + 0.02 * Math.sin(b / 3) })],
  ];
  for (const [hash, audio] of songs) expect(createHash('sha256').update(JSON.stringify(analyse(audio, SR))).digest('hex').slice(0, 32)).toBe(hash);
});

test.each([
  ['in a full band', { seed: 41 }],
  ['with a quiet singer', { seed: 42, voice: 0.3 }],
  ['in mono', { seed: 43, mono: true }],
  ['in a fast song', { seed: 44, bpm: 150 }],
])('the notes are the syllables %s', (_, options) => {
  const { s, map, charts } = follow(options, 'vocals');
  const truth = s.syllables.map((y) => y.t);
  const { precision, recall } = score(timesOf(charts!.expert), truth, 0.05);
  expect(precision).toBeGreaterThan(0.9);
  expect(recall).toBeGreaterThan(0.9);
  // The normal chart of the same song is about the whole band.
  expect(score(timesOf(map.charts.expert), truth, 0.05).precision).toBeLessThan(0.5);
  // Still worth playing at the easiest step, although hardly a syllable is on a beat.
  expect(score(timesOf(charts!.easy), truth, 0.05).recall).toBeGreaterThan(0.5);
  checkCharts({ ...map, charts: charts! }, 0.45);
});

test('long syllables are held, and let go before the next one', () => {
  const { s, charts } = follow({ seed: 41 }, 'vocals');
  const held = charts!.normal.notes.filter((n) => n.d > 0);
  expect(held.length).toBeGreaterThan(8);
  const right = held.filter((n) => {
    const y = s.syllables.find((q) => Math.abs(q.t * 1000 - n.t) < 50);
    return y && n.t + n.d < y.end * 1000 + 120;
  });
  expect(right.length / held.length).toBeGreaterThan(0.9);
});

test.each([
  ['in a full band', { seed: 41 }, 0.8],
  ['without hi-hats to hide behind', { seed: 42, hats: false }, 0.9],
  ['without a singer', { seed: 43, voice: 0, lead: 0.15 }, 0.95],
])('the notes are the drum hits %s', (_, options, least) => {
  const { s, map, charts } = follow(options, 'drums');
  const { precision, recall } = score(timesOf(charts!.expert), s.hits.map((h) => h.t), 0.03);
  expect(precision).toBeGreaterThan(least);
  expect(recall).toBeGreaterThan(0.9);
  checkCharts({ ...map, charts: charts! }, 0.2);
});

test('says when there is nothing to follow', () => {
  expect(follow({ voice: 0 }, 'vocals').charts).toBeNull();
  expect(follow({ voice: 0, lead: 0.2 }, 'vocals').charts).toBeNull();
  expect(follow({ voice: 0, lead: 0.2, drums: 0 }, 'drums').charts).toBeNull();
  const silence = new Float32Array(SR * 20);
  const map = { beats: [0, 500, 1000, 1500], downbeat: 0, steady: true, bpm: 120 };
  for (const what of ['vocals', 'drums'] as const) expect(followCharts(silence, silence, map, what).charts).toBeNull();
  for (const what of ['vocals', 'drums'] as const) expect(followCharts(new Float32Array(50), new Float32Array(50), map, what).charts).toBeNull();
});

test('the same song gives the same charts', () => {
  const a = follow({ seed: 9, seconds: 20 }, 'vocals').charts;
  expect(a).not.toBeNull();
  expect(JSON.stringify(follow({ seed: 9, seconds: 20 }, 'vocals').charts)).toBe(JSON.stringify(a));
});

test('only long rests are filled, and only with the pulse of the music', () => {
  const at = (time: number, strength = 1): Onset => ({ time, strength, heard: 1, raw: 1, low: 0, mid: 0, high: 0, pitch: 60, tonal: 0, sustain: 0.2 });
  const grid = { bpm: 120, beats: Float64Array.from({ length: 41 }, (_, i) => i / 2), downbeat: 0, steady: true };
  const all = Array.from({ length: 160 }, (_, i) => at(i / 8, i % 4 === 0 ? 0.6 : 0.5));
  const filled = fillGaps([at(8), at(10), at(20)], all, grid, 20).map((o) => o.time);
  // Nothing between 8 and 10, room around what is sung, and no sixteenths or weak eighths.
  expect(filled).toEqual([...Array.from({ length: 15 }, (_, i) => i / 2), ...Array.from({ length: 16 }, (_, i) => 11.5 + i / 2)]);
});
