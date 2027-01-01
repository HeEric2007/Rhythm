import { createRng } from '../analysis/util.ts';
import { PLAIN, sanitizeMode } from '../game/mode.ts';
import { DIFFICULTIES } from '../types.ts';
import type { DifficultyId, PlayMode, PlayResult, TrackMeta } from '../types.ts';
import { isCleared } from './progress.ts';
import { readJson, writeJson } from './storage.ts';

const KEY = 'rhythm.daily';

export interface DailyPick {
  /** YYYY-MM-DD where the player is. */
  day: string;
  trackId: string;
  title: string;
  difficulty: DifficultyId;
  mode: PlayMode;
}

type Best = Pick<PlayResult, 'score' | 'accuracy' | 'grade'>;

interface Store {
  pick: DailyPick | null;
  /** Of the picked day. */
  best: Best | null;
  /** Last day whose challenge was completed, and how many in a row led up to it. */
  doneOn: string | null;
  streak: number;
}

const pad = (n: number): string => String(n).padStart(2, '0');
export const dayOf = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** At noon, where no change to or from summer time can move it to another day. */
function neighbor(day: string, by: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return dayOf(new Date(y, m - 1, d + by, 12));
}

export const untilMidnight = (now: Date): number => new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();

const change = (mods: PlayMode['mods'], rate = 1): PlayMode => ({ ...PLAIN, mods, rate });
const GENTLE = [change(['mirror']), change(['sudden']), change([], 1.1), change(['random']), change(['mirror'], 1.05)];
/** Nothing that makes the song easier, and nothing that ends it early. */
const TOUGH = [...GENTLE, change(['hidden']), change(['hidden', 'mirror']), change(['sudden', 'random']), change([], 1.2), change(['hidden'], 1.1), change([], 1.25)];

function sanitize(raw: unknown, today: string): Store {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v);
  const pick = r.pick as Partial<DailyPick> | null;
  const best = r.best as Partial<Best> | null;
  const usable = !!pick && isDay(pick.day) && typeof pick.trackId === 'string' && typeof pick.title === 'string' && DIFFICULTIES.includes(pick.difficulty!);
  // A clock that was once set to the future must not end the challenges for good.
  const doneOn = isDay(r.doneOn) && r.doneOn <= neighbor(today, 1) ? r.doneOn : null;
  return {
    pick: usable ? { day: pick.day!, trackId: pick.trackId!, title: pick.title!, difficulty: pick.difficulty!, mode: sanitizeMode(pick.mode) } : null,
    best: usable && best && Number.isFinite(best.score) && Number.isFinite(best.accuracy) && typeof best.grade === 'string' ? (best as Best) : null,
    doneOn,
    streak: doneOn && typeof r.streak === 'number' && r.streak >= 1 ? Math.floor(Math.min(r.streak, 1e5)) : 0,
  };
}

/** About what the player has been choosing lately, a step up when it goes well and a step down when it does not. */
function difficultyFor(recent: PlayResult[], chance: number): DifficultyId {
  const last = recent.slice(0, 10);
  if (!last.length) return 'easy';
  const mean = (of: (r: PlayResult) => number): number => last.reduce((sum, r) => sum + of(r), 0) / last.length;
  const accuracy = mean((r) => r.accuracy);
  const level = mean((r) => DIFFICULTIES.indexOf(r.difficulty)) + (accuracy > 0.93 ? 0.5 : accuracy < 0.75 ? -0.5 : 0);
  return DIFFICULTIES[Math.min(3, Math.max(0, Math.floor(level + chance)))];
}

export interface Daily extends DailyPick {
  best: Best | null;
  done: boolean;
  /** Days in a row, today included once it is done. */
  streak: number;
}

/**
 * The challenge of `now`'s day. It is chosen once and then kept, so it stays the same when the library or the
 * player's form changes during the day. Only when its song is gone is there a new one.
 */
export function dailyFor(songs: readonly TrackMeta[], recent: PlayResult[], now = new Date()): Daily {
  const day = dayOf(now);
  const store = sanitize(readJson(KEY), day);
  let { pick, best } = store;
  if (pick?.day !== day || (pick.trackId !== 'demo' && !songs.some((s) => s.id === pick!.trackId))) {
    const rng = createRng(Number(day.replaceAll('-', '')));
    rng();
    const sorted = [...songs].sort((a, b) => (a.id < b.id ? -1 : 1));
    // Not the song of the day before again, if there is another one.
    const fresh = sorted.length > 1 ? sorted.filter((s) => s.id !== pick?.trackId) : sorted;
    const song = fresh[Math.floor(rng() * fresh.length)] ?? { id: 'demo', title: 'First Light' };
    const difficulty = difficultyFor(recent, rng());
    const changes = difficulty === 'easy' || difficulty === 'normal' ? GENTLE : TOUGH;
    const mode = { ...changes[Math.floor(rng() * changes.length)], seed: Math.floor(rng() * 2 ** 32) };
    pick = { day, trackId: song.id, title: song.title, difficulty, mode };
    best = null;
    writeJson(KEY, { ...store, pick, best });
  }
  const alive = store.doneOn === day || store.doneOn === neighbor(day, -1);
  return { ...pick, best, done: store.doneOn === day, streak: alive ? store.streak : 0 };
}

export interface DailyOutcome {
  /** Completed by this very run. */
  completed: boolean;
  done: boolean;
  streak: number;
}

/** `day` is the one the run was started on, so finishing after midnight still counts. */
export function recordDaily(day: string, result: PlayResult, now = new Date()): DailyOutcome {
  const store = sanitize(readJson(KEY), dayOf(now));
  const { score, accuracy, grade, trackId } = result;
  if (store.pick?.day === day && store.pick.trackId === trackId && (!store.best || score > store.best.score)) store.best = { score, accuracy, grade };
  const completed = isCleared(result) && (!store.doneOn || day > store.doneOn);
  if (completed) {
    store.streak = store.doneOn === neighbor(day, -1) ? store.streak + 1 : 1;
    store.doneOn = day;
  }
  writeJson(KEY, store);
  return { completed, done: store.doneOn === day, streak: store.streak };
}
