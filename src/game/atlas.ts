import { JUDGEMENTS } from '../types.ts';
import type { StageLayout } from './layout.ts';

export const FONT_FAMILY = '"Archivo Variable", system-ui, sans-serif';

/** Glyph slots. Digits are consecutive so that a digit is `base + value`. */
export const Glyph = {
  Big: 0,
  Score: 10,
  Comma: 20,
  Accuracy: 21,
  Dot: 31,
  Percent: 32,
  Word: 33,
  Early: 38,
  Late: 39,
  Count: 40,
  /** D, C, B, A, S, SS. */
  Rank: 44,
  /** C, B, A, S, small. */
  Mark: 50,
  Combo: 54,
} as const;
const TOTAL = 55;
const PAD = 2;

/** All text of the stage in one texture, drawn once per layout. */
export class GlyphAtlas {
  /** Per glyph: u0, v0, u1, v1. */
  readonly uv = new Float32Array(TOTAL * 4);
  readonly w = new Float32Array(TOTAL);
  readonly h = new Float32Array(TOTAL);
  /** Distance from one digit to the next: equal for all digits of a size. */
  advanceBig = 0;
  advanceScore = 0;
  advanceAccuracy = 0;
  readonly canvas = document.createElement('canvas');
  /** What the texture shows now. */
  private drawn = '';

  /** False when there is nothing new: writing every glyph again takes longer than a frame. */
  draw(layout: StageLayout): boolean {
    const { comboText, scoreText, accuracyText, wordText, smallText, labelText, bigText } = layout;
    const key = [document.fonts.check(font(40)), comboText, scoreText, accuracyText, wordText, smallText, labelText, bigText].join();
    if (key === this.drawn) return false;
    this.drawn = key;
    const g = this.canvas.getContext('2d', { willReadFrequently: true })!;
    const texts: string[] = [];
    const sizes: number[] = [];
    const cells: number[] = [];
    const add = (text: string, size: number, cell = 0): void => {
      texts.push(text);
      sizes.push(size);
      cells.push(cell);
    };
    const digitWidth = (size: number): number => {
      g.font = font(size);
      let w = 0;
      for (let d = 0; d < 10; d++) w = Math.max(w, g.measureText(String(d)).width);
      return Math.ceil(w);
    };
    this.advanceBig = digitWidth(layout.comboText);
    this.advanceScore = digitWidth(layout.scoreText);
    this.advanceAccuracy = digitWidth(layout.accuracyText);
    for (let d = 0; d < 10; d++) add(String(d), layout.comboText, this.advanceBig);
    for (let d = 0; d < 10; d++) add(String(d), layout.scoreText, this.advanceScore);
    add(',', layout.scoreText);
    for (let d = 0; d < 10; d++) add(String(d), layout.accuracyText, this.advanceAccuracy);
    add('.', layout.accuracyText);
    add('%', layout.accuracyText);
    for (const j of JUDGEMENTS) add(j === 'ok' ? 'OK' : j[0].toUpperCase() + j.slice(1), layout.wordText);
    add('Early', layout.smallText);
    add('Late', layout.smallText);
    const count = Math.round(layout.bigText * 1.5);
    const countCell = digitWidth(count);
    for (let d = 0; d < 4; d++) add(String(d), count, countCell);

    for (const r of ['D', 'C', 'B', 'A', 'S', 'SS']) add(r, Math.round(layout.scoreText * 1.55));
    for (const r of ['C', 'B', 'A', 'S']) add(r, layout.labelText);
    add('Combo', layout.smallText);

    const limit = 2048;
    const xs: number[] = [];
    const ys: number[] = [];
    let x = PAD;
    let y = PAD;
    let row = 0;
    for (let i = 0; i < TOTAL; i++) {
      g.font = font(sizes[i]);
      this.w[i] = cells[i] || Math.ceil(g.measureText(texts[i]).width);
      this.h[i] = Math.ceil(sizes[i] * 1.24);
      if (x + this.w[i] + PAD > limit) {
        x = PAD;
        y += row + PAD;
        row = 0;
      }
      xs.push(x);
      ys.push(y);
      x += this.w[i] + PAD * 2;
      row = Math.max(row, this.h[i]);
    }
    const height = y + row + PAD;
    this.canvas.width = limit; // also clears
    this.canvas.height = height;
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    for (let i = 0; i < TOTAL; i++) {
      g.font = font(sizes[i]);
      g.fillText(texts[i], xs[i] + this.w[i] / 2, ys[i] + Math.round(sizes[i] * 0.96));
      this.uv[i * 4] = xs[i] / limit;
      this.uv[i * 4 + 1] = ys[i] / height;
      this.uv[i * 4 + 2] = (xs[i] + this.w[i]) / limit;
      this.uv[i * 4 + 3] = (ys[i] + this.h[i]) / height;
    }
    return true;
  }
}

const font = (px: number): string => `700 ${px}px ${FONT_FAMILY}`;

/** Resolves once the face is usable; gives up after a second and uses the fallback. */
export async function loadStageFont(): Promise<void> {
  const wait = document.fonts.load(`700 40px ${FONT_FAMILY}`, '0123456789Perfect').catch(() => undefined);
  await Promise.race([wait, new Promise((done) => setTimeout(done, 1000))]);
}
