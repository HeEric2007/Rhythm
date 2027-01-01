import { describe, expect, it } from 'vitest';
import demo from '../../src/app/demo-beatmap.json';
import { anew } from '../../src/app/run.ts';
import { chartFor, PLAIN } from '../../src/game/mode.ts';
import { applyMods, shuffleLanes } from '../../src/game/mods.ts';
import { Veil, veilFor } from '../../src/game/veil.ts';
import { DIFFICULTIES } from '../../src/types.ts';
import type { Beatmap, Chart, Lane, Note } from '../../src/types.ts';

const beatmap = demo as unknown as Beatmap;
const SEEDS = Array.from({ length: 40 }, (_, i) => i * 7919 + 1);

/** Shortest times in one lane: from note to note, and from the end of a long note to the next. */
function tightest(notes: readonly Note[]): { jack: number; release: number } {
  const last: (Note | undefined)[] = [];
  let jack = Infinity;
  let release = Infinity;
  for (const n of notes) {
    const before = last[n.lane];
    if (before) {
      jack = Math.min(jack, n.t - before.t);
      release = Math.min(release, n.t - before.t - before.d);
    }
    last[n.lane] = n;
  }
  return { jack, release };
}

/** How often a lane has to be hit again within 300 ms. */
function jacks(notes: readonly Note[]): number {
  const last = [-1e9, -1e9, -1e9, -1e9];
  let n = 0;
  for (const { t, lane } of notes) {
    if (t - last[lane] < 300) n++;
    last[lane] = t;
  }
  return n;
}

const rhythm = (notes: readonly Note[]): string => notes.map((n) => `${n.t}/${n.d}`).sort().join();

describe('mods that change the chart', () => {
  it('leave a plain chart alone, as the same object', () => {
    expect(chartFor(beatmap, 'hard')).toBe(beatmap.charts.hard);
    expect(chartFor(beatmap, 'hard', { ...PLAIN, mods: ['hidden', 'suddendeath'], rate: 1.25 })).toBe(beatmap.charts.hard);
  });

  it('mirror swaps left and right, and twice is the original', () => {
    const { expert } = beatmap.charts;
    const mirrored = applyMods(expert, ['mirror'], 0);
    expect(mirrored.notes[0].t).toBe(expert.notes[0].t);
    expect(applyMods(mirrored, ['mirror'], 0).notes).toEqual(expert.notes);
    const sorted = [...mirrored.notes].sort((a, b) => a.t - b.t || a.lane - b.lane);
    expect(mirrored.notes).toEqual(sorted);
  });

  it('no long notes keeps every head', () => {
    const { expert } = beatmap.charts;
    const taps = applyMods(expert, ['nolongs'], 0).notes;
    expect(taps.every((n) => n.d === 0)).toBe(true);
    expect(taps.map((n) => n.t)).toEqual(expert.notes.map((n) => n.t));
    expect(expert.notes.some((n) => n.d > 0)).toBe(true);
  });
});

describe('a chart that was changed by hand', () => {
  it('gets the mods on top of the changes', () => {
    const song = demo as unknown as Beatmap;
    const tune = { notes: -1, holds: 1, chords: 0 };
    const tuned = chartFor(song, 'hard', { ...PLAIN, tune });
    const both = chartFor(song, 'hard', { ...PLAIN, tune, mods: ['mirror'] });
    expect(tuned.notes.length).toBeLessThan(song.charts.hard.notes.length);
    // Notes that are hit together are sorted by lane.
    const list = (notes: Note[], lane: (l: Lane) => number) => notes.map((n) => `${n.t} ${n.d} ${lane(n.lane)}`).sort();
    expect(list(both.notes, (l) => 3 - l)).toEqual(list(tuned.notes, (l) => l));
  });
});

