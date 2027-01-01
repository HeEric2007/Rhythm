import type { SkinId } from '../types.ts';
import { Kind } from './shaders.ts';

export interface SkinShape {
  /** What the shader cuts out, per lane. */
  kinds: readonly [number, number, number, number];
  /** Shares of the width of a note. */
  height: number;
  corner: number;
  /** How much narrower long notes are on each side: the body, and the shape at its end. */
  body: number;
  tail: number;
  /** 0 = one plain color, otherwise how much light plays on the note. */
  shine: number;
}

const same = (kind: number): SkinShape['kinds'] => [kind, kind, kind, kind];
const CIRCLE: SkinShape = { kinds: same(Kind.Box), height: 1, corner: 0.5, body: 0.11, tail: 0.11, shine: 0 };

/** Every note is as wide as its target and has its middle on the line of its time, whatever it looks like. */
export const SKIN_SHAPES: Readonly<Record<SkinId, SkinShape>> = {
  circle: CIRCLE,
  image: CIRCLE,
  bar: { kinds: same(Kind.Box), height: 0.36, corner: 0.1, body: 0.11, tail: 0.11, shine: 0 },
  diamond: { kinds: same(Kind.Diamond), height: 1, corner: 0.09, body: 0.13, tail: 0.11, shine: 0 },
  arrow: { kinds: [Kind.Arrow, Kind.Arrow + 1, Kind.Arrow + 2, Kind.Arrow + 3], height: 1, corner: 0, body: 0.24, tail: 0.11, shine: 0 },
  star: { kinds: same(Kind.Star), height: 1, corner: 0.07, body: 0.25, tail: 0.09, shine: 0.22 },
  hex: { kinds: same(Kind.Hex), height: 1, corner: 0.05, body: 0.13, tail: 0.11, shine: 0.26 },
};
