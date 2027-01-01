import type { StageColors } from '../types.ts';

export const DEFAULT_COLORS: Readonly<StageColors> = Object.freeze({
  lanes: ['#4d94ff', '#ffb938', '#ffb938', '#4d94ff'] as StageColors['lanes'],
  holds: null,
  rims: '#ffffff',
  edges: '#dfe9ff',
  floor: '#131a2b',
  judgements: ['#dfe9ff', '#ffb938', '#4fd1b5', '#8a96b3', '#ff6b5e'] as StageColors['judgements'],
});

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
