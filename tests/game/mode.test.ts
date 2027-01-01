import { describe, expect, it } from 'vitest';
import { countsAsBest, isPlain, modeLabels, PLAIN, sanitizeMode } from '../../src/game/mode.ts';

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
