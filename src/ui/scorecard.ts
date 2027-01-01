import { FONT_FAMILY } from '../game/atlas.ts';
import { modeLabels } from '../game/mode.ts';
import type { ArtSource } from '../game/scenery.ts';
import { getSettings } from '../store/settings.ts';
import { isShared } from '../store/track-id.ts';
import { JUDGEMENTS, type PlayResult, type TrackMeta } from '../types.ts';
import { number, percent } from './dom.ts';

export const W = 1200;
export const H = 630;
export const EDGE = 64;
const COVER = { w: 320, h: 180, x: W - EDGE - 320, y: EDGE };

export const TEXT = '#eef3ff';
export const MUTED = '#b4bfdc';
export const ICE = '#dfe9ff';
export const AMBER = '#ffb938';
const GROUND = '13 18 32';

export const font = (px: number, weight = 650, wide = false): string => `${weight} ${wide ? 'expanded ' : ''}${px}px ${FONT_FAMILY}`;

const sizeOf = (art: ArtSource): [number, number] => (art instanceof HTMLImageElement ? [art.naturalWidth, art.naturalHeight] : [art.width, art.height]) as [number, number];

/** Fills the box like `object-fit: cover`. */
export function cover(g: CanvasRenderingContext2D, art: ArtSource, x: number, y: number, w: number, h: number): void {
  const [aw, ah] = sizeOf(art);
  const scale = Math.max(w / aw, h / ah);
  g.drawImage(art, (aw - w / scale) / 2, (ah - h / scale) / 2, w / scale, h / scale, x, y, w, h);
}

/** A tiny copy that is doubled again and again. Unlike `filter: blur()` on a canvas, every browser can do it. */
function blurred(art: ArtSource): HTMLCanvasElement {
  const step = (w: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = Math.round((w * H) / W);
    return [canvas, canvas.getContext('2d')!];
  };
  // Halving first, or the tiny copy would be made of single pixels.
  let [from, g] = step(320);
  cover(g, art, 0, 0, from.width, from.height);
  for (const w of [160, 80, 40, 20, 10, 20, 40, 80, 160, 320]) {
    const [to, next] = step(w);
    next.drawImage(from, 0, 0, to.width, to.height);
    from = to;
  }
  return from;
}

export function fitted(g: CanvasRenderingContext2D, text: string, width: number): string {
  if (g.measureText(text).width <= width) return text;
  const letters = [...text];
  while (letters.length && g.measureText(`${letters.join('')}…`).width > width) letters.pop();
  return `${letters.join('').trimEnd()}…`;
}

/** A result as a picture for chats and posts. Only reads; nothing in it says who played. */
export async function drawScoreCard(canvas: HTMLCanvasElement, { meta, chart, result, daily, art }: { meta: TrackMeta; chart: string; result: PlayResult; daily: boolean; art: ArtSource }): Promise<void> {
  await Promise.all([font(40), font(40, 900, true)].map((f) => document.fonts.load(f))).catch(() => undefined);
  const g = canvas.getContext('2d')!;
  const write = (text: string, x: number, y: number, f: string, color: string, width = Infinity): number => {
    g.font = f;
    g.fillStyle = color;
    const shown = fitted(g, text, width);
    g.fillText(shown, x, y);
    return g.measureText(shown).width;
  };

  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(blurred(art), 0, 0, W, H);
  const shade = g.createLinearGradient(0, 0, W, H);
  shade.addColorStop(0, `rgb(${GROUND} / 0.94)`);
  shade.addColorStop(0.6, `rgb(${GROUND} / 0.84)`);
  shade.addColorStop(1, `rgb(${GROUND} / 0.72)`);
  g.fillStyle = shade;
  g.fillRect(0, 0, W, H);

  g.save();
  g.shadowColor = 'rgb(0 0 0 / 0.45)';
  g.shadowBlur = 40;
  g.shadowOffsetY = 12;
  g.fillStyle = '#131a2b';
  g.beginPath();
  g.roundRect(COVER.x, COVER.y, COVER.w, COVER.h, 10);
  g.fill();
  g.shadowColor = 'transparent';
  g.clip();
  cover(g, art, COVER.x, COVER.y, COVER.w, COVER.h);
  g.restore();

  const left = COVER.x - EDGE - 48;
  g.textBaseline = 'alphabetic';
  write(meta.title, EDGE, 106, font(46, 800), TEXT, left);
  if (meta.artist) write(meta.artist, EDGE, 148, font(27, 500), MUTED, left);

  const good = result.grade === 'S' || result.grade === 'SS';
  g.save();
  if (good) {
    g.shadowColor = 'rgb(255 185 56 / 0.35)';
    g.shadowBlur = 60;
  }
  g.letterSpacing = '-14px';
  const gradeWidth = write(result.grade, EDGE - 10, 414, font(290, 900, true), good ? AMBER : ICE);
  g.restore();

  const x = EDGE + gradeWidth + 36;
  const room = W - EDGE - x;
  const big = result.grade === 'SS' ? 84 : 96;
  write(number(result.score), x, 346, font(big, 800, true), TEXT, room);
  const line = write(`${percent(result.accuracy)} accuracy`, x, 404, font(34, 600), TEXT, room);
  const combo = result.fullCombo ? 'Full combo' : `${number(result.maxCombo)}× best combo`;
  write(combo, x + line + 28, 404, font(34, 600), result.fullCombo ? AMBER : MUTED, room - line - 28);

  // How the hits are spread, as one bar.
  const total = Math.max(1, result.counts.reduce((a, b) => a + b, 0));
  const { judgements } = getSettings().colors;
  const width = W - 2 * EDGE;
  g.save();
  g.beginPath();
  g.roundRect(EDGE, 466, width, 12, 6);
  g.clip();
  let at = EDGE;
  JUDGEMENTS.forEach((_, i) => {
    const w = (result.counts[i] / total) * width;
    g.fillStyle = judgements[i];
    g.fillRect(at, 466, w, 12);
    at += w;
  });
  g.restore();
  const names = ['Perfect', 'Great', 'Good', 'OK', 'Miss'];
  at = EDGE;
  result.counts.forEach((count, i) => {
    g.fillStyle = judgements[i];
    g.fillRect(at, 498, 14, 14);
    at += 22 + write(`${names[i]} ${number(count)}`, at + 22, 512, font(21, 550), MUTED) + 28;
  });

  const mark = font(30, 800, true);
  g.font = mark;
  const markWidth = g.measureText('Rhythm').width;
  write('Rhythm', W - EDGE - markWidth, H - 56, mark, TEXT);
  const about = [daily && 'Daily challenge', isShared(meta.id) && 'Shared chart', chart, ...(result.mode ? modeLabels(result.mode) : [])].filter(Boolean).join('  ·  ');
  const space = width - markWidth - 48;
  let size = 27;
  for (g.font = font(size); size > 18 && g.measureText(about).width > space; g.font = font(size)) size--;
  write(about, EDGE, H - 56, font(size), ICE, space);
}
