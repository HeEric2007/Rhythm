import { describe, expect, it } from 'vitest';
import demo from '../../src/app/demo-beatmap.json';
import { chartFor, countsAsBest, isPlain, modeLabels, PLAIN, sanitizeMode } from '../../src/game/mode.ts';
import type { Beatmap } from '../../src/types.ts';

describe('play mode', () => {
  it('cleans up what comes from storage', () => {
    expect(sanitizeMode(null)).toEqual(PLAIN);
    expect(sanitizeMode({ mods: ['mirror', 'nope', 'hidden', 'mirror'], rate: 9, seed: -3, tune: { notes: 7, holds: 'x' } })).toEqual({
      mods: ['hidden', 'mirror'], rate: 1.5, seed: 0, tune: { notes: 2, holds: 0, chords: 0 },
    });
    expect(sanitizeMode({ tune: { notes: 0, holds: 0, chords: 0 } }).tune).toBeNull();
  });

  it('takes the song speed in steps of 0.05', () => {
    expect([0.5, 0.75, 0.9, 1.15, 1.5].map((rate) => sanitizeMode({ rate }).rate)).toEqual([0.5, 0.75, 0.9, 1.15, 1.5]);
    expect([0.1, 1.0001, 1.13, '1'].map((rate) => sanitizeMode({ rate }).rate)).toEqual([0.5, 1, 1.15, 1]);
  });

  it('lets only runs that are not easier count as a best', () => {
    expect(countsAsBest()).toBe(true);
    expect(countsAsBest({ ...PLAIN, mods: ['hidden', 'random'], rate: 1.25 })).toBe(true);
    expect(countsAsBest({ ...PLAIN, rate: 0.75 })).toBe(false);
    expect(countsAsBest({ ...PLAIN, mods: ['nolongs'] })).toBe(false);
    expect(countsAsBest({ ...PLAIN, tune: { notes: 1, holds: 0, chords: 0 } })).toBe(false);
  });

  it('names what was changed', () => {
    expect(isPlain(PLAIN)).toBe(true);
    expect(modeLabels({ ...PLAIN, mods: ['hidden'], rate: 1.25 })).toEqual(['Hidden', '1.25x song']);
  });
});

describe('a chart that follows one part of the music', () => {
  const beatmap = demo as unknown as Beatmap;
  const vocals = { ...beatmap.charts, hard: beatmap.charts.easy };
  const song: Beatmap = { ...beatmap, follow: { vocals: { version: 1, charts: vocals }, drums: { version: 1, charts: null } } };
  const follow = (tune: unknown) => sanitizeMode({ tune });

  it('is a change of its own, and nothing else is added to older ones', () => {
    expect(follow({ follow: 'vocals' }).tune).toEqual({ notes: 0, holds: 0, chords: 0, follow: 'vocals' });
    expect(follow({ follow: 'bass' }).tune).toBeNull();
    expect(Object.keys(follow({ notes: 1, follow: null }).tune!)).toEqual(['notes', 'holds', 'chords']);
    expect(countsAsBest(follow({ follow: 'drums' }))).toBe(false);
    expect(modeLabels(follow({ follow: 'vocals' }))).toEqual(['Vocals chart']);
    expect(modeLabels(follow({ follow: 'drums', holds: 1 }))).toEqual(['Drums chart', 'Changed chart']);
  });

  it('is played instead of the normal one, with the amounts on top', () => {
    expect(chartFor(song, 'hard', follow({ follow: 'vocals' }))).toBe(vocals.hard);
    const fewer = chartFor(song, 'hard', follow({ follow: 'vocals', notes: -1 }));
    expect(fewer.notes.length).toBeLessThan(vocals.hard.notes.length);
    const times = new Set(vocals.hard.notes.map((n) => n.t));
    expect(fewer.notes.every((n) => times.has(n.t))).toBe(true);
    expect(chartFor(song, 'hard', { ...follow({ follow: 'vocals' }), mods: ['mirror'] }).notes).toHaveLength(vocals.hard.notes.length);
  });

  it('falls back to the normal chart when there is none', () => {
    expect(chartFor(song, 'hard', follow({ follow: 'drums' }))).toBe(song.charts.hard);
    expect(chartFor(beatmap, 'hard', follow({ follow: 'vocals' }))).toBe(beatmap.charts.hard);
  });
});
