import { beforeEach, describe, expect, it } from 'vitest';
import type { TrackMeta } from '../../src/types.ts';
import { freshStorage, result } from './fake.ts';

let saved: Map<string, string>;
beforeEach(() => void (saved = freshStorage()));
const load = async () => ({ ...(await import('../../src/store/daily.ts')), countsAsBest: (await import('../../src/game/mode.ts')).countsAsBest });
const song = (id: string): TrackMeta => ({ id, title: `Song ${id}`, artist: '', durationMs: 1000, art: null });
const at = (day: number, hour = 12) => new Date(2027, 2, day, hour);

describe('daily challenge', () => {
  it('uses the demo song while there are no others', async () => {
    const { dailyFor } = await load();
    expect(dailyFor([], [], at(1))).toMatchObject({ day: '2027-03-01', trackId: 'demo', difficulty: 'easy', done: false, streak: 0, best: null });
  });

  it('is the same all day, whatever happens to the library, and another one the day after', async () => {
    const { dailyFor } = await load();
    const songs = ['a', 'b', 'c'].map(song);
    const morning = dailyFor(songs, [], at(1, 0));
    expect(dailyFor([...songs, song('d'), song('e')], [result({ difficulty: 'expert' })], at(1, 23))).toEqual(morning);
    for (let day = 2; day < 30; day++) {
      const before = JSON.parse(saved.get('rhythm.daily')!).pick.trackId;
      expect(dailyFor(songs, [], at(day)).trackId).not.toBe(before);
    }
  });

  it('is decided by the date alone', async () => {
    const first = (await load()).dailyFor(['a', 'b', 'c'].map(song), [], at(9));
    freshStorage();
    expect((await load()).dailyFor(['c', 'a', 'b'].map(song), [], at(9))).toEqual(first);
  });

  it('picks another song when the one of today was removed', async () => {
    const { dailyFor } = await load();
    const { trackId } = dailyFor(['a', 'b'].map(song), [], at(1));
    expect(dailyFor([song(trackId === 'a' ? 'b' : 'a')], [], at(1)).trackId).not.toBe(trackId);
  });

  it('stays near what the player plays, and always counts as a real run', async () => {
    const { dailyFor, countsAsBest } = await load();
    const seen = new Set<string>();
    for (let day = 1; day <= 60; day++) {
      const d = dailyFor([song('a')], [result({ difficulty: 'hard', accuracy: 0.95 })], at(day));
      seen.add(d.difficulty);
      expect(countsAsBest(d.mode)).toBe(true);
      expect(d.mode.mods.length > 0 || d.mode.rate > 1).toBe(true);
      expect(d.mode.mods).not.toContain('suddendeath');
    }
    expect([...seen].sort()).toEqual(['expert', 'hard']);
  });

  it('keeps the best result and counts the days in a row', async () => {
    const { dailyFor, recordDaily } = await load();
    const play = (day: number, extra = {}) => {
      const pick = dailyFor([], [], at(day));
      return recordDaily(pick.day, result({ trackId: 'demo', ...extra }), at(day));
    };
    expect(play(1, { grade: 'D', score: 400_000 })).toEqual({ completed: false, done: false, streak: 0 });
    expect(play(1)).toEqual({ completed: true, done: true, streak: 1 });
    expect(play(1, { score: 1 })).toEqual({ completed: false, done: true, streak: 1 });
    expect(dailyFor([], [], at(1))).toMatchObject({ done: true, streak: 1, best: { score: 850_000, grade: 'A' } });
    expect(play(2)).toMatchObject({ completed: true, streak: 2 });
    expect(dailyFor([], [], at(3))).toMatchObject({ done: false, streak: 2, best: null });
    expect(dailyFor([], [], at(4))).toMatchObject({ done: false, streak: 0 });
    expect(play(4)).toMatchObject({ completed: true, streak: 1 });
  });

  it('counts a run that ends after midnight for the day it was started', async () => {
    const { dailyFor, recordDaily } = await load();
    const { day } = dailyFor([], [], at(1, 23));
    dailyFor([], [], at(2, 0));
    expect(recordDaily(day, result({ trackId: 'demo' }), at(2, 0))).toMatchObject({ completed: true, streak: 1 });
    expect(dailyFor([], [], at(2))).toMatchObject({ done: false, streak: 1, best: null });
  });

  it('survives nonsense and a clock that was in the future', async () => {
    saved.set('rhythm.daily', JSON.stringify({ pick: { day: 'x' }, best: 7, doneOn: '2099-01-01', streak: 'many' }));
    const { dailyFor } = await load();
    expect(dailyFor([], [], at(1))).toMatchObject({ done: false, streak: 0, trackId: 'demo' });
  });
});
