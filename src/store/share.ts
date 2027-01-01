import { BACKGROUNDS, COMBO_PLACES, EFFECTS, HIT_SOUNDS, SCORE_PLACES, SKINS, type Settings, type StageColors, type StageShape } from '../types.ts';
import { DEFAULT_COLORS, THEMES, usesTheme } from './colors.ts';
import { DEFAULT_SHAPE, SHAPE_RANGE } from './layout.ts';
import { EFFECT_NAME, lookOf, SKIN_NAME, type Look } from './looks.ts';
import { lockReason } from './unlocks.ts';

/**
 * A look as a short code: what follows the prefix is base64url of
 *   version, skin | effect, hit sound | background, flags, light, darkness, 3 x layout, 12 or 13 x color, CRC-16.
 * Names are stored as their place in the lists of types.ts, which may therefore grow at the end only.
 */
const PREFIX = 'RHY-';
const VERSION = 1;
const HEAD = 9;
const LONGEST = 2000;

/** What a code carries. Pictures and sounds of the player's own never leave the device. */
export type SharedLook = Look & Pick<Settings, 'hitSound'>;

export const sharedLook = (settings: Settings): SharedLook => ({ ...lookOf(settings), hitSound: settings.hitSound });

/** The look with the player's own files replaced by the defaults. */
export function withoutOwn<T extends SharedLook>(look: T): T {
  return {
    ...look,
    skin: look.skin === 'image' ? 'circle' : look.skin,
    background: look.background === 'image' ? 'concert' : look.background,
    hitSound: look.hitSound === 'own' ? 'tick' : look.hitSound,
  };
}

/** The look with everything this player has still to earn replaced by the defaults, and a sentence about each. */
export function withoutLocked<T extends SharedLook>(look: T): { look: T; notes: string[] } {
  const out = { ...look };
  const notes: string[] = [];
  const check = (reason: string | null, note: string, replace: () => void): void => {
    if (reason === null) return;
    notes.push(`${note} ${reason.replace(/\.?$/, '.')}`);
    replace();
  };
  const theme = THEMES.find((t) => usesTheme(look.colors, t.colors));
  if (theme) check(lockReason('theme', theme.name), `The ${theme.name} theme is still locked, so you get the usual colors.`, () => (out.colors = DEFAULT_COLORS));
  check(lockReason('skin', look.skin), `${SKIN_NAME[look.skin]} are still locked, so you get circles.`, () => (out.skin = 'circle'));
  check(lockReason('effect', look.effect), `The effect ${EFFECT_NAME[look.effect]} is still locked, so you get sparks.`, () => (out.effect = 'sparks'));
  return { look: out, notes };
}

const LAYOUT = ['noteSize', 'laneWidth', 'camera'] as const;
const colorsOf = (c: StageColors): string[] => [...c.lanes, c.rims, c.edges, c.floor, ...c.judgements, ...(c.holds === null ? [] : [c.holds])];

export function packLook(settings: SharedLook): string {
  const look = withoutOwn(settings);
  const { layout, colors } = look;
  const bytes = [
    VERSION,
    (SKINS.indexOf(look.skin) << 4) | EFFECTS.indexOf(look.effect),
    (HIT_SOUNDS.indexOf(look.hitSound) << 4) | BACKGROUNDS.indexOf(look.background),
    (Number(look.skinTint) << 7) | (Number(colors.holds !== null) << 6) | (COMBO_PLACES.indexOf(layout.combo) << 3) | SCORE_PLACES.indexOf(layout.score),
    Math.round(look.stageLight * 100),
    Math.round(look.backgroundDim * 100),
    ...LAYOUT.map((key) => Math.round((layout[key] - SHAPE_RANGE[key][0]) / SHAPE_RANGE[key][2])),
  ];
  for (const color of colorsOf(colors)) for (const at of [1, 3, 5]) bytes.push(parseInt(color.slice(at, at + 2), 16));
  const sum = crc16(bytes);
  return PREFIX + toBase64([...bytes, sum >> 8, sum & 255]);
}

/** Reads a code out of whatever was pasted. Nothing in it is trusted. */
export function unpackLook(text: string): { look: SharedLook } | { error: string } {
  const code = /RHY-([\w-]+)/.exec(text.slice(0, LONGEST))?.[1];
  if (!code) return { error: 'This is not a look. A look starts with RHY-.' };
  const bytes = fromBase64(code);
  const broken = { error: 'Part of this look is missing or changed. Copy the whole code again.' };
  if (!bytes || bytes.length < 3) return broken;
  const sum = bytes.pop()! | (bytes.pop()! << 8);
  if (sum !== crc16(bytes)) return broken;
  if (bytes[0] > VERSION) return { error: 'This look comes from a newer Rhythm. Update yours to use it.' };
  const look = bytes[0] === VERSION ? readLook(bytes) : null;
  return look ? { look: withoutOwn(look) } : broken;
}

function readLook(b: readonly number[]): SharedLook | null {
  const tinted = b[3] >> 7 === 1;
  const hasBars = ((b[3] >> 6) & 1) === 1;
  if (b.length !== HEAD + 3 * (hasBars ? 13 : 12)) return null;
  const skin = SKINS[b[1] >> 4];
  const effect = EFFECTS[b[1] & 15];
  const hitSound = HIT_SOUNDS[b[2] >> 4];
  const background = BACKGROUNDS[b[2] & 15];
  const layout = readLayout(b);
  if (!skin || !effect || !hitSound || !background || !layout || b[4] > 100 || b[5] > 100) return null;
  const color = (i: number): string => `#${b.slice(HEAD + 3 * i, HEAD + 3 * i + 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const colors: StageColors = {
    lanes: [color(0), color(1), color(2), color(3)],
    rims: color(4),
    edges: color(5),
    floor: color(6),
    judgements: [color(7), color(8), color(9), color(10), color(11)],
    holds: hasBars ? color(12) : null,
  };
  return { skin, skinTint: tinted, effect, hitSound, background, stageLight: b[4] / 100, backgroundDim: b[5] / 100, layout, colors };
}

function readLayout(b: readonly number[]): StageShape | null {
  const combo = COMBO_PLACES[(b[3] >> 3) & 7];
  const score = SCORE_PLACES[b[3] & 7];
  const layout = { ...DEFAULT_SHAPE, combo, score };
  for (const [i, key] of LAYOUT.entries()) {
    const [min, max, step] = SHAPE_RANGE[key];
    layout[key] = Math.round((min + b[6 + i] * step) * 100) / 100;
    if (layout[key] > max) return null;
  }
  return combo && score ? layout : null;
}

/** Finds every change of up to two bytes in a row, which is any one wrong letter. */
function crc16(bytes: readonly number[]): number {
  let sum = 0xffff;
  for (const byte of bytes) {
    sum ^= byte << 8;
    for (let i = 0; i < 8; i++) sum = ((sum << 1) ^ (sum & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return sum;
}

const toBase64 = (bytes: readonly number[]): string =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

function fromBase64(code: string): number[] | null {
  try {
    const bytes = Array.from(atob(code.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
    // The last letter has bits to spare. Only one way to write them is right.
    return toBase64(bytes) === code ? bytes : null;
  } catch {
    return null;
  }
}
