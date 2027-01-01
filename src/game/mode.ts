import { tuneChart } from '../analysis/tune.ts';
import { FOLLOWS, MODS } from '../types.ts';
import type { Beatmap, Chart, ChartTune, DifficultyId, ModId, PlayMode } from '../types.ts';
import { applyMods } from './mods.ts';

export const MIN_RATE = 0.5;
export const MAX_RATE = 1.5;
export const RATE_STEP = 0.05;

export const PLAIN: Readonly<PlayMode> = Object.freeze({ mods: [], rate: 1, seed: 0, tune: null });

export const MOD_INFO: Record<ModId, { name: string; about: string }> = {
  hidden: { name: 'Hidden', about: 'Notes fade out before they reach you.' },
  sudden: { name: 'Sudden', about: 'Notes appear late, when they are already close.' },
  mirror: { name: 'Mirror', about: 'Left and right are swapped.' },
  random: { name: 'Random lanes', about: 'The lanes are shuffled, in a new way each time.' },
  nolongs: { name: 'No long notes', about: 'Every long note becomes a single hit.' },
  suddendeath: { name: 'Sudden death', about: 'One miss ends the song.' },
};

export const isPlain = (mode: PlayMode): boolean => !mode.mods.length && mode.rate === 1 && !mode.tune;

/** Only runs that are at least as hard as the chart itself can be compared with each other. */
export const countsAsBest = (mode?: PlayMode): boolean =>
  !mode || (mode.rate >= 1 && !mode.tune && !mode.mods.includes('nolongs'));

/** Why a run can't become a best, or null when it can. */
export function whyNotBest(mode?: PlayMode): string | null {
  if (!mode || countsAsBest(mode)) return null;
  const reasons = [
    mode.rate < 1 && 'the song is slower',
    mode.mods.includes('nolongs') && 'there are no long notes',
    mode.tune && 'the chart was changed',
  ].filter((r) => r);
  return `This won't count as a best, because ${reasons.join(' and ')}.`;
}

/** Short names of everything that was changed, e.g. ['Hidden', '1.25x song']. */
export function modeLabels(mode: PlayMode): string[] {
  const labels = mode.mods.map((id) => MOD_INFO[id].name);
  if (mode.rate !== 1) labels.push(`${Number(mode.rate.toFixed(2))}x song`);
  if (mode.tune?.follow) labels.push(mode.tune.follow === 'vocals' ? 'Vocals chart' : 'Drums chart');
  if (mode.tune && (mode.tune.notes || mode.tune.holds || mode.tune.chords)) labels.push('Changed chart');
  return labels;
}

const clamp = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeTune(raw: unknown): ChartTune | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const step = (v: unknown): number => Math.round(clamp(v, -2, 2, 0));
  const tune: ChartTune = { notes: step(r.notes), holds: step(r.holds), chords: step(r.chords) };
  const follow = FOLLOWS.find((f) => f === r.follow);
  if (follow) tune.follow = follow;
  return follow || tune.notes || tune.holds || tune.chords ? tune : null;
}

/** For modes from storage or from other people. */
export function sanitizeMode(raw: unknown): PlayMode {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const mods: unknown[] = Array.isArray(r.mods) ? r.mods : [];
  return {
    mods: MODS.filter((id) => mods.includes(id)),
    rate: Math.round(clamp(r.rate, MIN_RATE, MAX_RATE, 1) / RATE_STEP) / (1 / RATE_STEP),
    seed: clamp(r.seed, 0, 0xffffffff, 0) >>> 0,
    tune: sanitizeTune(r.tune),
  };
}

/** The chart a run is played with. Its times are always those of the unchanged song. */
export function chartFor(beatmap: Beatmap, difficulty: DifficultyId, mode: PlayMode = PLAIN): Chart {
  const chart = mode.tune ? tuneChart(beatmap, difficulty, mode.tune) : beatmap.charts[difficulty];
  return applyMods(chart, mode.mods, mode.seed);
}
