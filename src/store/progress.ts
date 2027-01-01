import { countsAsBest, MAX_RATE } from '../game/mode.ts';
import { GRADES } from '../game/judge.ts';
import { xpFor } from '../game/xp.ts';
import { DIFFICULTIES, MODS } from '../types.ts';
import type { DifficultyId, Grade, ModId, PlayResult } from '../types.ts';
import { allResults } from './scores.ts';
import { readJson, writeJson } from './storage.ts';
import { baseId } from './track-id.ts';

const KEY = 'rhythm.progress';
const MAX_HISTORY = 60;
const MAX_SONGS = 100;

/** Totals over everything that was ever played to the end. They only ever grow. */
export interface Progress {
  xp: number;
  plays: number;
  notes: number;
  /** Time spent playing. */
  ms: number;
  /** From here on only runs that were not made easier. */
  combo: number;
  grades: Record<Grade, number>;
  /** Runs with a C or better. */
  clears: Record<DifficultyId, number>;
  fullCombos: Record<DifficultyId, number>;
  /** Used in a run with a C or better, as is the fastest song. */
  mods: ModId[];
  fastest: number;
  /** Daily challenges completed. */
  dailies: number;
  /** Ids of the songs played, for counting them. */
  songs: string[];
  /** Oldest first. */
  history: { at: number; accuracy: number }[];
}

/** One finished run, with what the result alone does not say. */
export interface Played {
  result: PlayResult;
  /** Of the chart as it was played. */
  notes: number;
  stars: number;
  ms: number;
  /** Completes the daily challenge of a day. */
  daily?: boolean;
}

const record = <K extends string>(keys: readonly K[], value: (key: K) => number): Record<K, number> =>
  Object.fromEntries(keys.map((k) => [k, value(k)])) as Record<K, number>;

const NONE = record(DIFFICULTIES, () => 0);
const EMPTY: Progress = {
  xp: 0, plays: 0, notes: 0, ms: 0, combo: 0, grades: record(GRADES, () => 0), clears: NONE, fullCombos: NONE, mods: [], fastest: 1, dailies: 0, songs: [], history: [],
};

const hits = ({ errors, counts }: PlayResult): number => errors.length || counts[0] + counts[1] + counts[2] + counts[3];

/** Every song can be sat through, so clearing one takes a C. */
export const isCleared = (result: PlayResult): boolean => countsAsBest(result.mode) && result.grade !== 'D';

const plusOne = <K extends string>(counts: Record<K, number>, key: K, when: boolean): Record<K, number> =>
  when ? { ...counts, [key]: counts[key] + 1 } : counts;

export function addRun(p: Progress, { result, notes, stars, ms, daily = false }: Played): Progress {
  const { accuracy, maxCombo, grade, playedAt, trackId, difficulty, mode } = result;
  const fair = countsAsBest(mode);
  const cleared = isCleared(result);
  const song = baseId(trackId);
  return {
    xp: p.xp + xpFor({ accuracy, notes, stars }),
    plays: p.plays + 1,
    notes: p.notes + hits(result),
    ms: p.ms + Math.round(ms),
    combo: fair ? Math.max(p.combo, maxCombo) : p.combo,
    grades: plusOne(p.grades, grade, fair),
    clears: plusOne(p.clears, difficulty, cleared),
    fullCombos: plusOne(p.fullCombos, difficulty, fair && result.fullCombo),
    mods: cleared && mode ? MODS.filter((id) => p.mods.includes(id) || mode.mods.includes(id)) : p.mods,
    fastest: cleared && mode ? Math.max(p.fastest, mode.rate) : p.fastest,
    dailies: p.dailies + (daily ? 1 : 0),
    songs: p.songs.includes(song) || p.songs.length >= MAX_SONGS ? p.songs : [...p.songs, song],
    history: fair ? [...p.history, { at: playedAt, accuracy: Math.round(accuracy * 1e4) / 1e4 }].slice(-MAX_HISTORY) : p.history,
  };
}

/** Results from before there were levels do not say what the chart was like, so typical values stand in. */
export const TYPICAL: Record<DifficultyId, { stars: number; nps: number }> = {
  easy: { stars: 1, nps: 2.3 },
  normal: { stars: 1.8, nps: 4.5 },
  hard: { stars: 2.7, nps: 6.8 },
  expert: { stars: 3.6, nps: 8.8 },
};

export const fromResults = (results: PlayResult[]): Progress =>
  results.reduce((p, result) => {
    const { stars, nps } = TYPICAL[result.difficulty];
    const notes = result.counts.reduce((a, b) => a + b, 0);
    return addRun(p, { result, notes, stars, ms: (notes / nps) * 1000 });
  }, EMPTY);

function sanitize(raw: object): Progress {
  const r = raw as Record<string, unknown>;
  const whole = (v: unknown): number => (typeof v === 'number' && v > 0 && v < 1e15 ? Math.floor(v) : 0);
  const each = <K extends string>(keys: readonly K[], v: unknown): Record<K, number> => record(keys, (k) => whole((v as Record<K, unknown> | null)?.[k]));
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  return {
    xp: whole(r.xp),
    plays: whole(r.plays),
    notes: whole(r.notes),
    ms: whole(r.ms),
    combo: whole(r.combo),
    grades: each(GRADES, r.grades),
    clears: each(DIFFICULTIES, r.clears),
    fullCombos: each(DIFFICULTIES, r.fullCombos),
    mods: MODS.filter((id) => list(r.mods).includes(id)),
    fastest: typeof r.fastest === 'number' && r.fastest > 1 ? Math.min(MAX_RATE, r.fastest) : 1,
    dailies: whole(r.dailies),
    songs: [...new Set(list(r.songs).filter((id): id is string => typeof id === 'string' && id.length <= 64))].slice(0, MAX_SONGS),
    history: (list(r.history) as Partial<Progress['history'][number]>[])
      .filter((h): h is Progress['history'][number] => !!h && whole(h.at) > 0 && typeof h.accuracy === 'number' && h.accuracy >= 0 && h.accuracy <= 1)
      .slice(-MAX_HISTORY)
      .map(({ at, accuracy }) => ({ at, accuracy })),
  };
}

/** Starts, once, from the scores of earlier versions. */
export function getProgress(): Progress {
  const raw = readJson(KEY);
  if (raw && typeof raw === 'object') return sanitize(raw);
  const start = fromResults(allResults());
  writeJson(KEY, start);
  return start;
}

/** Call this before the run is added to the scores, or the first run ever would count twice. */
export function recordRun(played: Played): { before: Progress; after: Progress } {
  const before = getProgress();
  const after = addRun(before, played);
  writeJson(KEY, after);
  return { before, after };
}

