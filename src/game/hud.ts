import { Glyph } from './atlas.ts';
import type { GlyphAtlas } from './atlas.ts';
import type { StageLayout } from './layout.ts';
import { C } from './palette.ts';
import { Space } from './shaders.ts';

/** What the renderer lends to drawing code outside of it. Like there: integers between functions. */
export interface Pen {
  readonly buf: Float32Array;
  readonly atlas: GlyphAtlas;
  /** Reserves an instance and returns its offset in `buf`. */
  quad(color: number, space?: number): number;
  glyph(slot: number, color: number): number;
}

/** A wide glow along both edges of the highway, under everything else. `level` and `pulse` are 0 to 1000. */
export function drawFeverEdges(pen: Pen, l: StageLayout, level: number, pulse: number): void {
  const { buf: b } = pen;
  const { scale: s } = l;
  const strong = (level / 1000) * (0.75 + (0.25 * pulse) / 1000);
  for (let side = 0; side < 2; side++) {
    const x = l.left + side * 4 * l.lane;
    for (let part = 0; part < 2; part++) {
      const width = (part === 0 ? 16 : 6) * s;
      const o = pen.quad(C.EdgeGlow, Space.Plane);
      b[o] = x - width / 2;
      b[o + 1] = l.top;
      b[o + 2] = width;
      b[o + 3] = l.bottom - l.top;
      b[o + 6] = (part === 0 ? 48 : 14) * s;
      b[o + 7] = 1;
      b[o + 11] = (part === 0 ? 0.5 : 0.7) * strong;
    }
  }
}

/** How far the best run is behind (+) or ahead (-), small, next to the accuracy. */
export function drawGap(pen: Pen, l: StageLayout, gap: number): void {
  const { buf: b, atlas } = pen;
  const { scale: s } = l;
  const color = gap > 0 ? C.Accent : C.Muted;
  const size = l.accuracyText * 0.86;
  const shrink = size / l.accuracyText;
  const step = atlas.advanceAccuracy * shrink;
  const h = atlas.h[Glyph.Accuracy] * shrink;
  const line = l.hudTop + Math.round(l.scoreText * 1.24) + Math.round((l.narrow ? 14 : 30) * s);
  // Below the accuracy, or in front of it where the highway begins right below.
  const y = l.narrow ? line + atlas.h[Glyph.Accuracy] * (1 - shrink) * 0.8 : line + Math.round(l.accuracyText * 1.35);
  let x = l.narrow ? l.hudRight - atlas.w[Glyph.Percent] - atlas.w[Glyph.Dot] - 5 * atlas.advanceAccuracy - 12 * s : l.hudRight;
  let v = gap < 0 ? -gap : gap;
  let o = 0;
  for (let place = 0; place === 0 || v > 0; place++) {
    if (place === 3 || place === 6) {
      const w = (atlas.w[Glyph.Comma] * size) / l.scoreText;
      x -= w;
      o = pen.glyph(Glyph.Comma, color);
      b[o] = x;
      b[o + 1] = y;
      b[o + 2] = w;
      b[o + 3] = (atlas.h[Glyph.Comma] * size) / l.scoreText;
    }
    x -= step;
    o = pen.glyph(Glyph.Accuracy + (v % 10), color);
    b[o] = x;
    b[o + 1] = y;
    b[o + 2] = atlas.w[Glyph.Accuracy + (v % 10)] * shrink;
    b[o + 3] = h;
    v = (v / 10) | 0;
  }
  if (gap === 0) return;
  const arm = size * 0.5;
  const thick = Math.max(1, size * 0.13);
  const middle = y + size * 0.62;
  for (let part = 0; part < (gap > 0 ? 2 : 1); part++) {
    o = pen.quad(color);
    b[o] = x - arm * 0.6 - (part === 0 ? arm : thick) / 2 - 2 * s;
    b[o + 1] = middle - (part === 0 ? thick : arm) / 2;
    b[o + 2] = part === 0 ? arm : thick;
    b[o + 3] = part === 0 ? thick : arm;
  }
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
