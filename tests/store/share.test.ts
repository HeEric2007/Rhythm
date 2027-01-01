import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_COLORS, THEMES } from '../../src/store/colors.ts';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../../src/store/settings.ts';
import { packLook, sharedLook, unpackLook, withoutLocked, type SharedLook } from '../../src/store/share.ts';
import { lockReason } from '../../src/store/unlocks.ts';
import { BACKGROUNDS, COMBO_PLACES, EFFECTS, HIT_SOUNDS, SCORE_PLACES, SKINS } from '../../src/types.ts';

vi.mock('../../src/store/unlocks.ts', () => ({ lockReason: vi.fn(() => null) }));
const lock = (...ids: string[]) => vi.mocked(lockReason).mockImplementation((_, id) => (ids.includes(id) ? 'Play more' : null));
beforeEach(() => void lock());

const look = sharedLook(DEFAULT_SETTINGS);
const read = (code: string): SharedLook => {
  const result = unpackLook(code);
  if ('error' in result) throw new Error(result.error);
  return result.look;
};
const error = (code: string): string => {
  const result = unpackLook(code);
  return 'error' in result ? result.error : 'no error';
};

/** Writes any bytes with a right checksum, as somebody could who knows how. */
function forge(change: (bytes: number[]) => void): string {
  const text = packLook(look).slice(4).replaceAll('-', '+').replaceAll('_', '/');
  const bytes = Array.from(atob(text), (c) => c.charCodeAt(0)).slice(0, -2);
  change(bytes);
  let sum = 0xffff;
  for (const byte of bytes) {
    sum ^= byte << 8;
    for (let i = 0; i < 8; i++) sum = ((sum << 1) ^ (sum & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return `RHY-${btoa(String.fromCharCode(...bytes, sum >> 8, sum & 255)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;
}

describe('a look as a code', () => {
  it('comes back as it was, and is short', () => {
    const pick = <T>(list: readonly T[], i: number): T => list[i % list.length];
    for (let i = 0; i < 300; i++) {
      const color = (k: number): string => `#${((i * 7919 + k * 104729) % 0xffffff).toString(16).padStart(6, '0')}`;
      const made = sharedLook(sanitizeSettings({
        skin: pick(SKINS.filter((s) => s !== 'image'), i), skinTint: i % 2 === 0, effect: pick(EFFECTS, i), hitSound: pick(HIT_SOUNDS.filter((s) => s !== 'own'), i),
        background: pick(BACKGROUNDS.filter((s) => s !== 'image'), i), backgroundDim: (i % 21) / 20, stageLight: ((i * 3) % 21) / 20,
        layout: { noteSize: (60 + 5 * (i % 11)) / 100, laneWidth: (70 + 5 * (i % 15)) / 100, camera: (26 + 2 * (i % 28)) / 100, combo: pick(COMBO_PLACES, i), score: pick(SCORE_PLACES, i >> 2) },
        colors: { lanes: [color(0), color(1), color(2), color(3)], holds: i % 3 ? color(4) : null, rims: color(5), edges: color(6), floor: color(7), judgements: [8, 9, 10, 11, 12].map(color) },
      }));
      const code = packLook(made);
      expect(code.length).toBeLessThan(120);
      expect(code).toMatch(/^RHY-[\w-]+$/);
      expect(read(code)).toEqual(made);
    }
  });

  it('is found in a message, with spaces and words around it', () => {
    expect(read(`  Look at this: ${packLook(look)} !\n`)).toEqual(look);
  });

  it('never changes its meaning: these lists may only grow at the end', () => {
    expect(packLook(look)).toBe('RHY-AQAAgEYyCAYITZT__7k4_7k4TZT_____3-n_Exor3-n__7k4T9G1ipaz_2teHic');
    expect(SKINS).toEqual(['circle', 'bar', 'diamond', 'arrow', 'image', 'star', 'hex']);
    expect(EFFECTS).toEqual(['sparks', 'ripples', 'fireworks', 'none', 'petals', 'lightning']);
    expect(HIT_SOUNDS).toEqual(['tick', 'clap', 'drum', 'bell', 'soft', 'own', 'off']);
    expect(BACKGROUNDS).toEqual(['concert', 'space', 'city', 'plain', 'image']);
    expect(COMBO_PLACES).toEqual(['center', 'above', 'side', 'off']);
    expect(SCORE_PLACES).toEqual(['topRight', 'topLeft', 'bottomRight', 'bottomLeft']);
  });

  it('leaves files of the player out', () => {
    const own = { ...look, skin: 'image', background: 'image', hitSound: 'own' } as const;
    expect(read(packLook(own))).toMatchObject({ skin: 'circle', background: 'concert', hitSound: 'tick' });
  });

  it('notices every wrong, missing or extra letter', () => {
    const code = packLook(look);
    for (let i = 4; i < code.length; i++) {
      for (const letter of 'Aq7_') if (code[i] !== letter) expect(error(code.slice(0, i) + letter + code.slice(i + 1))).toMatch(/missing or changed/);
      expect(error(code.slice(0, i) + code.slice(i + 1))).not.toBe('no error');
    }
    expect(error(`${code}A`)).toMatch(/missing or changed/);
  });

  it('says what is wrong in other cases', () => {
    for (const text of ['', 'hello', 'https://example.com', 'RHY-', '<script>']) expect(error(text)).toMatch(/not a look/);
    for (const text of ['RHY-A', 'RHY-AA', `RHY-${'A'.repeat(1990)}`]) expect(error(text)).toMatch(/missing or changed/);
    expect(error(forge((b) => (b[0] = 2)))).toMatch(/newer Rhythm/);
  });

  it('takes nothing that is out of range, however well it is made', () => {
    expect(read(forge(() => {}))).toEqual(look);
    for (const change of [
      (b: number[]) => (b[0] = 0), (b: number[]) => (b[1] = 0xf0), (b: number[]) => (b[1] = 0x0f), (b: number[]) => (b[2] = 0xf0), (b: number[]) => (b[2] = 0x0f),
      (b: number[]) => (b[3] |= 7), (b: number[]) => (b[3] |= 0x38), (b: number[]) => (b[3] |= 0x40), (b: number[]) => (b[4] = 101), (b: number[]) => (b[5] = 255),
      (b: number[]) => (b[6] = 11), (b: number[]) => (b[7] = 200), (b: number[]) => (b[8] = 28), (b: number[]) => b.push(1, 2, 3), (b: number[]) => b.pop(),
    ]) expect(error(forge(change))).toMatch(/missing or changed/);
  });
});

describe('a look with something locked', () => {
  const gold = THEMES.find((t) => t.name === 'Gold')!.colors;
  const made: SharedLook = { ...look, colors: { ...DEFAULT_COLORS, ...gold }, skin: 'star', effect: 'petals', background: 'space' };

  it('is taken as it is once everything is earned', () => {
    expect(withoutLocked(made)).toEqual({ look: made, notes: [] });
  });

  it('gets the defaults in those places, and says so', () => {
    lock('Gold', 'star', 'petals');
    const { look: given, notes } = withoutLocked(made);
    expect(given).toEqual({ ...look, background: 'space' });
    expect(notes).toEqual([
      'The Gold theme is still locked, so you get the usual colors. Play more.',
      'Stars are still locked, so you get circles. Play more.',
      'The effect Petals is still locked, so you get sparks. Play more.',
    ]);
  });
});
