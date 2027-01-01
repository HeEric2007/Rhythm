import { beforeEach, describe, expect, it, vi } from 'vitest';
import { actorsOf, SCENES } from '../../src/game/backdrops.ts';
import { SKIN_SHAPES } from '../../src/game/skins.ts';
import { THEMES } from '../../src/store/colors.ts';
import { EFFECT_NAME, SKIN_NAME, unlocked } from '../../src/store/looks.ts';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../../src/store/settings.ts';
import { lockReason } from '../../src/store/unlocks.ts';
import { BACKGROUNDS, SKINS } from '../../src/types.ts';

vi.mock('../../src/store/unlocks.ts', () => ({ lockReason: vi.fn(() => null) }));
const lock = (...ids: string[]) => vi.mocked(lockReason).mockImplementation((_, id) => (ids.includes(id) ? 'Play more' : null));
beforeEach(() => void lock());

describe('note skins', () => {
  it('keep what is stored when it is known, and nothing else', () => {
    expect(sanitizeSettings({ skin: 'hex', skinTint: false })).toMatchObject({ skin: 'hex', skinTint: false });
    expect(sanitizeSettings({ skin: '__proto__', skinTint: 1 })).toMatchObject({ skin: 'circle', skinTint: true });
  });

  it('draw the default while they are locked, without forgetting the choice', () => {
    const settings = { ...DEFAULT_SETTINGS, skin: 'star' as const };
    expect(unlocked(settings)).toBe(settings);
    lock('star');
    expect(unlocked(settings).skin).toBe('circle');
    expect(settings.skin).toBe('star');
  });

  it('are as wide as their target and no higher than wide', () => {
    for (const id of SKINS) {
      const { height, body, tail, kinds } = SKIN_SHAPES[id];
      expect(height).toBeLessThanOrEqual(1);
      expect(kinds).toHaveLength(4);
      for (const inset of [body, tail]) expect(inset > 0 && inset < 0.3).toBe(true);
    }
  });
});

describe('hit effects', () => {
  it('are sparks while the chosen one is locked', () => {
    const settings = { ...DEFAULT_SETTINGS, effect: 'petals' as const };
    expect(unlocked(settings)).toBe(settings);
    lock('petals');
    expect(unlocked(settings)).toEqual(DEFAULT_SETTINGS);
  });
});

describe('backgrounds', () => {
  it('have the parts they need', () => {
    for (const id of BACKGROUNDS) {
      const scene = SCENES[id];
      expect(scene.sharp).toContain('#version 300 es');
      expect([scene.vertex, scene.fragment, scene.actors].filter((part) => part === null).length % 3).toBe(0);
      expect(Number.isInteger(actorsOf(id))).toBe(true);
      // No more to draw than the concert has.
      expect(actorsOf(id)).toBeLessThanOrEqual(actorsOf('concert'));
      if (scene.actors) expect(scene.actors().every(Number.isFinite)).toBe(true);
    }
  });

  it('are kept when they are known, and the picture is darkened within limits', () => {
    expect(sanitizeSettings({ background: 'city', backgroundDim: 7 })).toMatchObject({ background: 'city', backgroundDim: 1 });
    expect(sanitizeSettings({ background: 'beach', backgroundDim: '0' })).toMatchObject({ background: 'concert', backgroundDim: 0.5 });
  });
});

it('everything to earn exists, and has the same name in the pickers', async () => {
  const { UNLOCKS } = await vi.importActual<typeof import('../../src/store/unlocks.ts')>('../../src/store/unlocks.ts');
  const themes = Object.fromEntries(THEMES.map(({ name }) => [name, name]));
  const names: Record<string, Readonly<Record<string, string>>> = { skin: SKIN_NAME, effect: EFFECT_NAME, theme: themes };
  for (const { kind, id, name } of UNLOCKS) expect(names[kind]?.[id]).toBe(name);
});