describe('random lanes', () => {
  it('can be repeated from the seed', () => {
    const { notes } = beatmap.charts.expert;
    expect(shuffleLanes(notes, 5)).toEqual(shuffleLanes(notes, 5));
    expect(shuffleLanes(notes, 5)).not.toEqual(shuffleLanes(notes, 6));
  });

  for (const difficulty of DIFFICULTIES) {
    it(`keeps rhythm, chords and long notes of ${difficulty}, and adds no strain`, () => {
      const { notes } = beatmap.charts[difficulty];
      const before = tightest(notes);
      for (const seed of SEEDS) {
        const out = shuffleLanes(notes, seed);
        expect(rhythm(out)).toBe(rhythm(notes));
        const at = new Set(out.map((n) => `${n.t}|${n.lane}`));
        expect(at.size).toBe(out.length);
        const after = tightest(out);
        expect(after.release).toBeGreaterThanOrEqual(Math.min(80, before.release));
        expect(after.jack).toBeGreaterThanOrEqual(Math.min(300, before.jack));
        expect(jacks(out)).toBeLessThanOrEqual(jacks(notes));
      }
    });
  }

  it('uses all lanes about equally and really changes the patterns', () => {
    const { notes } = beatmap.charts.expert;
    const share = [0, 0, 0, 0];
    let moved = 0;
    for (const seed of SEEDS) {
      const out = shuffleLanes(notes, seed);
      for (const n of out) share[n.lane] += 1 / (out.length * SEEDS.length);
      // Not just one fixed swap of the lanes for the whole song.
      const turns = new Set(notes.map((n, i) => `${n.lane}>${out[i].lane}`));
      if (turns.size > 8) moved++;
    }
    for (const s of share) expect(s).toBeCloseTo(0.25, 1);
    expect(moved).toBe(SEEDS.length);
  });

  it('copes with lanes that are all busy', () => {
    const notes: Note[] = [];
    for (let i = 0; i < 200; i++) notes.push({ t: i * 90, lane: (i % 4) as Lane, d: i % 3 ? 0 : 300 });
    const before = tightest(notes);
    for (const seed of SEEDS) {
      const after = tightest(shuffleLanes(notes, seed));
      expect(after.release).toBeGreaterThanOrEqual(before.release);
      expect(after.jack).toBeGreaterThanOrEqual(Math.min(300, before.jack));
    }
  });

  it('is drawn again for the next run, but not in the daily challenge', () => {
    const mode = { ...PLAIN, mods: ['random' as const], seed: 1 };
    expect(anew({ mode, failed: true }).mode?.seed).not.toBe(1);
    expect(anew({ mode, failed: true })).not.toHaveProperty('failed');
    expect(anew({ mode, daily: '2026-01-01' }).mode?.seed).toBe(1);
  });

  it('works on empty and tiny charts', () => {
    const empty: Pick<Chart, 'notes'> = { notes: [] };
    expect(shuffleLanes(empty.notes, 3)).toEqual([]);
    expect(shuffleLanes([{ t: 5, lane: 2, d: 0 }], 3)).toHaveLength(1);
  });
});

describe('hidden and sudden', () => {
  const clear = (veil: Veil): number[] => Array.from({ length: 101 }, (_, i) => i / 100).filter((p) => veil.at(p) === 1);

  it('are off without the mods', () => expect(veilFor(['mirror'])).toBeNull());

  it('hide one end each', () => {
    const hidden = new Veil(true, false);
    expect([hidden.at(0), hidden.at(0.25), hidden.at(0.6), hidden.at(1)]).toEqual([0, 0, 1, 1]);
    const sudden = new Veil(false, true);
    expect([sudden.at(1), sudden.at(0.7), sudden.at(0.3), sudden.at(0), sudden.at(-0.1)]).toEqual([0, 0, 1, 1, 1]);
  });

  it('leave a third of the way clear together', () => {
    const both = new Veil(true, true);
    expect(clear(both).length).toBeGreaterThanOrEqual(33);
    expect([both.at(0), both.at(1)]).toEqual([0, 0]);
  });
});
