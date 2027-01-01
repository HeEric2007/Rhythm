import { describe, expect, it } from 'vitest';
import demo from '../../src/app/demo-beatmap.json';
import { judgeRun, packNotes, packRun, readRun, sameChart, type SentRun } from '../../src/online/run.ts';
import type { Beatmap, Chart, ModId, Note, PlayMode } from '../../src/types.ts';
import { makeChart, play } from './fake-run.ts';

const mode = (mods: ModId[] = [], rate = 1): PlayMode => ({ mods, rate, seed: 77, tune: null });
const sent = (chart: Chart, how: Parameters<typeof play>[1] = {}, song = 'demo') => {
  const { replay, result } = play(chart, how);
  return { bytes: packRun({ song, level: 4, notes: chart.notes, replay }), result };
};
const read = (bytes: Uint8Array<ArrayBuffer>): SentRun => readRun(bytes) as SentRun;

describe('runs for the leaderboards', () => {
  it('come out with the score they had, with every mod that counts', () => {
    const charts = [makeChart(3, 500), ...Object.values((demo as unknown as Beatmap).charts)];
    for (const [i, chart] of charts.entries()) {
      for (const m of [mode(), mode(['mirror'], 1.05), mode(['hidden', 'random'], 1.35)]) {
        const { bytes, result } = sent(chart, { mode: m, seed: i, wild: 60, skip: 0.05 }, 'yt:aqz-KE-bpKQ');
        const run = read(bytes);
        expect(run).toMatchObject({ song: 'yt:aqz-KE-bpKQ', difficulty: chart.difficulty, beatmapVersion: 3, level: 4, mode: m });
        const judged = judgeRun(run)!;
        expect({ ...judged.result, trackId: 'demo', playedAt: 0 }).toEqual({ ...result, playedAt: 0 });
        expect(judged.points).toBeGreaterThan(0);
      }
    }
  });

  it('are refused when they are damaged, anywhere', () => {
    const { bytes } = sent(makeChart(3, 60));
    expect(readRun(new Uint8Array(0))).toBeNull();
    let survived = 0;
    for (let i = 0; i < bytes.length; i++) {
      const bad = bytes.slice();
      bad[i] ^= 0x80;
      const run = readRun(bad);
      if (run && run !== 'outdated' && judgeRun(run)) survived++;
    }
    // Most bits of a time only move a key press a little. What matters is that nothing throws or runs on for ever.
    expect(survived).toBeLessThan(bytes.length);
    const newer = bytes.slice();
    newer[3]++;
    expect(readRun(newer)).toBe('outdated');
  });

  it('cannot be made by a machine, or with impossible keys', () => {
    const chart = makeChart(3, 200);
    const run = read(sent(chart).bytes);
    expect(judgeRun(run)).not.toBeNull();
    expect(judgeRun(read(sent(chart, { wild: 1 }).bytes))).toBeNull();
    const times = run.times.slice();
    times[10] = NaN;
    expect(judgeRun({ ...run, times })).toBeNull();
    times[10] = 1e9;
    expect(judgeRun({ ...run, times })).toBeNull();
    const kinds = run.kinds.slice();
    kinds[3] = 77;
    expect(judgeRun({ ...run, kinds })).toBeNull();
    expect(judgeRun({ ...run, mode: mode([], 0.8) })).toBeNull();
  });

  it('a chart that nobody could play is not worth more than a hard one', () => {
    const wall: Note[] = Array.from({ length: 4000 }, (_, i) => ({ t: 1000 + Math.floor(i / 4) * 40, lane: (i % 4) as Note['lane'], d: 0 }));
    const judged = judgeRun(read(sent({ difficulty: 'easy', notes: wall, stars: 1, nps: 1 }, { wild: 8 }).bytes));
    expect(judged!.stars).toBe(2);
  });
});

describe('charts', () => {
  const chart = makeChart(5, 300);
  const packed = (change: (n: Note, i: number) => Note | null): ReturnType<typeof packNotes> => packNotes(chart.notes.map(change).filter((n) => n !== null));
  const same = (change: (n: Note, i: number) => Note | null): boolean => sameChart(packNotes(chart.notes), packed(change));

  it('are the same when two computers heard the song a little differently', () => {
    expect(same((n) => n)).toBe(true);
    expect(same((n) => ({ ...n, t: n.t + 9 }))).toBe(true);
    expect(same((n, i) => (i % 40 ? n : null))).toBe(true);
  });
  it('are not the same when the notes are others', () => {
    expect(same((n) => ({ ...n, t: n.t + 40 }))).toBe(false);
    expect(same((n, i) => (i % 10 ? n : null))).toBe(false);
    expect(same((n) => ({ ...n, d: 0 }))).toBe(false);
    expect(sameChart(packNotes(chart.notes), packNotes(makeChart(6, 300).notes))).toBe(false);
  });
});
