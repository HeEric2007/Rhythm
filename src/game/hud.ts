import type { GlyphAtlas } from './atlas.ts';
import type { StageLayout } from './layout.ts';
import { C } from './palette.ts';

/** What the renderer lends to drawing code outside of it. Like there: integers between functions. */
export interface Pen {
  readonly buf: Float32Array;
  readonly atlas: GlyphAtlas;
  /** Reserves an instance and returns its offset in `buf`. */
  quad(color: number, space?: number): number;
  glyph(slot: number, color: number): number;
}

/** Below this much the bar is red. */
const LOW = 250;

/** A bar next to the timing bar, where the player is looking anyway. `value` and `beat` are 0 to 1000. */
export function drawHealth(pen: Pen, l: StageLayout, value: number, beat: number): void {
  const { buf: b } = pen;
  const { scale: s } = l;
  const half = l.lane * 1.25;
  const x = l.left + l.lane * 2 - half;
  const y = Math.min(l.errorBar + l.dir * 15 * s, l.height - 7 * s);
  const low = value < LOW;
  const color = low ? C.Judge + 4 : C.Text;
  let o = pen.quad(C.Highway);
  b[o] = x - 2 * s;
  b[o + 1] = y - 4.5 * s;
  b[o + 2] = 2 * half + 4 * s;
  b[o + 3] = 9 * s;
  b[o + 4] = 4.5 * s;
  b[o + 11] = 0.8;
  o = pen.quad(color);
  b[o] = x;
  b[o + 1] = y - 2.5 * s;
  b[o + 2] = 2 * half;
  b[o + 3] = 5 * s;
  b[o + 4] = 2.5 * s;
  b[o + 11] = 0.18;
  if (value > 0) {
    o = pen.quad(color);
    b[o] = x;
    b[o + 1] = y - 2.5 * s;
    b[o + 2] = (2 * half * value) / 1000;
    b[o + 3] = 5 * s;
    b[o + 4] = 2.5 * s;
    b[o + 11] = low ? 0.75 + (0.25 * beat) / 1000 : 0.9;
  }
  // A small cross says what it is.
  for (let arm = 0; arm < 2; arm++) {
    o = pen.quad(color);
    const w = (arm === 0 ? 11 : 4) * s;
    const h = (arm === 0 ? 4 : 11) * s;
    b[o] = x - 14 * s - w / 2;
    b[o + 1] = y - h / 2;
    b[o + 2] = w;
    b[o + 3] = h;
    b[o + 11] = 0.9;
  }
}
