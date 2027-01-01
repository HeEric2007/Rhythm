import { describe, expect, it } from 'vitest';
import { levelAt, xpAt, xpFor } from '../../src/game/xp.ts';

describe('experience', () => {
  const run = { accuracy: 0.85, notes: 322, stars: 1.66 };

  it('rewards accuracy, more notes and harder charts', () => {
    const xp = xpFor(run);
    expect(xpFor({ ...run, accuracy: 0.9 })).toBeGreaterThan(xp);
    expect(xpFor({ ...run, notes: 400 })).toBeGreaterThan(xp);
    expect(xpFor({ ...run, stars: 3 })).toBeGreaterThan(xp);
    expect(xpFor({ ...run, accuracy: 0 })).toBe(0);
  });

  it('reaches level 2 with the first song and level 3 within three', () => {
    expect(levelAt(0)).toEqual({ level: 1, into: 0, need: 150 });
    expect(levelAt(xpFor(run)).level).toBe(2);
    expect(levelAt(3 * xpFor(run)).level).toBe(3);
  });

  it('agrees with the sum of the steps at every border', () => {
    for (let level = 1, sum = 0; level < 300; level++) {
      expect(xpAt(level)).toBe(sum);
      expect(levelAt(sum)).toMatchObject({ level, into: 0 });
      if (sum) expect(levelAt(sum - 1).level).toBe(level - 1);
      sum += levelAt(sum).need;
    }
  });
});
