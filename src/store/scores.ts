import { countsAsBest, sanitizeMode } from '../game/mode.ts';
import { DIFFICULTIES } from '../types.ts';
import type { DifficultyId, PlayResult } from '../types.ts';
import { readJson, writeJson } from './storage.ts';

const KEY = 'rhythm.scores';
const MAX_RECENT = 50;
const MAX_BESTS = 1000;

/** `errors` can hold thousands of numbers and is only used by the results screen. */
type StoredResult = Omit<PlayResult, 'errors'>;

interface Store {
  best: Record<string, StoredResult>;
  /** Newest first. */
  recent: StoredResult[];
}

const slot = (trackId: string, difficulty: DifficultyId) => `${trackId}|${difficulty}`;
const restore = ({ mode, ...r }: StoredResult): PlayResult => ({ ...r, errors: [], ...(mode && { mode: sanitizeMode(mode) }) });

function valid(value: unknown): value is StoredResult {
  const r = value as StoredResult | null;
  return (
    !!r &&
    typeof r === 'object' &&
    typeof r.trackId === 'string' &&
    DIFFICULTIES.includes(r.difficulty) &&
    [r.score, r.accuracy, r.maxCombo, r.playedAt].every(Number.isFinite) &&
    Array.isArray(r.counts) &&
    r.counts.length === 5 &&
    r.counts.every(Number.isFinite) &&
    typeof r.grade === 'string'
  );
}

function load(): Store {
  const raw = readJson(KEY) as Partial<Store> | null;
  const best: Store['best'] = {};
  if (raw?.best && typeof raw.best === 'object') {
    for (const r of Object.values(raw.best)) if (valid(r)) best[slot(r.trackId, r.difficulty)] = r;
  }
  return { best, recent: Array.isArray(raw?.recent) ? raw.recent.filter(valid) : [] };
}

/** Saves a finished play. `previous` is the best before this play. Runs made easier are kept, but never as a best. */
export function recordResult(result: PlayResult): { isBest: boolean; previous: PlayResult | null } {
  const { errors: _errors, ...stored } = result;
  const store = load();
  const key = slot(result.trackId, result.difficulty);
  const old = store.best[key] ?? null;
  const isBest =
    countsAsBest(result.mode) &&
    (!old || result.score > old.score || (result.score === old.score && result.accuracy > old.accuracy));

  if (isBest) store.best[key] = stored;
  store.recent = [stored, ...store.recent].slice(0, MAX_RECENT);
  const bests = Object.entries(store.best);
  if (bests.length > MAX_BESTS) {
    bests.sort((a, b) => b[1].playedAt - a[1].playedAt);
    store.best = Object.fromEntries(bests.slice(0, MAX_BESTS));
  }
  writeJson(KEY, store);
  return { isBest, previous: old && restore(old) };
}

/** `errors` is always empty on stored results. */
export function bestFor(trackId: string, difficulty: DifficultyId): PlayResult | null {
  const r = load().best[slot(trackId, difficulty)];
  return r ? restore(r) : null;
}

/** The best run on every chart. */
export const bestResults = (): PlayResult[] => Object.values(load().best).map(restore);

/** Latest plays, newest first (at most 50 are kept). */
export function recentResults(limit = MAX_RECENT): PlayResult[] {
  return load().recent.slice(0, limit).map(restore);
}

/** Every result that is still known, oldest first. */
export function allResults(): PlayResult[] {
  const { best, recent } = load();
  const all = new Map([...Object.values(best), ...recent].map((r) => [`${slot(r.trackId, r.difficulty)}|${r.playedAt}`, r]));
  return [...all.values()].sort((a, b) => a.playedAt - b.playedAt).map(restore);
}
