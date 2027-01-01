import { tuneChart } from '../analysis/tune.ts';
import { MODS } from '../types.ts';
import type { Beatmap, Chart, ChartTune, DifficultyId, ModId, PlayMode } from '../types.ts';

export const MIN_RATE = 0.5;
export const MAX_RATE = 1.5;

export const PLAIN: Readonly<PlayMode> = Object.freeze({ mods: [], rate: 1, seed: 0, tune: null });

export const MOD_INFO: Record<ModId, { name: string; about: string }> = {
  hidden: { name: 'Hidden', about: 'Notes fade out before they reach you.' },
  sudden: { name: 'Sudden', about: 'Notes appear late.' },
  mirror: { name: 'Mirror', about: 'Left and right are swapped.' },
  random: { name: 'Random lanes', about: 'The lanes are shuffled every time.' },
  nolongs: { name: 'No long notes', about: 'Every long note becomes a single hit.' },
  suddendeath: { name: 'Sudden death', about: 'One miss ends the song.' },
};

export const isPlain = (mode: PlayMode): boolean => !mode.mods.length && mode.rate === 1 && !mode.tune;

/** Only runs that are at least as hard as the chart itself can be compared with each other. */
export const countsAsBest = (mode?: PlayMode): boolean =>
  !mode || (mode.rate >= 1 && !mode.tune && !mode.mods.includes('nolongs'));

/** Short names of everything that was changed, e.g. ['Hidden', '1.25x song']. */
export function modeLabels(mode: PlayMode): string[] {
  const labels = mode.mods.map((id) => MOD_INFO[id].name);
  if (mode.rate !== 1) labels.push(`${Number(mode.rate.toFixed(2))}x song`);
  if (mode.tune) labels.push('Changed chart');
  return labels;
}

const clamp = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeTune(raw: unknown): ChartTune | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const step = (v: unknown): number => Math.round(clamp(v, -2, 2, 0));
  const tune = { notes: step(r.notes), holds: step(r.holds), chords: step(r.chords) };
  return tune.notes || tune.holds || tune.chords ? tune : null;
}

/** For modes from storage or from other people. */
export function sanitizeMode(raw: unknown): PlayMode {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const mods: unknown[] = Array.isArray(r.mods) ? r.mods : [];
  return {
    mods: MODS.filter((id) => mods.includes(id)),
    rate: clamp(r.rate, MIN_RATE, MAX_RATE, 1),
    seed: clamp(r.seed, 0, 0xffffffff, 0) >>> 0,
    tune: sanitizeTune(r.tune),
  };
}

/** The chart a run is played with. Its times are always those of the unchanged song. */
export function chartFor(beatmap: Beatmap, difficulty: DifficultyId, mode: PlayMode = PLAIN): Chart {
  return mode.tune ? tuneChart(beatmap, difficulty, mode.tune) : beatmap.charts[difficulty];
}
