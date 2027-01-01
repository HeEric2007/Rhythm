import type { StageColors } from '../types.ts';

export const DEFAULT_COLORS: Readonly<StageColors> = Object.freeze({
  lanes: ['#4d94ff', '#ffb938', '#ffb938', '#4d94ff'] as StageColors['lanes'],
  holds: null,
  rims: '#ffffff',
  edges: '#dfe9ff',
  floor: '#131a2b',
  judgements: ['#dfe9ff', '#ffb938', '#4fd1b5', '#8a96b3', '#ff6b5e'] as StageColors['judgements'],
});

/** Judgement colours have a meaning of their own, so a theme leaves them alone. */
export type Theme = Omit<StageColors, 'judgements'>;

const theme = (lanes: StageColors['lanes'], edges: string, floor: string, rims = '#ffffff'): Theme => ({ lanes, holds: null, rims, edges, floor });
const pair = (outer: string, inner: string): StageColors['lanes'] => [outer, inner, inner, outer];

export const THEMES: readonly { name: string; colors: Theme }[] = [
  { name: 'Classic', colors: theme(DEFAULT_COLORS.lanes, DEFAULT_COLORS.edges, DEFAULT_COLORS.floor) },
  { name: 'Sakura', colors: theme(pair('#ff6fae', '#8ee6d8'), '#ffb3d4', '#22132a') },
  { name: 'Aurora', colors: theme(pair('#2fd69a', '#a684ff'), '#8af5d0', '#0d1f26') },
  { name: 'Ember', colors: theme(pair('#ff5a3c', '#ffd25e'), '#ffb08a', '#22120f') },
  { name: 'Rainbow', colors: theme(['#ff5470', '#ffc43d', '#3ddc97', '#4f9dff'], '#d9c2ff', '#15142a') },
  { name: 'Mono', colors: theme(pair('#b9c3d8', '#5d6a86'), '#e8ecf5', '#14161d') },
  // Earned by playing.
  { name: 'Neon', colors: theme(pair('#ff2bd1', '#12e6ff'), '#c77dff', '#0f0822') },
  { name: 'Gold', colors: theme(pair('#ffd04a', '#c9771c'), '#ffe08f', '#19130a', '#fff4d6') },
  { name: 'Midnight', colors: theme(pair('#4f5dff', '#c3d0ff'), '#7f8dff', '#070a18') },
];

export const usesTheme = (colors: StageColors, { lanes, holds, rims, edges, floor }: Theme): boolean =>
  colors.holds === holds && colors.rims === rims && colors.edges === edges && colors.floor === floor && lanes.every((lane, i) => lane === colors.lanes[i]);

const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** Colours of `raw` that are usable; everything else comes from `base`. */
export function sanitizeColors(raw: unknown, base: StageColors = DEFAULT_COLORS): StageColors {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const one = (value: unknown, fallback: string): string => (isColor(value) ? value.toLowerCase() : fallback);
  const list = <T extends string[]>(value: unknown, fallback: T): T =>
    fallback.map((f, i) => one(Array.isArray(value) ? value[i] : undefined, f)) as T;
  return {
    lanes: list(r.lanes, base.lanes),
    holds: r.holds === null || isColor(r.holds) ? (r.holds?.toLowerCase() ?? null) : base.holds,
    rims: one(r.rims, base.rims),
    edges: one(r.edges, base.edges),
    floor: one(r.floor, base.floor),
    judgements: list(r.judgements, base.judgements),
  };
}
