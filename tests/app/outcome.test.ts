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
    settle(songOf('a'), whole('a', { score: 500 }), { record: { scores: line(5) } });
    settle(songOf('a'), whole('a', { score: 400 }), { record: { scores: line(4) } });
    settle(songOf('a'), whole('a', { score: 900 }), { record: { scores: line(9) }, failed: true });
    settle(songOf('a#1a2b3c4d'), whole('a#1a2b3c4d', { score: 300 }), { record: { scores: line(3) }, queue: ['b'] });
    expect(await ghost('a')).toBe(5);
    expect(await ghost('a#1a2b3c4d')).toBe(3);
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
