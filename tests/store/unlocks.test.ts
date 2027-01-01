import { beforeEach, describe, expect, it } from 'vitest';
import { xpAt, xpFor } from '../../src/game/xp.ts';
import { freshStorage, result } from './fake.ts';

beforeEach(() => void freshStorage());
const load = async () => ({ ...(await import('../../src/store/unlocks.ts')), ...(await import('../../src/store/progress.ts')) });

describe('unlocks', () => {
  it('locks exactly seven looks, and nothing else', async () => {
    const { lockReason, UNLOCKS } = await load();
    expect(UNLOCKS.map((u) => `${u.kind} ${u.id}`).sort()).toEqual(['effect lightning', 'effect petals', 'skin hex', 'skin star', 'theme Gold', 'theme Midnight', 'theme Neon']);
    for (const { kind, id } of UNLOCKS) expect(lockReason(kind, id)).toMatch(/^(Reach|Get|Complete) /);
    const { THEMES } = await import('../../src/store/colors.ts');
    for (const { name } of THEMES.slice(0, 6)) expect(lockReason('theme', name)).toBeNull();
    for (const id of ['circle', 'bar', 'diamond', 'arrow', 'image', 'Neon']) expect(lockReason('skin', id)).toBeNull();
    for (const id of ['sparks', 'ripples', 'fireworks', 'none', 'star']) expect(lockReason('effect', id)).toBeNull();
  });

  it('gives the first one within three ordinary songs', async () => {
    const { recordRun, lockReason, unlockedBetween } = await load();
    const run = { result: result({ accuracy: 0.85 }), notes: 322, stars: 1.66, ms: 70_000 };
    expect(lockReason('theme', 'Neon')).toBe('Reach level 3');
    const got = [1, 2, 3].flatMap(() => {
      const { before, after } = recordRun(run);
      return unlockedBetween(before, after).map((u) => u.id);
    });
    expect(got).toEqual(['Neon']);
    expect(lockReason('theme', 'Neon')).toBeNull();
    expect(lockReason('skin', 'star')).toBe('Get a 500 combo');
  });

  it('keeps the last one for dozens of good runs', () => {
    expect(xpAt(30) / xpFor({ accuracy: 0.9, notes: 900, stars: 3.5 })).toBeGreaterThan(30);
  });
});
