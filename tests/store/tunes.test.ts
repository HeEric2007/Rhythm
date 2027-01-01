import { beforeEach, expect, it } from 'vitest';
import { freshStorage } from './fake.ts';

let saved: Map<string, string>;
beforeEach(() => void (saved = freshStorage()));
const load = () => import('../../src/store/tunes.ts');

it('remembers a changed chart per song', async () => {
  const { getTune, setTune, tunedMode } = await load();
  setTune('a', { notes: 1, holds: 0, chords: -2 });
  setTune('b', { notes: 9, holds: 0, chords: 0 });
  expect(getTune('a')).toEqual({ notes: 1, holds: 0, chords: -2 });
  expect(getTune('b')).toEqual({ notes: 2, holds: 0, chords: 0 });
  expect(tunedMode('a')).toEqual({ mods: [], rate: 1, seed: 0, tune: { notes: 1, holds: 0, chords: -2 } });
  setTune('a', { notes: 0, holds: 0, chords: 0 });
  expect(getTune('a')).toBeNull();
  for (let i = 0; i < 250; i++) setTune(`s${i}`, { notes: 1, holds: 0, chords: 0 });
  expect(Object.keys(JSON.parse(saved.get('rhythm.tunes')!))).toHaveLength(200);
});

it.each(['[]', '7', 'x', '{"a":5}'])('survives %s', async (text) => {
  saved.set('rhythm.tunes', text);
  expect((await load()).getTune('a')).toBeNull();
});
