import { beforeEach, describe, expect, it } from 'vitest';
import { freshStorage, result } from './fake.ts';

let saved: Map<string, string>;
beforeEach(() => void (saved = freshStorage()));
const load = async () => ({ ...(await import('../../src/store/progress.ts')), ...(await import('../../src/store/scores.ts')) });
const played = (extra = {}) => ({ result: result(extra), notes: 100, stars: 2, ms: 60_000 });

describe('progress', () => {
  it('adds up finished runs', async () => {
    const { recordRun, getProgress } = await load();
    expect(getProgress()).toMatchObject({ xp: 0, plays: 0, history: [] });
    recordRun(played({ playedAt: 1 }));
    const { before, after } = recordRun(played({ playedAt: 2, grade: 'S', maxCombo: 50, trackId: 'demo', errors: [1, 2, 3] }));
    expect(after).toMatchObject({ xp: 2 * before.xp, plays: 2, notes: 98, ms: 120_000, combo: 80, grades: { S: 1, A: 1, D: 0 }, songs: ['yt:aqz-KE-bpKQ', 'demo'] });
    expect(getProgress()).toEqual(after);
  });

  it('gives easier runs their XP, but no grade, combo or place in the chart', async () => {
    const { recordRun } = await load();
    const { after } = recordRun(played({ mode: { mods: [], rate: 0.75, seed: 0, tune: null } }));
    expect(after).toMatchObject({ plays: 1, combo: 0, grades: { A: 0 }, history: [] });
    expect(after.xp).toBeGreaterThan(0);
  });

  it('starts once from the scores that are already there', async () => {
    const first = await load();
    first.recordResult(result({ playedAt: 1 }));
    first.recordResult(result({ playedAt: 2, score: 900_000, grade: 'S' }));
    first.recordResult(result({ playedAt: 3, difficulty: 'hard' }));
    const start = first.getProgress();
    expect(start).toMatchObject({ plays: 3, notes: 285, combo: 80, grades: { S: 1, A: 2 } });
    expect(start.xp).toBeGreaterThan(0);
    first.recordResult(result({ playedAt: 4 }));
    expect(first.getProgress()).toEqual(start);
  });

  it('counts a song once, whoever made the chart', async () => {
    const { recordRun } = await load();
    recordRun(played());
    const { after } = recordRun(played({ trackId: `${result().trackId}#1a2b3c4d` }));
    expect(after).toMatchObject({ plays: 2, songs: [result().trackId] });
  });

  it('stays small', async () => {
    const { recordRun, getProgress } = await load();
    for (let i = 1; i <= 300; i++) recordRun(played({ playedAt: 1.8e12 + i, trackId: `file:${i}` }));
    expect(getProgress().plays).toBe(300);
    expect(getProgress().history.at(-1)).toEqual({ at: 1.8e12 + 300, accuracy: 0.9 });
    expect(saved.get('rhythm.progress')!.length).toBeLessThan(5000);
  });

  it('drops nonsense from storage', async () => {
    saved.set('rhythm.progress', JSON.stringify({ xp: -5, plays: 'x', notes: 1.5, combo: 1e99, grades: { S: 3, A: null }, songs: [1, 'a', 'a'], history: [null, { at: 1, accuracy: 7 }, { at: 2, accuracy: 0.5, x: 1 }] }));
    expect((await load()).getProgress()).toMatchObject({ xp: 0, plays: 0, notes: 1, combo: 0, grades: { S: 3, A: 0 }, songs: ['a'], history: [{ at: 2, accuracy: 0.5 }] });
  });
});
