import type { Run } from '../app/run.ts';
import { demoBeatmap, type Song } from '../app/song.ts';
import { chartFor, countsAsBest } from '../game/mode.ts';
import type { Replay } from '../game/replay.ts';
import { levelAt } from '../game/xp.ts';
import { getTrack } from '../store/library.ts';
import { getProgress } from '../store/progress.ts';
import { loadReplay } from '../store/replays.ts';
import { bestResults } from '../store/scores.ts';
import { Shelf } from '../store/shelf.ts';
import { readJson, writeJson } from '../store/storage.ts';
import type { Beatmap, DifficultyId, PlayResult } from '../types.ts';
import { askAsMe, getAccount, onAccount } from './account.ts';
import { ask, ONLINE, OnlineError } from './api.ts';
import type { Board, Place, Ranking } from './protocol.ts';
import { isPublicSong, packRun } from './run.ts';

const FRESH_MS = 60_000;
/** Between two runs that had to wait, so that they stay far from the limits of the server. */
const PAUSE_MS = 2000;
const MAX_SENT = 2000;

export const hasBoard = (song: string): boolean => ONLINE !== null && isPublicSong(song);

/* ---------- Reading ---------- */

const cache = new Map<string, { at: number; value: Promise<unknown> }>();

/** Asks at most once a minute for the same thing. */
export function fresh<T>(path: string): Promise<T> {
  const known = cache.get(path);
  if (known && Date.now() - known.at < FRESH_MS) return known.value as Promise<T>;
  const value = ask<T>('GET', path);
  value.catch(() => cache.delete(path));
  cache.set(path, { at: Date.now(), value });
  return value;
}
export const forgetFresh = (): void => cache.clear();
if (ONLINE) onAccount(forgetFresh);

const me = (): string => getAccount()?.id ?? '';

export const getBoard = (song: string, difficulty: DifficultyId, version: number): Promise<Board> =>
  fresh(`/boards?song=${song}&difficulty=${difficulty}&version=${version}&me=${me()}`);
export const getRanking = (): Promise<Ranking> => fresh(`/ranking?me=${me()}`);

/* ---------- Sending ---------- */

const KEY = 'rhythm.online.sent';

/** What the server has of this player, so that only better runs are sent. */
interface Sent {
  player: string;
  runs: Record<string, { score: number; version: number }>;
}

function sentRuns(): Sent {
  const raw = readJson(KEY) as Partial<Sent> | null;
  const player = me();
  return raw && raw.player === player && raw.runs && typeof raw.runs === 'object' ? { player, runs: raw.runs } : { player, runs: {} };
}

function remember(slot: string, score: number, version: number): void {
  const { player, runs } = sentRuns();
  delete runs[slot];
  writeJson(KEY, { player, runs: Object.fromEntries([...Object.entries(runs), [slot, { score, version }]].slice(-MAX_SENT)) });
}

const isNews = (slot: string, score: number, version: number): boolean => {
  const old = sentRuns().runs[slot];
  return !old || score > old.score || version > old.version;
};

/** Runs that could not be sent yet, packed. */
const outbox = new Shelf('outbox', 60);

async function send(slot: string, bytes: Uint8Array<ArrayBuffer>, version: number): Promise<Place> {
  const place = await askAsMe<Place>('POST', '/scores', { bytes });
  remember(slot, place.score, version);
  forgetFresh();
  return place;
}

/** Whether trying again later can help. */
const canWait = (err: unknown): boolean => !(err instanceof OnlineError) || ['offline', 'failed', 'too_fast', 'not_signed_in'].includes(err.code);

const pack = (song: string, beatmap: Beatmap, replay: Replay): Uint8Array<ArrayBuffer> =>
  packRun({ song, level: levelAt(getProgress().xp).level, notes: chartFor(beatmap, replay.difficulty).notes, replay });

/** Whether this run can be on a leaderboard at all. */
export const isRanked = (song: Song, result: PlayResult, run: Run): boolean =>
  hasBoard(song.meta.id) && !run.failed && !run.autoplay && !run.practice && !run.watch && countsAsBest(result.mode) && !!run.record?.replay;

const sending = new WeakMap<PlayResult, Promise<Place | null>>();

/**
 * Sends a run that has just been played and answers with the player's place, or null when the server has a better
 * one already. Asking again about the same run sends nothing. What could not be sent waits for the next start.
 */
export function sendRun(song: Song, result: PlayResult, run: Run): Promise<Place | null> {
  let place = sending.get(result);
  if (place) return place;
  const replay = run.record!.replay!;
  const slot = `${result.trackId}|${result.difficulty}`;
  const { version } = song.beatmap;
  place = (async () => {
    if (!isNews(slot, result.score, version)) return null;
    const bytes = pack(result.trackId, song.beatmap, replay);
    try {
      const done = await send(slot, bytes, version);
      void sendWaiting();
      return done;
    } catch (err) {
      if (canWait(err)) {
        await outbox.put(slot, { bytes, version, score: result.score });
        sending.delete(result);
      }
      throw err;
    }
  })();
  sending.set(result, place);
  return place;
}

/** Nothing of this may ever take time from a song that is being played. */
async function quiet(): Promise<void> {
  do await new Promise((r) => setTimeout(r, PAUSE_MS));
  while (document.documentElement.classList.contains('playing'));
}

let busy = false;

/** Sends what is waiting, one after the other. Asks for nothing when there is nothing. */
export async function sendWaiting(): Promise<void> {
  if (busy || !ONLINE || !getAccount()) return;
  busy = true;
  try {
    for (const slot of await outbox.list()) {
      await quiet();
      const waiting = (await outbox.get(slot)) as { bytes?: unknown; version?: unknown; score?: unknown } | null;
      const { bytes, version, score } = waiting ?? {};
      try {
        if (bytes instanceof Uint8Array && typeof version === 'number' && typeof score === 'number' && isNews(slot, score, version)) await send(slot, bytes as Uint8Array<ArrayBuffer>, version);
      } catch (err) {
        if (canWait(err)) return;
      }
      await outbox.remove(slot);
    }
  } finally {
    busy = false;
  }
}

/** The best runs from before the player went online. Only those with a replay can be checked, and so be sent. */
export async function sendPastRuns(): Promise<void> {
  for (const { trackId, difficulty, score } of bestResults()) {
    if (!hasBoard(trackId)) continue;
    await quiet();
    if (!getAccount()) return;
    const beatmap = trackId === 'demo' ? await demoBeatmap() : (await getTrack(trackId))?.beatmap;
    const replay = beatmap && (await loadReplay(trackId, difficulty, 'best', beatmap));
    if (!replay || !countsAsBest(replay.mode) || !isNews(`${trackId}|${difficulty}`, replay.score, beatmap.version)) continue;
    await outbox.put(`${trackId}|${difficulty}`, { bytes: pack(trackId, beatmap, replay), version: beatmap.version, score });
    await sendWaiting();
  }
}
