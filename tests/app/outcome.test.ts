import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import demo from '../../src/app/demo-beatmap.json';
import type { Run } from '../../src/app/run.ts';
import type { Song } from '../../src/app/song.ts';
import type { Beatmap, PlayResult } from '../../src/types.ts';
import { freshStorage, result } from '../store/fake.ts';

const beatmap = demo as unknown as Beatmap;
const DAY = '2027-01-01';
const units = beatmap.charts.normal.notes.reduce((n, { d }) => n + (d > 0 ? 2 : 1), 0);
const songOf = (id: string): Song => ({ meta: { id, title: 'Song', artist: '' }, beatmap }) as unknown as Song;
const whole = (trackId: string, extra: Partial<PlayResult> = {}): PlayResult => result({ trackId, counts: [units, 0, 0, 0, 0], maxCombo: units, ...extra });

let saved: Map<string, string>;
beforeEach(() => {
  saved = freshStorage();
});
afterEach(() => vi.unstubAllGlobals());

describe('what a run counts for', () => {
  it('a run to the end is a result with XP', async () => {
    const { settle } = await import('../../src/app/outcome.ts');
    const outcome = settle(songOf('a'), whole('a'), {});
    expect(outcome.isBest).toBe(true);
    expect(outcome.progress).not.toBeNull();
    expect(saved.size).toBeGreaterThan(0);
  });

  it('coming back to the same result does not count it again', async () => {
    const { settle } = await import('../../src/app/outcome.ts');
    const once = whole('a');
    const outcome = settle(songOf('a'), once, {});
    const books = JSON.stringify([...saved]);
    expect(settle(songOf('a'), once, {})).toBe(outcome);
    expect(JSON.stringify([...saved])).toBe(books);
  });

  it('only a new best leaves a line to race against, and each chart has its own', async () => {
    const { settle } = await import('../../src/app/outcome.ts');
    const { loadGhost } = await import('../../src/store/ghosts.ts');
    const line = (step: number) => Uint32Array.from({ length: units + 1 }, (_, i) => i * step);
    const ghost = async (id: string) => (await loadGhost(id, 'normal', beatmap))?.[1];
    settle(songOf('a'), whole('a', { score: 500 }), { record: { scores: line(5), replay: null } });
    settle(songOf('a'), whole('a', { score: 400 }), { record: { scores: line(4), replay: null } });
    settle(songOf('a'), whole('a', { score: 900 }), { record: { scores: line(9), replay: null }, failed: true });
    settle(songOf('a#1a2b3c4d'), whole('a#1a2b3c4d', { score: 300 }), { record: { scores: line(3), replay: null }, queue: ['b'] });
    expect(await ghost('a')).toBe(5);
    expect(await ghost('a#1a2b3c4d')).toBe(3);
  });

  it('watching a run again changes nothing, and neither does coming back from it', async () => {
    const { settle } = await import('../../src/app/outcome.ts');
    const files = await import('../../src/store/files.ts');
    const { loadReplay } = await import('../../src/store/replays.ts');
    const { ChartData } = await import('../../src/game/chart-data.ts');
    const { Judge } = await import('../../src/game/judge.ts');
    const { PLAIN } = await import('../../src/game/mode.ts');
    const { Recorder } = await import('../../src/game/replay.ts');

    const chart = beatmap.charts.normal;
    /** A run that hits the first `hits` notes. */
    const playing = (trackId: string, hits: number) => {
      const judge = new Judge(new ChartData(chart), { onJudge() {}, onComboBreak() {} });
      const recorder = new Recorder(judge, units);
      for (const { t, lane } of chart.notes.slice(0, hits)) {
        recorder.press(lane, t);
        judge.press(lane, t);
      }
      judge.advance(Infinity);
      const done = judge.result(trackId, 'normal');
      const replay = recorder.finish(chart, done, { beatmapVersion: beatmap.version, mode: PLAIN, audioOffsetMs: 0, visualOffsetMs: 0 })!;
      return { done, replay, record: { scores: new Uint32Array(units + 1), replay } };
    };
    const score = async (id: string, which: 'best' | 'last') => (await loadReplay(id, 'normal', which, beatmap))?.score;

    const good = playing('a', 40);
    const bad = playing('a', 10);
    settle(songOf('a'), good.done, { record: good.record });
    settle(songOf('a'), bad.done, { record: bad.record });
    expect(await score('a', 'best')).toBe(good.done.score);
    expect(await score('a', 'last')).toBe(bad.done.score);

    const books = JSON.stringify([...saved]);
    const put = vi.spyOn(files, 'putFile');
    const back = (): void => {};
    settle(songOf('a'), { ...good.done }, { watch: { replay: good.replay, back }, record: good.record });
    settle(songOf('a'), good.done, { record: good.record });
    expect(await score('a', 'last')).toBe(bad.done.score);
    expect(put).not.toHaveBeenCalled();
    expect(JSON.stringify([...saved])).toBe(books);

    // A failed run can be watched, but is never the best one. A shared chart has replays of its own.
    const failed = playing('a', 60);
    settle(songOf('a'), failed.done, { record: failed.record, failed: true });
    const shared = playing('a#1a2b3c4d', 20);
    settle(songOf('a#1a2b3c4d'), shared.done, { record: shared.record, queue: ['b'] });
    expect(await score('a', 'last')).toBe(failed.done.score);
    expect(await score('a', 'best')).toBe(good.done.score);
    expect(await score('a#1a2b3c4d', 'best')).toBe(shared.done.score);
  });

  const nothing: [string, Run][] = [
    ['practised', { practice: { fromMs: 0, toMs: 9000 } }],
    ['only watched', { autoplay: true }],
    ['kept playing after failing', { failed: true }],
    ['failed the daily challenge and kept playing', { failed: true, daily: DAY }],
  ];
  it.each(nothing)('nothing, when the player %s', async (_, run) => {
    const { settle } = await import('../../src/app/outcome.ts');
    expect(settle(songOf('a'), whole('a'), run)).toEqual({ isBest: false, previous: null, progress: null, daily: null });
    expect(saved.size).toBe(0);
  });
});
