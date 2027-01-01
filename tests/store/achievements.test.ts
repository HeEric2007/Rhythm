import { beforeEach, describe, expect, it } from 'vitest';
import type { PlayMode, PlayResult } from '../../src/types.ts';
import { freshStorage, result } from './fake.ts';

beforeEach(() => void freshStorage());
const load = async () => ({ ...(await import('../../src/store/progress.ts')), ...(await import('../../src/store/achievements.ts')) });
const mode = (extra: Partial<PlayMode>): PlayMode => ({ mods: [], rate: 1, seed: 0, tune: null, ...extra });

describe('achievements', () => {
  const earnedBy = async (...runs: Partial<PlayResult>[]): Promise<string[]> => {
    const { fromResults, ACHIEVEMENTS, isEarned } = await load();
    const p = fromResults(runs.map((r) => result(r)));
    return ACHIEVEMENTS.filter((a) => isEarned(a, p)).map((a) => a.id);
  };

  it('has about twenty with names and goals of their own, none of them free', async () => {
    const { ACHIEVEMENTS, fromResults, isEarned } = await load();
    for (const key of ['id', 'name', 'goal'] as const) expect(new Set(ACHIEVEMENTS.map((a) => a[key])).size).toBe(ACHIEVEMENTS.length);
    expect(ACHIEVEMENTS.length).toBeGreaterThanOrEqual(20);
    expect(ACHIEVEMENTS.some((a) => isEarned(a, fromResults([])))).toBe(false);
  });

  it('notices what a run is worth', async () => {
    expect(await earnedBy({ grade: 'D' })).toEqual(['first']);
    expect(await earnedBy({})).toEqual(['first', 'normal']);
    expect(await earnedBy({ difficulty: 'expert', maxCombo: 512, fullCombo: true, grade: 'SS' })).toEqual(['first', 'expert', 'combo100', 'combo500', 'fc', 'fcExpert', 's', 'ss']);
    expect(await earnedBy({ mode: mode({ mods: ['hidden'], rate: 1.25 }) })).toEqual(['first', 'normal', 'mod', 'fast']);
  });

  it('counts over several runs', async () => {
    expect(await earnedBy(...Array.from({ length: 10 }, (_, i) => ({ trackId: `file:${i}`, grade: 'S' as const })))).toEqual(['first', 'normal', 's', 's10', 'songs10']);
    expect(await earnedBy(...(['hidden', 'sudden', 'mirror', 'random'] as const).map((id) => ({ mode: mode({ mods: [id] }) })))).toContain('mod4');
  });

  it('does not take runs that were made easier, except for taking part', async () => {
    const easy = { difficulty: 'expert', maxCombo: 1200, fullCombo: true, grade: 'SS' } as const;
    for (const m of [mode({ rate: 0.5 }), mode({ mods: ['nolongs'] }), mode({ tune: { notes: -2, holds: 0, chords: 0 } })]) {
      expect(await earnedBy({ ...easy, mode: m })).toEqual(['first']);
    }
  });

  it('tells which ones are new', async () => {
    const { recordRun, earnedBetween } = await load();
    const first = recordRun({ result: result(), notes: 100, stars: 2, ms: 1 });
    expect(earnedBetween(first.before, first.after).map((a) => a.id)).toEqual(['first', 'normal']);
    const second = recordRun({ result: result({ playedAt: 2 }), notes: 100, stars: 2, ms: 1, daily: true });
    expect(earnedBetween(second.before, second.after).map((a) => a.id)).toEqual(['daily']);
  });
});
