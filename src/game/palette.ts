import type { StageColors } from '../types.ts';

/** Indices into the colour table. Judgements are Judge + n, lanes Lane + n, bars of holds Hold + n. */
export const C = {
  Highway: 0, Line: 1, Edge: 2, EdgeGlow: 3, Accent: 4, Text: 5, Muted: 6, White: 7, Rim: 8, Judge: 9, Lane: 14, Hold: 18,
} as const;
export const COLORS = 22;

const TEXT = '#dfe9ff';
const MUTED = '#8a96b3';
const ACCENT = '#ffb938';
/** Combo, judgement and rims are light, so the floor below them may not be brighter than this. */
const FLOOR_LUMINANCE = 0.06;

const channels = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const toHex = (rgb: number[]): string => `#${rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
const linear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const encoded = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** Relative luminance as in WCAG, 0 to 1. */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The chosen floor, dimmed if the light text on it would be hard to read. */
export function floorColor(hex: string): string {
  const light = luminance(hex);
  if (light <= FLOOR_LUMINANCE) return hex;
  return toHex(channels(hex).map((v) => encoded((linear(v) * FLOOR_LUMINANCE) / light)));
}

/** Light around an edge line: the same colour with most of its white taken out, as bright as before. */
export function glowColor(hex: string): string {
  const line = channels(hex);
  const white = Math.min(...line) * 0.9377;
  const pure = line.map((v) => (v - white) / (1 - white));
  const gain = Math.max(...line) / Math.max(...pure, 1e-6);
  return toHex(pure.map((v) => v * gain));
}

/** Writes the colours as rgb triples, in the order of C. */
export function fillColors(out: Float32Array, colors: StageColors): void {
  const { lanes, holds, rims, edges, floor, judgements } = colors;
  const table = [
    floorColor(floor), '#ffffff', edges, glowColor(edges), ACCENT, TEXT, MUTED, '#ffffff', rims,
    ...judgements, ...lanes, ...lanes.map((lane) => holds ?? lane),
  ];
  table.forEach((hex, i) => out.set(channels(hex), i * 3));
}
